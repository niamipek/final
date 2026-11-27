/** Đọc biến môi trường bắt buộc. */
export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Thiếu biến môi trường ${name}`);
  return v;
}

export function envInt(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? parseInt(v, 10) : fallback;
}

/** Múi giờ Việt Nam (UTC+7), dùng để tính "ngày bay" và hiển thị. */
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** [đầu ngày, cuối ngày) theo giờ Việt Nam của chuỗi `YYYY-MM-DD`, trả về mốc UTC. */
export function vnDayRange(date: string): [Date, Date] {
  const start = new Date(`${date}T00:00:00+07:00`);
  return [start, new Date(start.getTime() + 24 * 60 * 60 * 1000)];
}

export function formatVnDateTime(d: Date | string): string {
  const t = new Date(new Date(d).getTime() + VN_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getUTCHours())}:${p(t.getUTCMinutes())} ${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()}`;
}

export function formatVnd(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')} đ`;
}

/** Bỏ dấu tiếng Việt, viết hoa: "Nguyễn" → "NGUYEN". */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/** Họ (từ đầu tiên) của họ tên tiếng Việt. */
export function lastNameOf(fullName: string): string {
  return normalizeName(fullName).split(' ')[0] ?? '';
}

export interface Page<T> {
  data: T[];
  meta: { page: number; limit: number; total: number };
}

export function paging(page?: number | string, limit?: number | string) {
  const p = Math.max(1, Number(page) || 1);
  const l = Math.min(100, Math.max(1, Number(limit) || 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}

/**
 * Khi chạy trên máy (không phải Docker): nạp `.env` ở thư mục gốc repo, rồi `.env.dev` của service (ghi đè),
 * để trỏ DATABASE_URL, RABBITMQ_URL... sang các cổng mở ở docker-compose.dev.yml.
 */
export function loadDevEnv(appDir: string) {
  if (process.env.NODE_ENV === 'production') return;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path') as typeof import('path');
  const files = [path.join(appDir, '..', '..', '.env'), path.join(appDir, '.env.dev')];
  const original = new Set(Object.keys(process.env));
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || original.has(m[1])) continue;
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}
