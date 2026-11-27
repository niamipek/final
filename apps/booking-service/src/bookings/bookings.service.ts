import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as QRCode from 'qrcode';
import { Counter } from 'prom-client';
import {
  AppException,
  badRequest,
  BookingCreatedData,
  conflict,
  enqueueEvent,
  envInt,
  Events,
  normalizeName,
  notFound,
  paging,
  RequestUser,
} from '@fb/common';
import { Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma.service';
import { FlightClient, FlightSnapshot } from '../flight.client';
import { signLookupToken, verifyLookupToken } from '../lookup-token';
import { generatePnr, PaxType, seatFee, SeatType, validateItinerary, validatePassengers, voucherDiscount } from '../rules';
import {
  ApplyVoucherDto,
  CreateBookingDto,
  LookupDto,
  MyBookingsQuery,
  SelectAncillariesDto,
  SelectSeatsDto,
} from './bookings.dto';
import { contactOf, fareRuleOf, FULL_INCLUDE, FullBooking, recalcTotals, segmentSummary, sortSegments, toView } from './view';

export const bookingTransitions = new Counter({
  name: 'booking_status_transitions_total',
  help: 'Số lần booking chuyển sang trạng thái (PENDING_PAYMENT, CONFIRMED, EXPIRED, CANCELLED, ...)',
  labelNames: ['to'],
});

const HOLD_MINUTES = () => envInt('BOOKING_HOLD_MINUTES', 15);
/** Flight giữ chỗ lâu hơn booking 5 phút: lưới an toàn khi mất event booking.expired. */
const HOLD_GRACE_MS = 5 * 60_000;

@Injectable()
export class BookingsService {
  private readonly logger = new Logger('Bookings');

  constructor(private readonly prisma: PrismaService, private readonly flight: FlightClient) {}

  // ================================================================= truy cập

  async load(id: string): Promise<FullBooking> {
    const b = await this.prisma.booking.findUnique({ where: { id }, include: FULL_INCLUDE }).catch(() => null);
    if (!b) throw notFound('BOOKING_NOT_FOUND', 'Không tìm thấy booking');
    return b;
  }

  /** Owner: chỉ chủ booking. Booking của người khác trả 404 (không lộ là có tồn tại). */
  async owned(id: string, user: RequestUser) {
    const b = await this.load(id);
    if (b.userId !== user.id) throw notFound('BOOKING_NOT_FOUND', 'Không tìm thấy booking');
    return b;
  }

  /** Owner hoặc Lookup (`X-Lookup-Token` cấp ở UC32). Truy cập bằng lookup thì dữ liệu bị che bớt. */
  async accessible(id: string, user: RequestUser | undefined, lookupToken: string | undefined) {
    const b = await this.load(id);
    if (user && b.userId === user.id) return { booking: b, masked: false };
    if (verifyLookupToken(lookupToken) === b.id) return { booking: b, masked: true };
    throw notFound('BOOKING_NOT_FOUND', 'Không tìm thấy booking');
  }

  private editable(b: FullBooking) {
    if (b.status !== 'PENDING_PAYMENT' || b.expiresAt <= new Date()) {
      throw conflict('BOOKING_NOT_EDITABLE', 'Booking không còn ở trạng thái chờ thanh toán');
    }
  }

  // ================================================================= UC14 + UC15 tạo booking

  async create(user: RequestUser, dto: CreateBookingDto) {
    const dirs = dto.segments.map((s) => s.direction);
    if (new Set(dirs).size !== dirs.length) throw badRequest('INVALID_ITINERARY', 'Mỗi chiều (OUT/IN) chỉ có một chặng');
    if (new Set(dto.segments.map((s) => s.flightId)).size !== dto.segments.length) {
      throw badRequest('INVALID_ITINERARY', 'Hai chặng không được trùng chuyến bay');
    }

    // Bước 3: snapshot chuyến bay + fare rule + giá theo loại khách (flight-service là nơi duy nhất tính giá).
    const inputs = sortSegments(dto.segments);
    const snaps: FlightSnapshot[] = await Promise.all(inputs.map((s) => this.flight.snapshot(s.flightId, s.fareFamilyCode)));
    const plans = inputs.map((s, i) => ({
      direction: s.direction,
      flightId: s.flightId,
      origin: snaps[i].flight.origin,
      destination: snaps[i].flight.destination,
      departAt: new Date(snaps[i].flight.departAt),
      arriveAt: new Date(snaps[i].flight.arriveAt),
    }));
    validateItinerary(plans);
    validatePassengers(dto.passengers, plans.map((p) => p.departAt));

    // Bước 5–6: giữ chỗ all-or-nothing trên mọi chặng (số chỗ = ADT + CHD, INF ngồi cùng người lớn).
    const seated = dto.passengers.filter((p) => p.type !== 'INF').length;
    const bookingId = randomUUID();
    const expiresAt = new Date(Date.now() + HOLD_MINUTES() * 60_000);
    await this.flight.hold(
      bookingId,
      new Date(expiresAt.getTime() + HOLD_GRACE_MS),
      snaps.map((s) => ({ flightId: s.flight.id, cabin: s.cabin, quantity: seated })),
    );

    // Bước 7–8: sinh PNR (trùng thì sinh lại, tối đa 5 lần) và lưu mọi thứ + outbox trong một transaction.
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const b = await this.persist(bookingId, user, dto, snaps, expiresAt);
          bookingTransitions.inc({ to: 'PENDING_PAYMENT' });
          this.logger.log(`booking ${b.pnr} created, hold until ${expiresAt.toISOString()}`);
          return toView(b);
        } catch (e) {
          const pnrClash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target).includes('pnr');
          if (!pnrClash || attempt >= 5) throw e;
        }
      }
    } catch (e) {
      // 8a: lưu lỗi → bù trừ, nhả chỗ vừa giữ.
      this.logger.error(`persist booking ${bookingId} failed, releasing hold: ${(e as Error).message}`);
      await this.flight.release(bookingId).catch((err) => this.logger.error(`release ${bookingId} failed: ${err.message}`));
      throw e;
    }
  }

  private async persist(bookingId: string, user: RequestUser, dto: CreateBookingDto, snaps: FlightSnapshot[], expiresAt: Date) {
    const paxIds = dto.passengers.map(() => randomUUID());
    const segIds = snaps.map(() => randomUUID());
    const firstAdult = dto.passengers.find((p) => p.type === 'ADT')!;
    return this.prisma.$transaction(async (tx) => {
      await tx.booking.create({
        data: {
          id: bookingId,
          pnr: generatePnr(),
          userId: user.id,
          contactEmail: dto.contact.email.toLowerCase(),
          contactPhone: dto.contact.phone,
          contactName: firstAdult.fullName,
          fareAmount: 0,
          totalAmount: 0,
          expiresAt,
        },
      });
      await tx.bookingSegment.createMany({
        data: snaps.map((s, i) => ({
          id: segIds[i],
          bookingId,
          direction: sortSegments(dto.segments)[i].direction,
          flightId: s.flight.id,
          flightNo: s.flight.flightNo,
          airlineCode: s.flight.airlineCode,
          airlineName: s.flight.airlineName,
          ticketPrefix: s.flight.ticketPrefix,
          origin: s.flight.origin,
          destination: s.flight.destination,
          departAt: new Date(s.flight.departAt),
          arriveAt: new Date(s.flight.arriveAt),
          flightStatus: s.flight.status,
          cabin: s.cabin,
          fareFamilyCode: s.fareRule.code,
          fareRule: s.fareRule as any,
          basePrice: s.basePrice,
          paxFares: s.paxFares as any,
        })),
      });
      await tx.passenger.createMany({
        data: dto.passengers.map((p, i) => ({
          id: paxIds[i],
          bookingId,
          idx: i,
          type: p.type,
          fullName: p.fullName.trim().replace(/\s+/g, ' '),
          lastName: normalizeName(p.fullName).split(' ')[0],
          dob: new Date(`${p.dob}T00:00:00Z`),
          gender: p.gender,
          idNumber: p.idNumber?.toUpperCase() ?? null,
          accompanyingAdultId: p.type === 'INF' ? paxIds[p.accompanyingAdultIndex!] : null,
        })),
      });
      await tx.passengerSegment.createMany({
        data: dto.passengers.flatMap((p, i) =>
          snaps.map((s, j) => ({
            passengerId: paxIds[i],
            segmentId: segIds[j],
            fare: s.paxFares[p.type as PaxType].fare,
            tax: s.paxFares[p.type as PaxType].tax,
          })),
        ),
      });
      const b = await recalcTotals(tx, bookingId);
      const data: BookingCreatedData = {
        bookingId,
        pnr: b.pnr,
        expiresAt: expiresAt.toISOString(),
        totalAmount: b.totalAmount,
        segments: sortSegments(b.segments).map(segmentSummary),
        contact: contactOf(b),
      };
      await enqueueEvent(tx, Events.BookingCreated, data);
      return b;
    });
  }

  // ================================================================= UC17 xem booking

  async mine(user: RequestUser, q: MyBookingsQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const tabs = {
      upcoming: ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'],
      past: ['COMPLETED', 'CANCELLED', 'EXPIRED', 'REFUNDED'],
    } as const;
    const where: Prisma.BookingWhereInput = {
      userId: user.id,
      ...(q.status ? { status: q.status } : q.tab ? { status: { in: [...tabs[q.tab]] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({ where, include: FULL_INCLUDE, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.booking.count({ where }),
    ]);
    return { data: rows.map((b) => toView(b)), meta: { page, limit, total } };
  }

  async detail(id: string, user?: RequestUser, lookupToken?: string) {
    const { booking, masked } = await this.accessible(id, user, lookupToken);
    return toView(booking, { masked });
  }

  // ================================================================= UC10 chọn ghế

  async selectSeats(id: string, user: RequestUser, dto: SelectSeatsDto) {
    let b = await this.owned(id, user);
    this.editable(b);
    const segIds = new Set([...dto.selections.map((s) => s.segmentId), ...(dto.clearSegmentIds ?? [])]);
    for (const segmentId of segIds) {
      const seg = b.segments.find((s) => s.id === segmentId);
      if (!seg) throw badRequest('SEGMENT_NOT_FOUND', 'Chặng không thuộc booking', { segmentId });
      const picks = dto.selections.filter((s) => s.segmentId === segmentId).map((s) => ({ ...s, seatNo: s.seatNo.toUpperCase() }));
      for (const p of picks) {
        const pax = b.passengers.find((x) => x.id === p.passengerId);
        if (!pax) throw badRequest('PASSENGER_NOT_FOUND', 'Hành khách không thuộc booking', { passengerId: p.passengerId });
        if (pax.type === 'INF') throw badRequest('INFANT_NO_SEAT', 'Em bé (INF) ngồi cùng người lớn, không chọn ghế riêng');
      }
      if (new Set(picks.map((p) => p.passengerId)).size !== picks.length) throw badRequest('DUPLICATE_PASSENGER', 'Mỗi hành khách chỉ chọn một ghế trên một chặng');
      if (new Set(picks.map((p) => p.seatNo)).size !== picks.length) throw badRequest('DUPLICATE_SEAT', 'Hai hành khách không thể chọn cùng một ghế');

      const previous = b.passengers.flatMap((p) => p.segments).filter((ps) => ps.segmentId === segmentId && ps.seatNo).map((ps) => ps.seatNo!);
      const held = await this.flight.holdSeats(b.id, seg.flightId, picks.map((p) => p.seatNo));

      // Ghế EXIT chỉ cho người lớn không bế em bé (quy định an toàn). Vi phạm thì trả lại ghế cũ (bù trừ).
      const infantOwners = new Set(b.passengers.filter((p) => p.type === 'INF').map((p) => p.accompanyingAdultId));
      const badExit = picks.filter((p) => {
        const seat = held.seats.find((s) => s.seatNo === p.seatNo)!;
        const pax = b.passengers.find((x) => x.id === p.passengerId)!;
        return seat.seatType === 'EXIT' && (pax.type !== 'ADT' || infantOwners.has(pax.id));
      });
      if (badExit.length) {
        await this.flight.holdSeats(b.id, seg.flightId, previous).catch((e) => this.logger.warn(`restore seats failed: ${e.message}`));
        throw badRequest('EXIT_SEAT_NOT_ALLOWED', 'Ghế cạnh lối thoát hiểm chỉ dành cho người lớn không đi kèm em bé', {
          seats: badExit.map((p) => p.seatNo),
        });
      }

      const rule = fareRuleOf(seg);
      await this.prisma.$transaction(async (tx) => {
        for (const ps of b.passengers.flatMap((p) => p.segments).filter((x) => x.segmentId === segmentId)) {
          const pick = picks.find((p) => p.passengerId === ps.passengerId);
          const seat = pick ? held.seats.find((s) => s.seatNo === pick.seatNo)! : null;
          await tx.passengerSegment.update({
            where: { id: ps.id },
            data: seat
              ? { seatNo: seat.seatNo, seatType: seat.seatType, seatFee: seatFee(rule, seat.seatType as SeatType, seat.extraFee) }
              : { seatNo: null, seatType: null, seatFee: 0 },
          });
        }
        await recalcTotals(tx, b.id);
      });
      b = await this.load(b.id);
    }
    return toView(b);
  }

  // ================================================================= UC31 dịch vụ bổ trợ

  async selectAncillaries(id: string, user: RequestUser, dto: SelectAncillariesDto) {
    const b = await this.owned(id, user);
    this.editable(b);
    const codes = [...new Set(dto.items.map((i) => i.code.toUpperCase()))];
    const catalog = codes.length ? (await this.flight.ancillaries(codes)).items : [];
    const seen = new Set<string>();
    const rows = dto.items.map((it) => {
      const pax = b.passengers.find((p) => p.id === it.passengerId);
      if (!pax) throw badRequest('PASSENGER_NOT_FOUND', 'Hành khách không thuộc booking', { passengerId: it.passengerId });
      const ps = pax.segments.find((s) => s.segmentId === it.segmentId);
      if (!ps) throw badRequest('SEGMENT_NOT_FOUND', 'Chặng không thuộc booking', { segmentId: it.segmentId });
      const item = catalog.find((c) => c.code === it.code.toUpperCase())!;
      if (item.type === 'BAGGAGE' && pax.type === 'INF') {
        throw badRequest('INFANT_NO_BAGGAGE', 'Em bé (INF) không có hành lý ký gửi riêng', { passengerId: pax.id });
      }
      const key = `${ps.id}:${item.type}`;
      if (seen.has(key)) throw badRequest('DUPLICATE_ANCILLARY', `Mỗi hành khách chỉ chọn một gói ${item.type === 'BAGGAGE' ? 'hành lý' : 'suất ăn'} trên mỗi chặng`);
      seen.add(key);
      // Giá lấy từ flight-service, không tin giá FE gửi lên.
      return { passengerSegmentId: ps.id, type: item.type, code: item.code, name: item.name, weightKg: item.weightKg, price: item.price };
    });
    const psIds = b.passengers.flatMap((p) => p.segments.map((s) => s.id));
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.bookingAncillary.deleteMany({ where: { passengerSegmentId: { in: psIds } } });
      if (rows.length) await tx.bookingAncillary.createMany({ data: rows });
      return recalcTotals(tx, b.id);
    });
    return toView(updated);
  }

  // ================================================================= UC16 voucher

  async applyVoucher(id: string, user: RequestUser, dto: ApplyVoucherDto) {
    const b = await this.owned(id, user);
    this.editable(b);
    const code = dto.code.trim().toUpperCase();
    if (b.voucherCode === code) return toView(b);
    const v = await this.prisma.voucher.findUnique({ where: { code } });
    const now = new Date();
    if (!v || !v.active || v.validFrom > now || v.validTo < now) throw badRequest('VOUCHER_INVALID', 'Mã giảm giá không tồn tại hoặc đã hết hạn');
    const discount = voucherDiscount(v, b.fareAmount);
    if (!discount) throw badRequest('VOUCHER_NOT_APPLICABLE', `Đơn hàng chưa đạt giá trị tối thiểu ${v.minAmount.toLocaleString('vi-VN')}đ`);
    const updated = await this.prisma.$transaction(async (tx) => {
      const n = await tx.$executeRaw`UPDATE vouchers SET used_count = used_count + 1 WHERE code = ${code} AND used_count < usage_limit`;
      if (!n) throw conflict('VOUCHER_EXHAUSTED', 'Mã giảm giá đã hết lượt sử dụng');
      if (b.voucherCode) await releaseVoucher(tx, b.voucherCode);
      await tx.booking.update({ where: { id: b.id }, data: { voucherCode: code, discountAmount: discount } });
      return recalcTotals(tx, b.id);
    });
    return toView(updated);
  }

  // ================================================================= UC32 tra cứu PNR + họ

  async lookup(dto: LookupDto) {
    const b = await this.prisma.booking.findFirst({
      where: { pnr: dto.pnr.toUpperCase(), passengers: { some: { lastName: normalizeName(dto.lastName) } } },
      include: FULL_INCLUDE,
    });
    // Không nói rõ sai PNR hay sai họ để tránh bị dò.
    if (!b) throw notFound('BOOKING_NOT_FOUND', 'Không tìm thấy đặt chỗ với PNR và họ đã nhập');
    return { booking: toView(b, { masked: true }), ...signLookupToken(b.id) };
  }

  // ================================================================= UC20 vé điện tử

  async ticket(id: string, user?: RequestUser, lookupToken?: string) {
    const { booking: b, masked } = await this.accessible(id, user, lookupToken);
    if (!['CONFIRMED', 'CHECKED_IN', 'COMPLETED'].includes(b.status)) {
      throw conflict('TICKET_NOT_ISSUED', 'Vé chỉ được xuất sau khi thanh toán thành công');
    }
    const segs = sortSegments(b.segments);
    const tickets = [];
    for (const s of segs) {
      for (const p of b.passengers) {
        const ps = p.segments.find((x) => x.segmentId === s.id)!;
        tickets.push({
          passengerName: p.fullName,
          type: p.type,
          ticketNo: ps.ticketNo,
          flightNo: s.flightNo,
          origin: s.origin,
          destination: s.destination,
          departAt: s.departAt,
          arriveAt: s.arriveAt,
          cabin: s.cabin,
          fareFamily: fareRuleOf(s).name,
          seatNo: ps.seatNo,
          baggage: { carryOnKg: fareRuleOf(s).carryOnKg, checkedKg: fareRuleOf(s).checkedKg + ps.ancillaries.reduce((a, x) => a + (x.weightKg ?? 0), 0) },
          qr: await QRCode.toDataURL(`PNR:${b.pnr};TKT:${ps.ticketNo}`, { margin: 1, width: 180 }),
        });
      }
    }
    return { pnr: b.pnr, status: b.status, contact: toView(b, { masked }).contact, tickets };
  }
}

/** Trả lại một lượt dùng voucher (booking hết hạn / đổi mã khác). */
export async function releaseVoucher(tx: Prisma.TransactionClient, code: string) {
  await tx.$executeRaw`UPDATE vouchers SET used_count = GREATEST(used_count - 1, 0) WHERE code = ${code}`;
}

export function isAppError(e: unknown, code: string) {
  return e instanceof AppException && (e.getResponse() as any)?.errorCode === code;
}
