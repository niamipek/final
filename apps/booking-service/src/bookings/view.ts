import { Contact, SegmentSummary, PassengerSummary } from '@fb/common';
import { Prisma } from '../generated/prisma';
import { checkinWindow, FareRule, isCheckinOpen, mask } from '../rules';

export const FULL_INCLUDE = {
  segments: { orderBy: { direction: 'desc' } },
  passengers: {
    orderBy: { idx: 'asc' },
    include: { segments: { include: { ancillaries: { orderBy: { createdAt: 'asc' } } } } },
  },
  changes: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.BookingInclude;

export type FullBooking = Prisma.BookingGetPayload<{ include: typeof FULL_INCLUDE }>;
export type Tx = Prisma.TransactionClient;

/** Chặng đi (OUT) trước chặng về (IN). */
export const sortSegments = <T extends { direction: string }>(s: T[]) => [...s].sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'OUT' ? -1 : 1));

export const fareRuleOf = (s: { fareRule: unknown }) => s.fareRule as unknown as FareRule;

export function contactOf(b: { contactEmail: string; contactPhone: string; contactName: string }): Contact {
  return { email: b.contactEmail, phone: b.contactPhone, name: b.contactName };
}

export function segmentSummary(s: FullBooking['segments'][number]): SegmentSummary {
  const rule = fareRuleOf(s);
  return {
    segmentId: s.id,
    flightId: s.flightId,
    direction: s.direction,
    flightNo: s.flightNo,
    airlineName: s.airlineName,
    origin: s.origin,
    destination: s.destination,
    departAt: s.departAt.toISOString(),
    arriveAt: s.arriveAt.toISOString(),
    cabin: s.cabin,
    fareFamilyCode: s.fareFamilyCode,
    fareFamilyName: rule.name,
    carryOnKg: rule.carryOnKg,
    checkedKg: rule.checkedKg,
  };
}

export function passengerSummaries(b: FullBooking): PassengerSummary[] {
  const flightOf = new Map(b.segments.map((s) => [s.id, s.flightId]));
  return b.passengers.map((p) => ({
    passengerId: p.id,
    type: p.type,
    fullName: p.fullName,
    segments: p.segments.map((ps) => ({
      segmentId: ps.segmentId,
      flightId: flightOf.get(ps.segmentId)!,
      seatNo: ps.seatNo,
      ticketNo: ps.ticketNo,
      extraBaggageKg: ps.ancillaries.filter((a) => a.type === 'BAGGAGE').reduce((s, a) => s + (a.weightKg ?? 0), 0),
      meals: ps.ancillaries.filter((a) => a.type === 'MEAL').map((a) => a.name),
    })),
  }));
}

export function seatsOf(b: FullBooking) {
  const flightOf = new Map(b.segments.map((s) => [s.id, s.flightId]));
  return b.passengers.flatMap((p) => p.segments.filter((ps) => ps.seatNo).map((ps) => ({ flightId: flightOf.get(ps.segmentId)!, seatNo: ps.seatNo! })));
}

/** Tính lại các khoản tiền từ dữ liệu chi tiết (giá vé + thuế, phí ghế, dịch vụ, voucher). */
export async function recalcTotals(tx: Tx, bookingId: string) {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: FULL_INCLUDE });
  const ps = b.passengers.flatMap((p) => p.segments);
  const fareAmount = ps.reduce((s, x) => s + x.fare + x.tax, 0);
  const seatAmount = ps.reduce((s, x) => s + x.seatFee, 0);
  const ancillaryAmount = ps.flatMap((x) => x.ancillaries).reduce((s, a) => s + a.price, 0);
  const totalAmount = Math.max(0, fareAmount + seatAmount + ancillaryAmount - b.discountAmount);
  return tx.booking.update({ where: { id: bookingId }, data: { fareAmount, seatAmount, ancillaryAmount, totalAmount }, include: FULL_INCLUDE });
}

/**
 * Dữ liệu trả về FE. `masked` = tra cứu bằng PNR (UC32): che số giấy tờ và số điện thoại.
 * `actions` cho FE biết nút nào được hiển thị theo trạng thái và fare rule (UC17).
 */
export function toView(b: FullBooking, opts: { masked?: boolean } = {}) {
  const now = new Date();
  const segments = sortSegments(b.segments);
  const first = segments[0];
  const confirmed = b.status === 'CONFIRMED' || b.status === 'CHECKED_IN';
  const pendingChange = b.changes.find((c) => c.status === 'PENDING_PAYMENT');
  return {
    id: b.id,
    pnr: b.pnr,
    status: b.status,
    contact: {
      email: b.contactEmail,
      phone: opts.masked ? mask(b.contactPhone) : b.contactPhone,
      name: b.contactName,
    },
    expiresAt: b.status === 'PENDING_PAYMENT' ? b.expiresAt : null,
    amounts: {
      fare: b.fareAmount,
      seats: b.seatAmount,
      ancillaries: b.ancillaryAmount,
      discount: b.discountAmount,
      total: b.totalAmount,
      paid: b.paidAmount,
      refund: b.refundAmount,
    },
    voucherCode: b.voucherCode,
    segments: segments.map((s) => {
      const rule = fareRuleOf(s);
      const w = checkinWindow(s.departAt);
      return {
        id: s.id,
        direction: s.direction,
        flightId: s.flightId,
        flightNo: s.flightNo,
        airline: { code: s.airlineCode, name: s.airlineName },
        origin: s.origin,
        destination: s.destination,
        departAt: s.departAt,
        arriveAt: s.arriveAt,
        flightStatus: s.flightStatus,
        cabin: s.cabin,
        fareFamily: { code: s.fareFamilyCode, name: rule.name },
        /** Giá gốc/khách người lớn của gói lúc đặt; đổi chuyến chỉ cho phép sang chuyến có giá ≥ giá này (UC33) */
        basePrice: s.basePrice,
        fareRule: rule,
        checkin: { opensAt: w.opensAt, closesAt: w.closesAt, open: isCheckinOpen(s.departAt, now) },
      };
    }),
    passengers: b.passengers.map((p) => ({
      id: p.id,
      type: p.type,
      fullName: p.fullName,
      dob: p.dob.toISOString().slice(0, 10),
      gender: p.gender,
      idNumber: opts.masked ? mask(p.idNumber) : p.idNumber,
      accompanyingAdultId: p.accompanyingAdultId,
      segments: [...p.segments].sort((x, y) => segments.findIndex((s) => s.id === x.segmentId) - segments.findIndex((s) => s.id === y.segmentId)).map((ps) => ({
        id: ps.id,
        segmentId: ps.segmentId,
        fare: ps.fare,
        tax: ps.tax,
        seatNo: ps.seatNo,
        seatType: ps.seatType,
        seatFee: ps.seatFee,
        ticketNo: ps.ticketNo,
        checkedInAt: ps.checkedInAt,
        boardingPassNo: ps.boardingPassNo,
        ancillaries: ps.ancillaries.map((a) => ({ code: a.code, type: a.type, name: a.name, weightKg: a.weightKg, price: a.price })),
      })),
    })),
    pendingChange: pendingChange
      ? { id: pendingChange.id, newFlightId: pendingChange.newFlightId, amount: pendingChange.amount, expiresAt: pendingChange.expiresAt }
      : null,
    actions: {
      pay: b.status === 'PENDING_PAYMENT' && b.expiresAt > now,
      selectSeats: b.status === 'PENDING_PAYMENT',
      cancel: b.status === 'CONFIRMED' && !!first && first.departAt > now,
      change: b.status === 'CONFIRMED' && segments.some((s) => fareRuleOf(s).changeable && s.departAt > now),
      checkin: confirmed && segments.some((s) => isCheckinOpen(s.departAt, now) && s.flightStatus !== 'CANCELLED'),
      ticket: confirmed || b.status === 'COMPLETED',
    },
    confirmedAt: b.confirmedAt,
    cancelledAt: b.cancelledAt,
    cancelReason: b.cancelReason,
    createdAt: b.createdAt,
  };
}
