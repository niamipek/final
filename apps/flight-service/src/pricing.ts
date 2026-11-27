/**
 * Bảng giá vé theo loại khách — nơi DUY NHẤT tính `giá gói × hệ số khách + thuế/phí`
 * (dùng chung cho UC09 xem giá và FI1 snapshot khi đặt, PLAN.md §3.3).
 *
 * - Hệ số khách: ADT 1.0, CHD 0.9, INF 0.1 (Vietnam Airlines, chặng nội địa). Ghi đè bằng env PAX_FACTORS (JSON).
 * - Thuế/phí mỗi khách: giá trị giả lập cho đồ án (phí phục vụ hành khách + soi chiếu an ninh), ghi đè bằng env PAX_TAXES (JSON).
 */
export type PaxType = 'ADT' | 'CHD' | 'INF';
export const PAX_TYPES: PaxType[] = ['ADT', 'CHD', 'INF'];

const DEFAULT_FACTORS: Record<PaxType, number> = { ADT: 1.0, CHD: 0.9, INF: 0.1 };
const DEFAULT_TAXES: Record<PaxType, number> = { ADT: 120_000, CHD: 120_000, INF: 0 };

function fromEnv<T>(name: string, fallback: T): T {
  try {
    return process.env[name] ? { ...fallback, ...JSON.parse(process.env[name]!) } : fallback;
  } catch {
    return fallback;
  }
}

export const paxFactors = () => fromEnv('PAX_FACTORS', DEFAULT_FACTORS);
export const paxTaxes = () => fromEnv('PAX_TAXES', DEFAULT_TAXES);

export interface PaxFare {
  /** Giá vé sau hệ số khách (làm tròn đến 1.000đ) */
  fare: number;
  tax: number;
  total: number;
  factor: number;
}

/** Làm tròn đến nghìn đồng. */
export const roundVnd = (n: number) => Math.round(n / 1000) * 1000;

export function paxFares(basePrice: number): Record<PaxType, PaxFare> {
  const factors = paxFactors();
  const taxes = paxTaxes();
  const out = {} as Record<PaxType, PaxFare>;
  for (const t of PAX_TYPES) {
    const fare = roundVnd(basePrice * factors[t]);
    out[t] = { fare, tax: taxes[t], total: fare + taxes[t], factor: factors[t] };
  }
  return out;
}

export interface PaxCounts {
  adults: number;
  children: number;
  infants: number;
}

/** Giá tạm tính cho một nhóm khách trên một chặng. */
export function quote(basePrice: number, pax: PaxCounts) {
  const f = paxFares(basePrice);
  const lines = (
    [
      ['ADT', pax.adults],
      ['CHD', pax.children],
      ['INF', pax.infants],
    ] as [PaxType, number][]
  )
    .filter(([, n]) => n > 0)
    .map(([type, count]) => ({ type, count, fare: f[type].fare, tax: f[type].tax, subtotal: f[type].total * count }));
  const fareTotal = lines.reduce((s, l) => s + l.fare * l.count, 0);
  const taxTotal = lines.reduce((s, l) => s + l.tax * l.count, 0);
  return { lines, fareTotal, taxTotal, total: fareTotal + taxTotal };
}
