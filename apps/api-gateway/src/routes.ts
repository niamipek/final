/**
 * Bảng định tuyến của Gateway (API_ENDPOINTS.md §2) và chính sách truy cập. Hàm thuần để unit test.
 *
 * Chính sách:
 * - `/api/admin/**`: bắt buộc JWT hợp lệ và role ADMIN, kiểm tra ngay tại Gateway.
 * - Route còn lại: JWT tùy chọn. Có gửi token thì token phải hợp lệ (sai/hết hạn → 401 để FE refresh);
 *   không gửi thì chuyển tiếp không kèm x-user-id. Service phía sau tự bắt buộc đăng nhập (User/Owner)
 *   hoặc nhận lookup token (Lookup). Nhờ vậy route Public, Lookup và IPN của VNPay đi qua mà không cần JWT.
 * - `/internal/**` không bao giờ được public.
 */
export type ServiceName = 'auth-service' | 'flight-service' | 'booking-service' | 'payment-service' | 'notification-service';

export interface RouteRule {
  service: ServiceName;
  /** Tiền tố đường dẫn, khớp nguyên đoạn: `/api/flights` khớp `/api/flights` và `/api/flights/x`, không khớp `/api/flightsx` */
  prefixes: string[];
}

export const ROUTES: RouteRule[] = [
  { service: 'auth-service', prefixes: ['/api/auth', '/api/users', '/api/admin/users'] },
  {
    service: 'flight-service',
    prefixes: [
      '/api/airports',
      '/api/flights',
      '/api/ancillaries',
      '/api/admin/airports',
      '/api/admin/airlines',
      '/api/admin/aircrafts',
      '/api/admin/flights',
      '/api/admin/fare-families',
      '/api/admin/ancillaries',
      '/api/admin/reports/load-factor',
    ],
  },
  { service: 'booking-service', prefixes: ['/api/bookings', '/api/admin/bookings', '/api/admin/vouchers', '/api/admin/reports/sales'] },
  { service: 'payment-service', prefixes: ['/api/payments', '/api/admin/payments', '/api/admin/refunds', '/api/admin/reports/revenue'] },
  { service: 'notification-service', prefixes: ['/api/admin/notifications'] },
];

export const SERVICES: ServiceName[] = ['auth-service', 'flight-service', 'booking-service', 'payment-service', 'notification-service'];

const ENV_URL: Record<ServiceName, [string, string]> = {
  'auth-service': ['AUTH_SERVICE_URL', 'http://auth-service:3001'],
  'flight-service': ['FLIGHT_SERVICE_URL', 'http://flight-service:3002'],
  'booking-service': ['BOOKING_SERVICE_URL', 'http://booking-service:3003'],
  'payment-service': ['PAYMENT_SERVICE_URL', 'http://payment-service:3004'],
  'notification-service': ['NOTIFICATION_SERVICE_URL', 'http://notification-service:3005'],
};

export const serviceUrl = (s: ServiceName) => process.env[ENV_URL[s][0]] || ENV_URL[s][1];

const matches = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Tìm service đích theo đường dẫn (không gồm query string). Tiền tố dài nhất thắng. */
export function resolveRoute(path: string): ServiceName | null {
  let best: { service: ServiceName; len: number } | null = null;
  for (const r of ROUTES) {
    for (const p of r.prefixes) {
      if (matches(path, p) && (!best || p.length > best.len)) best = { service: r.service, len: p.length };
    }
  }
  return best?.service ?? null;
}

export const isAdminPath = (path: string) => matches(path, '/api/admin');

// ------------------------------------------------------------------ rate limit

export interface RateRule {
  name: string;
  limit: number;
  windowMs: number;
}

export const RATE_DEFAULT: RateRule = { name: 'default', limit: Number(process.env.RATE_LIMIT_DEFAULT ?? 100), windowMs: 60_000 };
export const RATE_LOGIN: RateRule = { name: 'login', limit: Number(process.env.RATE_LIMIT_LOGIN ?? 5), windowMs: 60_000 };
export const RATE_LOOKUP: RateRule = { name: 'lookup', limit: Number(process.env.RATE_LIMIT_LOOKUP ?? 10), windowMs: 60_000 };

/** Các giới hạn áp cho một request: giới hạn chung luôn áp, cộng thêm giới hạn riêng của login và tra cứu PNR. */
export function rateRulesFor(method: string, path: string): RateRule[] {
  const rules = [RATE_DEFAULT];
  if (method === 'POST' && path === '/api/auth/login') rules.push(RATE_LOGIN);
  if (method === 'POST' && path === '/api/bookings/lookup') rules.push(RATE_LOOKUP);
  return rules;
}

/**
 * Bộ đếm cửa sổ cố định trong bộ nhớ, theo IP + tên luật. Gateway chạy 1 instance nên đủ dùng;
 * chạy nhiều instance thì chuyển bộ đếm sang Redis.
 */
export class FixedWindowLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  hit(key: string, rule: RateRule, now = Date.now()) {
    const k = `${rule.name}:${key}`;
    let b = this.buckets.get(k);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + rule.windowMs };
      this.buckets.set(k, b);
    }
    b.count++;
    return { allowed: b.count <= rule.limit, remaining: Math.max(0, rule.limit - b.count), resetAt: b.resetAt, limit: rule.limit };
  }

  /** Dọn bucket hết hạn để bộ nhớ không tăng mãi. */
  sweep(now = Date.now()) {
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }

  get size() {
    return this.buckets.size;
  }
}
