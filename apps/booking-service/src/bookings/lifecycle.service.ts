import { Injectable, Logger } from '@nestjs/common';
import {
  BookingCancelledData,
  BookingCheckinOpenedData,
  BookingConfirmedData,
  BookingPaymentRejectedData,
  BookingScheduleChangedData,
  CancelReason,
  conflict,
  enqueueEvent,
  Events,
  FlightSellFailedData,
  FlightStatusChangedData,
  PaymentFailedData,
  PaymentRefundedData,
  PaymentSucceededData,
  RequestUser,
} from '@fb/common';
import { PrismaService } from '../prisma.service';
import { refundQuote } from '../rules';
import { bookingTransitions, BookingsService, releaseVoucher } from './bookings.service';
import { contactOf, fareRuleOf, FULL_INCLUDE, FullBooking, passengerSummaries, seatsOf, segmentSummary, sortSegments, toView, Tx } from './view';

const ACTIVE = ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'] as const;

/**
 * Trạng thái của saga đặt vé nằm ở đây: booking quyết định nhận hay từ chối khoản thanh toán,
 * khi nào hủy, hoàn bao nhiêu. Mọi thay đổi trạng thái đều đi kèm event ghi vào outbox trong cùng transaction.
 */
@Injectable()
export class LifecycleService {
  private readonly logger = new Logger('Lifecycle');

  constructor(private readonly prisma: PrismaService, private readonly bookings: BookingsService) {}

  // ================================================================= UC24 + UC20: thanh toán thành công → xác nhận, xuất vé

  async onPaymentSucceeded(tx: Tx, d: PaymentSucceededData) {
    const b = await tx.booking.findUnique({ where: { id: d.bookingId }, include: FULL_INCLUDE });
    if (!b) {
      this.logger.error(`payment ${d.paymentId} for unknown booking ${d.bookingId} -> reject`);
      return this.reject(tx, d, 'LATE');
    }
    if (b.paymentId === d.paymentId) return; // đã xử lý
    // Điều kiện nằm trong câu UPDATE nên an toàn khi cron hết hạn chạy song song.
    const won = await tx.booking.updateMany({
      where: { id: b.id, status: 'PENDING_PAYMENT', totalAmount: d.amount },
      data: { status: 'CONFIRMED', paymentId: d.paymentId, paidAmount: d.amount, confirmedAt: new Date(d.paidAt ?? Date.now()) },
    });
    if (!won.count) {
      const reason = b.status === 'PENDING_PAYMENT' ? 'AMOUNT_MISMATCH' : 'LATE';
      this.logger.warn(`booking ${b.pnr} (${b.status}, total ${b.totalAmount}) rejects payment ${d.paymentId} amount ${d.amount}: ${reason}`);
      return this.reject(tx, d, reason);
    }
    // UC20: mỗi hành khách × chặng một số vé 13 chữ số = mã hãng (3) + sequence (10).
    for (const s of sortSegments(b.segments)) {
      for (const p of b.passengers) {
        const ps = p.segments.find((x) => x.segmentId === s.id)!;
        await tx.passengerSegment.update({ where: { id: ps.id }, data: { ticketNo: await nextTicketNo(tx, s.ticketPrefix) } });
      }
    }
    const fresh = await tx.booking.findUniqueOrThrow({ where: { id: b.id }, include: FULL_INCLUDE });
    const data: BookingConfirmedData = {
      bookingId: fresh.id,
      pnr: fresh.pnr,
      holdRef: fresh.id,
      totalAmount: fresh.totalAmount,
      segments: sortSegments(fresh.segments).map(segmentSummary),
      passengers: passengerSummaries(fresh),
      seats: seatsOf(fresh),
      contact: contactOf(fresh),
    };
    await enqueueEvent(tx, Events.BookingConfirmed, data);
    bookingTransitions.inc({ to: 'CONFIRMED' });
    this.logger.log(`booking ${fresh.pnr} CONFIRMED by payment ${d.paymentId}`);
  }

  /** Từ chối khoản tiền: payment hoàn đúng số tiền này (payment không tự quyết số tiền hoàn). */
  async reject(tx: Tx, d: PaymentSucceededData, reason: BookingPaymentRejectedData['reason']) {
    const data: BookingPaymentRejectedData = { bookingId: d.bookingId, paymentId: d.paymentId, amount: d.amount, reason };
    await enqueueEvent(tx, Events.BookingPaymentRejected, data);
  }

  /** Thanh toán thất bại: giữ PENDING_PAYMENT để khách thử lại đến khi hết hạn. */
  async onPaymentFailed(_tx: Tx, d: PaymentFailedData) {
    this.logger.log(`payment ${d.paymentId} of booking ${d.bookingId} failed (${d.reason}); booking stays PENDING_PAYMENT`);
  }

  /** UC18/UC25: payment đã hoàn tiền → CANCELLED chuyển REFUNDED, phát booking.refunded (kèm người nhận cho notification). */
  async onPaymentRefunded(tx: Tx, d: PaymentRefundedData) {
    const b = await tx.booking.findUnique({ where: { id: d.bookingId } });
    if (!b) return;
    const moved = await tx.booking.updateMany({ where: { id: b.id, status: 'CANCELLED' }, data: { status: 'REFUNDED', refundedAt: new Date() } });
    if (moved.count) bookingTransitions.inc({ to: 'REFUNDED' });
    await enqueueEvent(tx, Events.BookingRefunded, { bookingId: b.id, pnr: b.pnr, amount: d.amount, contact: contactOf(b) });
  }

  // ================================================================= UC18 khách hủy

  quoteFor(b: FullBooking, now = new Date()) {
    return refundQuote(
      b.confirmedAt ?? b.createdAt,
      sortSegments(b.segments).map((s) => ({
        departAt: s.departAt,
        rule: fareRuleOf(s),
        lines: b.passengers.map((p) => p.segments.find((x) => x.segmentId === s.id)!).map((ps) => ({ fare: ps.fare, tax: ps.tax })),
      })),
      { seats: b.seatAmount, ancillaries: b.ancillaryAmount, discount: b.discountAmount },
      now,
    );
  }

  private assertCancellable(b: FullBooking) {
    const first = sortSegments(b.segments)[0];
    if (b.status === 'PENDING_PAYMENT') return;
    if (b.status !== 'CONFIRMED' || first.departAt <= new Date()) {
      throw conflict('BOOKING_NOT_CANCELLABLE', 'Chỉ hủy được booking đã xác nhận, chưa check-in và chưa bay');
    }
  }

  async refundQuote(id: string, user: RequestUser) {
    const b = await this.bookings.owned(id, user);
    this.assertCancellable(b);
    if (b.status === 'PENDING_PAYMENT') {
      return { bookingId: b.id, status: b.status, refundAmount: 0, note: 'Booking chưa thanh toán: hủy để nhả chỗ, không phát sinh hoàn tiền' };
    }
    return { bookingId: b.id, status: b.status, paidAmount: b.paidAmount, ...this.quoteFor(b) };
  }

  async cancelByCustomer(id: string, user: RequestUser) {
    const b = await this.bookings.owned(id, user);
    this.assertCancellable(b);
    const refundAmount = b.status === 'CONFIRMED' ? this.quoteFor(b).refundAmount : 0;
    await this.prisma.$transaction(async (tx) => {
      const ok = await this.cancel(tx, b, 'CUSTOMER', refundAmount);
      if (!ok) throw conflict('BOOKING_NOT_CANCELLABLE', 'Trạng thái booking vừa thay đổi, vui lòng tải lại');
    });
    return toView(await this.bookings.load(b.id));
  }

  /**
   * Hủy booking (khách hủy, hãng hủy chuyến, flight không chốt được chỗ). UPDATE có điều kiện theo trạng thái hiện tại.
   * Phát booking.cancelled: flight nhả chỗ, payment hoàn `refundAmount` nếu > 0, notification gửi email.
   */
  private async cancel(tx: Tx, b: FullBooking, reason: CancelReason, refundAmount: number) {
    const moved = await tx.booking.updateMany({
      where: { id: b.id, status: b.status },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, refundAmount },
    });
    if (!moved.count) return false;
    if (b.status === 'PENDING_PAYMENT' && b.voucherCode) await releaseVoucher(tx, b.voucherCode);
    await this.cancelPendingChanges(tx, b.id);
    const data: BookingCancelledData = {
      bookingId: b.id,
      pnr: b.pnr,
      holdRef: b.id,
      reason,
      refundAmount,
      wasConfirmed: b.status !== 'PENDING_PAYMENT',
      flightNos: sortSegments(b.segments).map((s) => s.flightNo),
      contact: contactOf(b),
    };
    await enqueueEvent(tx, Events.BookingCancelled, data);
    bookingTransitions.inc({ to: 'CANCELLED' });
    this.logger.log(`booking ${b.pnr} CANCELLED (${reason}), refund ${refundAmount}`);
    return true;
  }

  /** Yêu cầu đổi chuyến đang chờ thanh toán bị hủy theo booking; nhả chỗ đã giữ trên chuyến mới. */
  private async cancelPendingChanges(tx: Tx, bookingId: string, onlyFlightId?: string) {
    const pending = await tx.bookingChange.findMany({
      where: { bookingId, status: 'PENDING_PAYMENT', ...(onlyFlightId ? { newFlightId: onlyFlightId } : {}) },
    });
    for (const c of pending) {
      await tx.bookingChange.update({ where: { id: c.id }, data: { status: 'CANCELLED' } });
      await enqueueEvent(tx, Events.BookingExpired, { bookingId, holdRef: c.id });
    }
  }

  // ================================================================= UC12 / UC28: chuyến bay delay hoặc bị hủy

  async onFlightStatusChanged(tx: Tx, d: FlightStatusChangedData) {
    await tx.bookingSegment.updateMany({
      where: { flightId: d.flightId },
      data: { flightStatus: d.newStatus, departAt: new Date(d.newDepartAt), arriveAt: new Date(d.newArriveAt) },
    });
    const bookings = await tx.booking.findMany({
      where: { status: { in: [...ACTIVE] }, segments: { some: { flightId: d.flightId } } },
      include: FULL_INCLUDE,
    });
    if (d.newStatus === 'CANCELLED') {
      // Đổi chuyến đang chờ trả tiền sang chuyến bị hủy: hủy yêu cầu đổi.
      const changes = await tx.bookingChange.findMany({ where: { newFlightId: d.flightId, status: 'PENDING_PAYMENT' }, select: { bookingId: true } });
      for (const c of changes) await this.cancelPendingChanges(tx, c.bookingId, d.flightId);
      for (const b of bookings) await this.systemCancel(tx, b, 'FLIGHT_CANCELLED');
      this.logger.log(`flight ${d.flightNo} CANCELLED: ${bookings.length} booking(s) cancelled with full refund`);
      return;
    }
    if (d.newDepartAt !== d.oldDepartAt) {
      for (const b of bookings) {
        const data: BookingScheduleChangedData = {
          bookingId: b.id,
          pnr: b.pnr,
          flightId: d.flightId,
          flightNo: d.flightNo,
          oldDepartAt: d.oldDepartAt,
          newDepartAt: d.newDepartAt,
          contact: contactOf(b),
        };
        await enqueueEvent(tx, Events.BookingScheduleChanged, data);
      }
      this.logger.log(`flight ${d.flightNo} ${d.newStatus}: notified ${bookings.length} booking(s)`);
    }
  }

  /** flight-service không chốt được chỗ (hold đã bị lưới an toàn nhả và chuyến đầy) → hủy, hoàn 100%. */
  async onSellFailed(tx: Tx, d: FlightSellFailedData) {
    const b = await tx.booking.findUnique({ where: { id: d.bookingId }, include: FULL_INCLUDE });
    if (b) await this.systemCancel(tx, b, 'SELL_FAILED');
  }

  /** Lỗi phía hãng: hoàn toàn bộ số đã trả (kể cả ghế, dịch vụ bổ trợ, tiền đổi chuyến). */
  private async systemCancel(tx: Tx, b: FullBooking, reason: CancelReason) {
    if (!ACTIVE.includes(b.status as any)) return;
    await this.cancel(tx, b, reason, b.status === 'PENDING_PAYMENT' ? 0 : b.paidAmount);
  }

  // ================================================================= tác vụ định kỳ

  /** UC19: booking và yêu cầu đổi chuyến quá hạn thanh toán → EXPIRED, phát booking.expired để flight nhả chỗ. */
  async expireDue() {
    const now = new Date();
    const due = await this.prisma.booking.findMany({
      where: { status: 'PENDING_PAYMENT', expiresAt: { lt: now } },
      select: { id: true, pnr: true, voucherCode: true },
      take: 200,
    });
    let n = 0;
    for (const b of due) {
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.booking.updateMany({ where: { id: b.id, status: 'PENDING_PAYMENT', expiresAt: { lt: now } }, data: { status: 'EXPIRED' } });
        if (!moved.count) return;
        if (b.voucherCode) await releaseVoucher(tx, b.voucherCode);
        await this.cancelPendingChanges(tx, b.id);
        await enqueueEvent(tx, Events.BookingExpired, { bookingId: b.id, holdRef: b.id });
        bookingTransitions.inc({ to: 'EXPIRED' });
        n++;
      });
    }
    const changes = await this.prisma.bookingChange.findMany({ where: { status: 'PENDING_PAYMENT', expiresAt: { lt: now } }, take: 200 });
    for (const c of changes) {
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.bookingChange.updateMany({ where: { id: c.id, status: 'PENDING_PAYMENT' }, data: { status: 'EXPIRED' } });
        if (moved.count) await enqueueEvent(tx, Events.BookingExpired, { bookingId: c.bookingId, holdRef: c.id });
      });
    }
    if (n || changes.length) this.logger.log(`expired ${n} booking(s), ${changes.length} change request(s)`);
  }

  /** CONFIRMED / CHECKED_IN → COMPLETED khi chặng cuối đã khởi hành (theo giờ bay đã cập nhật). */
  async completeDue() {
    const r = await this.prisma.booking.updateMany({
      where: { status: { in: ['CONFIRMED', 'CHECKED_IN'] }, segments: { every: { departAt: { lt: new Date() } } } },
      data: { status: 'COMPLETED' },
    });
    if (r.count) {
      bookingTransitions.inc({ to: 'COMPLETED' }, r.count);
      this.logger.log(`${r.count} booking(s) COMPLETED`);
    }
  }

  /** UC29: nhắc check-in cho chặng khởi hành trong 24h tới (mỗi chặng nhắc một lần). */
  async remindCheckin() {
    const now = Date.now();
    const segs = await this.prisma.bookingSegment.findMany({
      where: {
        checkinReminderSent: false,
        flightStatus: { not: 'CANCELLED' },
        departAt: { gt: new Date(now + 3600_000), lte: new Date(now + 24 * 3600_000) },
        booking: { status: { in: ['CONFIRMED', 'CHECKED_IN'] } },
      },
      include: { booking: true, passengers: true },
      take: 200,
    });
    for (const s of segs) {
      if (s.passengers.every((p) => p.checkedInAt)) {
        await this.prisma.bookingSegment.update({ where: { id: s.id }, data: { checkinReminderSent: true } });
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.bookingSegment.updateMany({ where: { id: s.id, checkinReminderSent: false }, data: { checkinReminderSent: true } });
        if (!moved.count) return;
        const data: BookingCheckinOpenedData = {
          bookingId: s.bookingId,
          pnr: s.booking.pnr,
          segment: segmentSummary(s as any),
          contact: contactOf(s.booking),
        };
        await enqueueEvent(tx, Events.BookingCheckinOpened, data);
      });
    }
    if (segs.length) this.logger.log(`check-in reminders: ${segs.length} segment(s)`);
  }
}

export async function nextTicketNo(tx: Tx, prefix: string) {
  const [r] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('ticket_no_seq') AS n`;
  return `${prefix}-${r.n.toString()}`;
}
