import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  badRequest,
  BookingChangedData,
  conflict,
  enqueueEvent,
  envInt,
  Events,
  notFound,
  PaymentSucceededData,
  RequestUser,
} from '@fb/common';
import { PrismaService } from '../prisma.service';
import { FlightClient, FlightSnapshot } from '../flight.client';
import { changeQuote, PaxFares, PaxType } from '../rules';
import { BookingsService } from './bookings.service';
import { LifecycleService, nextTicketNo } from './lifecycle.service';
import { ChangeDto, ChangeQuoteQuery } from './bookings.dto';
import { contactOf, fareRuleOf, FullBooking, recalcTotals, segmentSummary, toView, Tx } from './view';

const HOLD_MINUTES = () => envInt('BOOKING_HOLD_MINUTES', 15);
const HOLD_GRACE_MS = 5 * 60_000;

/**
 * UC33 đổi chuyến (cùng tuyến, cùng gói, giá mới ≥ giá cũ, trước giờ bay ≥ 3h).
 * Giữ chỗ chuyến mới bằng `newHoldRef` = changeId → khách trả chênh lệch + phí đổi qua P1 → payment.succeeded (purpose CHANGE)
 * → áp dụng đổi, cấp số vé mới, phát booking.changed (flight nhả chỗ chuyến cũ, chốt chỗ chuyến mới).
 */
@Injectable()
export class ChangeService {
  private readonly logger = new Logger('Change');

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly lifecycle: LifecycleService,
    private readonly flight: FlightClient,
  ) {}

  private async prepare(b: FullBooking, segmentId: string | undefined, newFlightId: string) {
    if (b.status !== 'CONFIRMED') throw conflict('BOOKING_NOT_CHANGEABLE', 'Chỉ đổi được booking đã thanh toán và chưa check-in');
    const seg = segmentId ? b.segments.find((s) => s.id === segmentId) : b.segments.find((s) => s.direction === 'OUT');
    if (!seg) throw badRequest('SEGMENT_NOT_FOUND', 'Chặng không thuộc booking');
    if (seg.flightId === newFlightId) throw badRequest('CHANGE_NOT_ALLOWED', 'Chuyến mới trùng chuyến hiện tại');

    const snap: FlightSnapshot = await this.flight.snapshot(newFlightId, seg.fareFamilyCode);
    if (snap.flight.origin !== seg.origin || snap.flight.destination !== seg.destination) {
      throw badRequest('CHANGE_NOT_ALLOWED', 'Chỉ đổi sang chuyến cùng tuyến');
    }
    const other = b.segments.find((s) => s.id !== seg.id);
    const newDepart = new Date(snap.flight.departAt);
    const newArrive = new Date(snap.flight.arriveAt);
    if (other && seg.direction === 'OUT' && newArrive >= other.departAt) throw badRequest('CHANGE_NOT_ALLOWED', 'Chặng đi mới phải hạ cánh trước giờ bay chặng về');
    if (other && seg.direction === 'IN' && newDepart <= other.arriveAt) throw badRequest('CHANGE_NOT_ALLOWED', 'Chặng về mới phải khởi hành sau khi chặng đi hạ cánh');

    const paxTypes = b.passengers.map((p) => p.type as PaxType);
    const q = changeQuote({
      rule: fareRuleOf(seg),
      oldDepartAt: seg.departAt,
      oldBasePrice: seg.basePrice,
      newBasePrice: snap.basePrice,
      oldPaxFares: seg.paxFares as unknown as PaxFares,
      newPaxFares: snap.paxFares,
      paxTypes,
      cutoffHours: envInt('BOOKING_CUTOFF_HOURS', 3),
    });
    return { seg, snap, q, seated: paxTypes.filter((t) => t !== 'INF').length };
  }

  /** B13 */
  async quote(id: string, user: RequestUser, query: ChangeQuoteQuery) {
    const b = await this.bookings.owned(id, user);
    const { seg, snap, q } = await this.prepare(b, query.segmentId, query.newFlightId);
    return {
      segmentId: seg.id,
      oldFlight: { id: seg.flightId, flightNo: seg.flightNo, departAt: seg.departAt, basePrice: seg.basePrice },
      newFlight: { id: snap.flight.id, flightNo: snap.flight.flightNo, departAt: snap.flight.departAt, basePrice: snap.basePrice },
      ...q,
      note: 'Phí đổi không hoàn; ghế đã chọn trên chuyến cũ không chuyển sang chuyến mới (tự gán khi check-in).',
    };
  }

  /** B14: giữ chỗ chuyến mới, tạo yêu cầu đổi chờ thanh toán (FE thanh toán qua P1 với changeId). */
  async request(id: string, user: RequestUser, dto: ChangeDto) {
    const b = await this.bookings.owned(id, user);
    if (b.changes.some((c) => c.status === 'PENDING_PAYMENT' && c.expiresAt > new Date())) {
      throw conflict('CHANGE_PENDING', 'Booking đang có yêu cầu đổi chuyến chờ thanh toán');
    }
    const { seg, snap, q, seated } = await this.prepare(b, dto.segmentId, dto.newFlightId);
    const changeId = randomUUID();
    const expiresAt = new Date(Date.now() + HOLD_MINUTES() * 60_000);
    await this.flight.hold(changeId, new Date(expiresAt.getTime() + HOLD_GRACE_MS), [{ flightId: snap.flight.id, cabin: snap.cabin, quantity: seated }]);
    try {
      const change = await this.prisma.$transaction(async (tx) => {
        const c = await tx.bookingChange.create({
          data: {
            id: changeId,
            bookingId: b.id,
            segmentId: seg.id,
            oldFlightId: seg.flightId,
            newFlightId: snap.flight.id,
            newSnapshot: snap as any,
            fareDiff: q.fareDiff,
            changeFee: q.changeFee,
            amount: q.amount,
            expiresAt,
            status: q.amount === 0 ? 'COMPLETED' : 'PENDING_PAYMENT',
            completedAt: q.amount === 0 ? new Date() : null,
          },
        });
        // Không phải trả thêm (vd gói FLEX, cùng giá) → đổi ngay.
        if (q.amount === 0) await this.apply(tx, c.id);
        return c;
      });
      return {
        changeId: change.id,
        status: change.status,
        amount: change.amount,
        fareDiff: change.fareDiff,
        changeFee: change.changeFee,
        expiresAt: change.status === 'PENDING_PAYMENT' ? change.expiresAt : null,
        booking: toView(await this.bookings.load(b.id)),
      };
    } catch (e) {
      await this.flight.release(changeId).catch(() => undefined);
      throw e;
    }
  }

  /** payment.succeeded với purpose CHANGE. */
  async onPaid(tx: Tx, d: PaymentSucceededData) {
    const c = d.changeId ? await tx.bookingChange.findUnique({ where: { id: d.changeId } }) : null;
    if (!c) return this.lifecycle.reject(tx, d, 'LATE');
    if (c.paymentId === d.paymentId) return;
    const won = await tx.bookingChange.updateMany({
      where: { id: c.id, status: 'PENDING_PAYMENT', amount: d.amount },
      data: { status: 'COMPLETED', paymentId: d.paymentId, completedAt: new Date() },
    });
    if (!won.count) return this.lifecycle.reject(tx, d, c.status === 'PENDING_PAYMENT' ? 'AMOUNT_MISMATCH' : 'LATE');
    await this.apply(tx, c.id);
  }

  /** Áp dụng đổi chuyến: cập nhật snapshot chặng, giá vé, cấp lại số vé, bỏ ghế/check-in cũ; phát booking.changed. */
  private async apply(tx: Tx, changeId: string) {
    const c = await tx.bookingChange.findUniqueOrThrow({ where: { id: changeId } });
    const snap = c.newSnapshot as unknown as FlightSnapshot;
    const seg = await tx.bookingSegment.update({
      where: { id: c.segmentId },
      data: {
        flightId: snap.flight.id,
        flightNo: snap.flight.flightNo,
        airlineCode: snap.flight.airlineCode,
        airlineName: snap.flight.airlineName,
        ticketPrefix: snap.flight.ticketPrefix,
        departAt: new Date(snap.flight.departAt),
        arriveAt: new Date(snap.flight.arriveAt),
        flightStatus: snap.flight.status,
        fareRule: snap.fareRule as any,
        basePrice: snap.basePrice,
        paxFares: snap.paxFares as any,
        checkinReminderSent: false,
      },
    });
    const pss = await tx.passengerSegment.findMany({ where: { segmentId: seg.id }, include: { passenger: true } });
    for (const ps of pss) {
      const f = snap.paxFares[ps.passenger.type as PaxType];
      await tx.passengerSegment.update({
        where: { id: ps.id },
        data: {
          fare: f.fare,
          tax: f.tax,
          seatNo: null,
          seatType: null,
          seatFee: 0,
          ticketNo: await nextTicketNo(tx, snap.flight.ticketPrefix),
          checkedInAt: null,
          boardingPassNo: null,
        },
      });
    }
    await tx.booking.update({ where: { id: c.bookingId }, data: { paidAmount: { increment: c.amount } } });
    const b = await recalcTotals(tx, c.bookingId);
    const data: BookingChangedData = {
      bookingId: b.id,
      pnr: b.pnr,
      holdRef: b.id,
      oldFlightId: c.oldFlightId,
      newHoldRef: c.id,
      segment: segmentSummary(b.segments.find((s) => s.id === seg.id)!),
      contact: contactOf(b),
    };
    await enqueueEvent(tx, Events.BookingChanged, data);
    this.logger.log(`booking ${b.pnr}: segment changed ${c.oldFlightId} -> ${snap.flight.flightNo}`);
  }

  /** BI2 */
  async internal(bookingId: string, changeId: string) {
    const c = await this.prisma.bookingChange.findFirst({ where: { id: changeId, bookingId }, include: { booking: true } });
    if (!c) throw notFound('CHANGE_NOT_FOUND', 'Không tìm thấy yêu cầu đổi chuyến');
    return {
      id: c.id,
      bookingId: c.bookingId,
      pnr: c.booking.pnr,
      userId: c.booking.userId,
      status: c.status,
      amount: c.amount,
      expiresAt: c.expiresAt,
      payable: c.status === 'PENDING_PAYMENT' && c.expiresAt > new Date() && c.booking.status === 'CONFIRMED',
    };
  }
}

