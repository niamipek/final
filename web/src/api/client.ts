/**
 * Gọi API qua `/api` (nginx hoặc Vite proxy → API Gateway).
 * - Tự gắn `Authorization: Bearer <accessToken>`.
 * - Gặp 401 TOKEN_EXPIRED thì gọi /api/auth/refresh một lần (gộp các request đồng thời) rồi gửi lại.
 * - Lỗi luôn được ném ra dưới dạng ApiError {status, errorCode, message} theo format thống nhất của backend.
 */

const TOKENS_KEY = 'fb.tokens';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: 'CUSTOMER' | 'ADMIN';
  status: 'ACTIVE' | 'LOCKED';
  createdAt: string;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public errorCode: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

let session: Session | null = load();
const listeners = new Set<(s: Session | null) => void>();

function load(): Session | null {
  try {
    const raw = localStorage.getItem(TOKENS_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function getSession() {
  return session;
}

export function setSession(s: Session | null) {
  session = s;
  try {
    if (s) localStorage.setItem(TOKENS_KEY, JSON.stringify(s));
    else localStorage.removeItem(TOKENS_KEY);
  } catch {
    /* private mode: chỉ giữ trong bộ nhớ */
  }
  listeners.forEach((l) => l(s));
}

export function onSessionChange(fn: (s: Session | null) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// ------------------------------------------------------------------ lookup token (khách không đăng nhập)

const lookupKey = (bookingId: string) => `fb.lookup.${bookingId}`;

export function setLookupToken(bookingId: string, token: string) {
  try {
    sessionStorage.setItem(lookupKey(bookingId), token);
  } catch {
    /* ignore */
  }
}

export function getLookupToken(bookingId: string): string | null {
  try {
    return sessionStorage.getItem(lookupKey(bookingId));
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ request

export type Query = Record<string, string | number | boolean | undefined | null>;

export function qs(params?: Query) {
  if (!params) return '';
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
}

let refreshing: Promise<boolean> | null = null;

async function refresh(): Promise<boolean> {
  if (!session?.refreshToken) return false;
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session!.refreshToken }),
      });
      if (!res.ok) {
        setSession(null);
        return false;
      }
      const data = await res.json();
      setSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user });
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

interface Options {
  method?: string;
  body?: unknown;
  query?: Query;
  /** Gửi kèm X-Lookup-Token (tra cứu PNR khi chưa đăng nhập). */
  lookupBookingId?: string;
}

export async function api<T = any>(path: string, opts: Options = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
  if (opts.lookupBookingId) {
    const t = getLookupToken(opts.lookupBookingId);
    if (t) headers['X-Lookup-Token'] = t;
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}${qs(opts.query)}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ, vui lòng thử lại');
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (res.ok) return data as T;

  if (res.status === 401 && data?.errorCode === 'TOKEN_EXPIRED' && !retried && (await refresh())) {
    return api<T>(path, opts, true);
  }
  if (res.status === 401 && session && (data?.errorCode === 'TOKEN_EXPIRED' || data?.errorCode === 'TOKEN_INVALID')) {
    setSession(null);
  }
  throw new ApiError(res.status, data?.errorCode || 'HTTP_ERROR', friendly(res.status, data?.message), data?.details);
}

/** Tên hiển thị thay cho tên service nội bộ trong thông báo lỗi (vd "flight-service tạm thời không phản hồi"). */
const SERVICE_LABEL: Record<string, string> = {
  'auth-service': 'Hệ thống tài khoản',
  'flight-service': 'Hệ thống chuyến bay',
  'booking-service': 'Hệ thống đặt chỗ',
  'payment-service': 'Hệ thống thanh toán',
  'notification-service': 'Hệ thống thông báo',
};

function friendly(status: number, message?: string): string {
  const svc = message?.match(/\b([a-z]+-service)\b/)?.[1];
  if (svc && (status === 502 || status === 503 || status === 504)) {
    return `${SERVICE_LABEL[svc] ?? 'Hệ thống'} đang bận hoặc tạm ngưng, vui lòng thử lại sau ít phút.`;
  }
  if (!message && status >= 500) return 'Hệ thống đang gặp sự cố, vui lòng thử lại sau ít phút.';
  return message || `Lỗi ${status}`;
}

export const get = <T = any>(path: string, query?: Query, lookupBookingId?: string) => api<T>(path, { query, lookupBookingId });
export const post = <T = any>(path: string, body?: unknown, lookupBookingId?: string) => api<T>(path, { method: 'POST', body: body ?? {}, lookupBookingId });
export const put = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'PUT', body: body ?? {} });
export const patch = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'PATCH', body: body ?? {} });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

/** Message hiển thị cho người dùng từ một lỗi bất kỳ. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Đã có lỗi xảy ra';
}
