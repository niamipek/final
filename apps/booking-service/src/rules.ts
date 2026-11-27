/**
 * Quy tắc nghiệp vụ của booking (PLAN.md §3.3), viết thành hàm thuần để unit test.
 * Không truy cập DB hay gọi service khác.
 */
import { randomInt } from 'crypto';
import { badRequest, VN_OFFSET_MS } from '@fb/common';

export type PaxType = 'ADT' | 'CHD' | 'INF';
export type FreeSeatSelection = 'NONE' | 'STANDARD' | 'ALL';
export type SeatType = 'STANDARD' | 'FRONT' | 'EXIT';

export interface FareRule {
  code: string;
  name: string;
  cabin: string;
  carryOnKg: number;
  checkedKg: number;
  changeable: boolean;
  changeFee: number;
  refundable: boolean;
  /** Phần trăm phí hoàn (0–100) */
  refundFeePct: number;
  freeSeatSelection: FreeSeatSelection;
  standardSeatFee: number;
}

export interface PaxFare {
  fare: number;
  tax: number;
  total: number;
}
export type PaxFares = Record<PaxType, PaxFare>;

const DAY_MS = 24 * 3600_000;
const HOUR_MS = 3600_000;

// ------------------------------------------------------------------ mã PNR

/** Bảng ký tự PNR: bỏ 0/O và 1/I để khách không đọc nhầm. */
export const PNR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generatePnr(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += PNR_ALPHABET[randomInt(PNR_ALPHABET.length)];
  return s;
}

// ------------------------------------------------------------------ tuổi và hành khách

/** Ngày (YYYY-MM-DD) theo giờ Việt Nam của một thời điểm. */
export function vnDate(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Số tuổi tròn tại ngày `on` (YYYY-MM-DD) của người sinh ngày `dob` (YYYY-MM-DD). */
export function ageAt(dob: string, on: string): number {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = on.split('-').map(Number);
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export interface PassengerInput {
  type: PaxType;
  fullName: string;
  /** YYYY-MM-DD */
  dob: string;
  /** INF: chỉ số (0-based) của ADT đi kèm trong danh sách passengers */
  accompanyingAdultIndex?: number;
  idNumber?: string;
}

/**
 * Kiểm tra danh sách hành khách (UC14 bước 2). Ném `400 INVALID_PASSENGERS` kèm danh sách lỗi.
 * - 1 ≤ ADT, ADT + CHD ≤ 9, INF ≤ ADT, mỗi INF gắn với một ADT khác nhau.
 * - ADT ≥ 12, CHD 2–11 tại ngày bay chặng đầu; INF từ 7 ngày đến dưới 2 tuổi tại ngày bay **từng chặng**.
 */
export function validatePassengers(passengers: PassengerInput[], segmentDepartures: Date[]) {
  const errors: string[] = [];
  const count = (t: PaxType) => passengers.filter((p) => p.type === t).length;
  const adt = count('ADT');
  const chd = count('CHD');
  const inf = count('INF');
  if (adt < 1) errors.push('Cần ít nhất 1 người lớn (ADT)');
  if (adt + chd > 9) errors.push('Tối đa 9 hành khách có ghế (ADT + CHD)');
  if (inf > adt) errors.push('Số em bé (INF) không được vượt số người lớn');

  const firstDay = vnDate(segmentDepartures[0]);
  const today = vnDate(new Date());
  const usedAdults = new Set<number>();
  passengers.forEach((p, i) => {
    const label = `Hành khách #${i + 1} (${p.fullName})`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob) || Number.isNaN(Date.parse(p.dob))) {
      errors.push(`${label}: ngày sinh không hợp lệ`);
      return;
    }
    if (p.dob > today) errors.push(`${label}: ngày sinh ở tương lai`);
    if (p.type === 'ADT') {
      if (ageAt(p.dob, firstDay) < 12) errors.push(`${label}: người lớn phải từ 12 tuổi tại ngày bay`);
      if (!p.idNumber) errors.push(`${label}: người lớn phải có số giấy tờ tùy thân`);
    }
    if (p.type === 'CHD') {
      const age = ageAt(p.dob, firstDay);
      if (age < 2 || age > 11) errors.push(`${label}: trẻ em phải từ 2 đến 11 tuổi tại ngày bay`);
    }
    if (p.type === 'INF') {
      for (const dep of segmentDepartures) {
        const day = vnDate(dep);
        if (daysBetween(p.dob, day) < 7 || ageAt(p.dob, day) >= 2) {
          errors.push(`${label}: em bé phải từ 7 ngày đến dưới 2 tuổi tại ngày bay ${day} (đủ 2 tuổi thì đặt vé trẻ em)`);
          break;
        }
      }
      const a = p.accompanyingAdultIndex;
      if (a === undefined || a === null || !passengers[a] || passengers[a].type !== 'ADT') {
        errors.push(`${label}: accompanyingAdultIndex phải trỏ tới một người lớn`);
      } else if (usedAdults.has(a)) {
        errors.push(`${label}: mỗi người lớn chỉ đi kèm một em bé`);
      } else usedAdults.add(a);
    }
  });
  if (errors.length) throw badRequest('INVALID_PASSENGERS', 'Thông tin hành khách không hợp lệ', errors);
}

export interface SegmentPlan {
  direction: 'OUT' | 'IN';
  origin: string;
  destination: string;
  departAt: Date;
  arriveAt: Date;
  flightId: string;
}

/** Khứ hồi: chặng về cùng tuyến ngược chiều và khởi hành sau khi chặng đi hạ cánh. */
export function validateItinerary(segments: SegmentPlan[]) {
  const out = segments.filter((s) => s.direction === 'OUT');
  const inb = segments.filter((s) => s.direction === 'IN');
  if (out.length !== 1 || inb.length > 1) throw badRequest('INVALID_ITINERARY', 'Cần đúng 1 chặng đi và tối đa 1 chặng về');
  if (inb.length) {
    const [o, r] = [out[0], inb[0]];
    if (r.origin !== o.destination || r.destination !== o.origin) {
      throw badRequest('INVALID_ITINERARY', 'Chặng về phải cùng tuyến, ngược chiều chặng đi');
    }
    if (r.departAt.getTime() <= o.arriveAt.getTime()) {
      throw badRequest('INVALID_ITINERARY', 'Chặng về phải khởi hành sau khi chặng đi hạ cánh');
    }
  }
}

// ------------------------------------------------------------------ phí ghế (UC10)

/**
 * Phí chọn ghế theo gói:
 * - NONE (SAVER): ghế thường mất phí cơ bản `standardSeatFee`, ghế FRONT/EXIT mất `extraFee`.
 * - STANDARD: ghế thường miễn phí, ghế đặc biệt mất `extraFee`.
 * - ALL (FLEX, BUSINESS): miễn phí mọi ghế.
 */
export function seatFee(rule: Pick<FareRule, 'freeSeatSelection' | 'standardSeatFee'>, seatType: SeatType, extraFee: number): number {
  if (rule.freeSeatSelection === 'ALL') return 0;
  if (seatType === 'STANDARD') return rule.freeSeatSelection === 'NONE' ? rule.standardSeatFee : 0;
  return extraFee;
}

// ------------------------------------------------------------------ voucher (UC16)

export interface VoucherLike {
  type: 'PERCENT' | 'AMOUNT';
  value: number;
  maxDiscount: number | null;
  minAmount: number;
}

/** Giảm giá trên phần tiền vé (chưa gồm ghế/dịch vụ), làm tròn xuống nghìn đồng, không vượt tiền vé. */
export function voucherDiscount(v: VoucherLike, fareAmount: number): number {
  if (fareAmount < v.minAmount) return 0;
  let d = v.type === 'PERCENT' ? (fareAmount * v.value) / 100 : v.value;
  if (v.maxDiscount) d = Math.min(d, v.maxDiscount);
  d = Math.floor(d / 1000) * 1000;
  return Math.max(0, Math.min(d, fareAmount));
}

// ------------------------------------------------------------------ hoàn vé (UC18)

export interface RefundLine {
  fare: number;
  tax: number;
}
export interface RefundSegment {
  departAt: Date;
  rule: Pick<FareRule, 'refundable' | 'refundFeePct'>;
  lines: RefundLine[];
}

export interface RefundQuote {
  rule: 'GRACE_24H' | 'FARE_RULE';
  fareRefund: number;
  taxRefund: number;
  /** Voucher đã giảm vào tiền vé nên được trừ khỏi số hoàn */
  discountDeducted: number;
  refundAmount: number;
  nonRefundable: { seats: number; ancillaries: number };
  segments: { departAt: Date; refundable: boolean; refundFeePct: number; fareRefund: number; taxRefund: number }[];
}

/**
 * Tính tiền hoàn khi khách hủy, xét lần lượt (PLAN.md §3.3):
 * 1. Hủy trong 24h kể từ lúc mua **và** mọi chặng còn > 24h mới bay → hoàn 100% tiền vé.
 * 2. Gói không cho hoàn → 0 tiền vé.
 * 3. Còn lại → tiền vé × (1 − phí hoàn %).
 * Thuế/phí luôn được hoàn; phí ghế và dịch vụ bổ trợ không hoàn. Phần voucher đã giảm được trừ ra
 * (khách không được hoàn nhiều hơn số đã trả cho vé).
 */
export function refundQuote(
  purchasedAt: Date,
  segments: RefundSegment[],
  extras: { seats: number; ancillaries: number; discount: number },
  now = new Date(),
): RefundQuote {
  const grace = now.getTime() - purchasedAt.getTime() <= DAY_MS && segments.every((s) => s.departAt.getTime() - now.getTime() > DAY_MS);
  const segs = segments.map((s) => {
    const fare = s.lines.reduce((a, l) => a + l.fare, 0);
    const tax = s.lines.reduce((a, l) => a + l.tax, 0);
    let fareRefund: number;
    if (grace) fareRefund = fare;
    else if (!s.rule.refundable) fareRefund = 0;
    else fareRefund = Math.round((fare * (100 - s.rule.refundFeePct)) / 100 / 1000) * 1000;
    return { departAt: s.departAt, refundable: s.rule.refundable, refundFeePct: s.rule.refundFeePct, fareRefund, taxRefund: tax };
  });
  const fareRefund = segs.reduce((a, s) => a + s.fareRefund, 0);
  const taxRefund = segs.reduce((a, s) => a + s.taxRefund, 0);
  const discountDeducted = Math.min(extras.discount, fareRefund);
  return {
    rule: grace ? 'GRACE_24H' : 'FARE_RULE',
    fareRefund,
    taxRefund,
    discountDeducted,
    refundAmount: Math.max(0, fareRefund + taxRefund - discountDeducted),
    nonRefundable: { seats: extras.seats, ancillaries: extras.ancillaries },
    segments: segs,
  };
}

// ------------------------------------------------------------------ đổi chuyến (UC33)

export interface ChangeQuoteInput {
  rule: Pick<FareRule, 'changeable' | 'changeFee'>;
  oldDepartAt: Date;
  oldBasePrice: number;
  newBasePrice: number;
  oldPaxFares: PaxFares;
  newPaxFares: PaxFares;
  paxTypes: PaxType[];
  cutoffHours: number;
}

/**
 * Báo giá đổi chuyến: cùng gói, giá mới ≥ giá cũ, chuyến cũ còn ≥ cutoff giờ.
 * Tiền phải trả = Σ chênh lệch giá vé theo loại khách + phí đổi × số khách có ghế (phí không hoàn).
 */
export function changeQuote(i: ChangeQuoteInput, now = new Date()) {
  if (!i.rule.changeable) throw badRequest('CHANGE_NOT_ALLOWED', 'Gói giá không cho phép đổi chuyến');
  if (i.oldDepartAt.getTime() - now.getTime() < i.cutoffHours * HOUR_MS) {
    throw badRequest('CHANGE_NOT_ALLOWED', `Chỉ được đổi chuyến trước giờ bay ít nhất ${i.cutoffHours}h`);
  }
  if (i.newBasePrice < i.oldBasePrice) {
    throw badRequest('CHANGE_NOT_ALLOWED', 'Chỉ được đổi sang chuyến có giá bằng hoặc cao hơn');
  }
  const fareDiff = i.paxTypes.reduce((s, t) => s + (i.newPaxFares[t].total - i.oldPaxFares[t].total), 0);
  const seated = i.paxTypes.filter((t) => t !== 'INF').length;
  const changeFee = i.rule.changeFee * seated;
  return { fareDiff, changeFee, amount: fareDiff + changeFee };
}

// ------------------------------------------------------------------ check-in (UC21)

export const CHECKIN_OPEN_HOURS = 24;
export const CHECKIN_CLOSE_HOURS = 1;

export function checkinWindow(departAt: Date) {
  return {
    opensAt: new Date(departAt.getTime() - CHECKIN_OPEN_HOURS * HOUR_MS),
    closesAt: new Date(departAt.getTime() - CHECKIN_CLOSE_HOURS * HOUR_MS),
  };
}

export function isCheckinOpen(departAt: Date, now = new Date()) {
  const w = checkinWindow(departAt);
  return now >= w.opensAt && now <= w.closesAt;
}

/** Cửa ra máy bay giả lập, cố định theo số hiệu chuyến. */
export function gateFor(flightNo: string): string {
  const h = [...flightNo].reduce((s, c) => s + c.charCodeAt(0), 0);
  return `${String.fromCharCode(65 + (h % 4))}${(h % 12) + 1}`;
}

/** Che thông tin nhạy cảm khi tra cứu PNR (chỉ hiện 3 ký tự cuối). */
export function mask(s?: string | null): string | null {
  if (!s) return s ?? null;
  return s.length <= 3 ? s : `${'*'.repeat(s.length - 3)}${s.slice(-3)}`;
}
