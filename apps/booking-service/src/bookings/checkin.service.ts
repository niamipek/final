import { Injectable, Logger } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { badRequest, BoardingPass, BookingCheckedInData, conflict, enqueueEvent, Events, RequestUser } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { FlightClient } from '../flight.client';
import { checkinWindow, gateFor, isCheckinOpen } from '../rules';
import { CheckinDto } from './bookings.dto';
import { bookingTransitions, BookingsService } from './bookings.service';
import { contactOf, FULL_INCLUDE, FullBooking, sortSegments } from './view';

const BOARDING_BEFORE_MS = 40 * 60_000;

/** UC21: check-in online (mở 24h, đóng 1h trước giờ bay), tự gán ghế cho khách chưa chọn, cấp boarding pass. */
@Injectable()
export class CheckinService {
  private readonly logger = new Logger('Checkin');

  constructor(private readonly prisma: PrismaService, private readonly bookings: BookingsService, private readonly flight: FlightClient) {}

  async checkin(id: string, user: RequestUser | undefined, lookupToken: string | undefined, dto: CheckinDto) {
    const { booking: b } = await this.bookings.accessible(id, user, lookupToken);
    if (b.status !== 'CONFIRMED' && b.status !== 'CHECKED_IN') {
      throw conflict('BOOKING_NOT_CHECKINABLE', 'Chỉ check-in được booking đã thanh toán');
    }
    const seg = b.segments.find((s) => s.id === dto.segmentId);
    if (!seg) throw badRequest('SEGMENT_NOT_FOUND', 'Chặng không thuộc booking');
    if (seg.flightStatus === 'CANCELLED') throw conflict('FLIGHT_CANCELLED', 'Chuyến bay đã bị hủy');
    if (!isCheckinOpen(seg.departAt)) {
      const w = checkinWindow(seg.departAt);
      throw conflict('CHECKIN_WINDOW_CLOSED', 'Check-in online mở từ 24h đến 1h trước giờ bay', w);
    }

    // Hành khách cần check-in: theo danh sách (INF quy về người lớn đi kèm), mặc định là tất cả.
    const wanted = new Set<string>();
    for (const pid of dto.passengerIds ?? b.passengers.map((p) => p.id)) {
      const p = b.passengers.find((x) => x.id === pid);
      if (!p) throw badRequest('PASSENGER_NOT_FOUND', 'Hành khách không thuộc booking', { passengerId: pid });
      wanted.add(p.type === 'INF' ? p.accompanyingAdultId! : p.id);
    }
    for (const inf of b.passengers.filter((p) => p.type === 'INF' && wanted.has(p.accompanyingAdultId!))) wanted.add(inf.id);
    const targets = b.passengers.filter((p) => wanted.has(p.id));
    const psOf = (pid: string) => b.passengers.find((p) => p.id === pid)!.segments.find((x) => x.segmentId === seg.id)!;

    // Tự gán ghế cho khách có ghế (ADT/CHD) chưa chọn ghế; ưu tiên ngồi cạnh nhau.
    const needSeat = targets.filter((p) => p.type !== 'INF' && !psOf(p.id).seatNo && !psOf(p.id).checkedInAt);
    let assigned: string[] = [];
    if (needSeat.length) {
      assigned = (await this.flight.autoAssign(b.id, seg.flightId, seg.cabin, needSeat.length)).seatNos;
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const p of targets) {
        const ps = psOf(p.id);
        if (ps.checkedInAt) continue;
        const k = needSeat.findIndex((x) => x.id === p.id);
        await tx.passengerSegment.update({
          where: { id: ps.id },
          data: {
            checkedInAt: now,
            boardingPassNo: `${b.pnr}${seg.direction === 'OUT' ? 1 : 2}${String(p.idx + 1).padStart(2, '0')}`,
            ...(k >= 0 ? { seatNo: assigned[k], seatType: 'STANDARD' } : {}),
          },
        });
      }
      const fresh = await tx.booking.findUniqueOrThrow({ where: { id: b.id }, include: FULL_INCLUDE });
      const allIn = fresh.passengers.every((p) => p.segments.find((x) => x.segmentId === seg.id)!.checkedInAt);
      if (allIn && fresh.status === 'CONFIRMED') {
        await tx.booking.update({ where: { id: b.id }, data: { status: 'CHECKED_IN' } });
        bookingTransitions.inc({ to: 'CHECKED_IN' });
      }
      const data: BookingCheckedInData = {
        bookingId: b.id,
        pnr: b.pnr,
        boardingPasses: this.passes(fresh, seg.id),
        contact: contactOf(fresh),
      };
      await enqueueEvent(tx, Events.BookingCheckedIn, data);
    });
    this.logger.log(`booking ${b.pnr}: ${targets.length} passenger(s) checked in on ${seg.flightNo}`);
    return this.boardingPass(id, user, lookupToken);
  }

  /** B11: boarding pass của các hành khách đã check-in, kèm QR. */
  async boardingPass(id: string, user: RequestUser | undefined, lookupToken: string | undefined) {
    const { booking: b } = await this.bookings.accessible(id, user, lookupToken);
    const passes = [];
    for (const s of sortSegments(b.segments)) {
      for (const bp of this.passes(b, s.id)) {
        passes.push({ ...bp, qr: await QRCode.toDataURL(`BP:${bp.boardingPassNo};PNR:${b.pnr};SEAT:${bp.seatNo ?? 'INF'}`, { margin: 1, width: 180 }) });
      }
    }
    if (!passes.length) throw conflict('NOT_CHECKED_IN', 'Chưa có hành khách nào check-in');
    return { pnr: b.pnr, boardingPasses: passes };
  }

  private passes(b: FullBooking, segmentId: string): BoardingPass[] {
    const s = b.segments.find((x) => x.id === segmentId)!;
    return b.passengers
      .map((p) => ({ p, ps: p.segments.find((x) => x.segmentId === segmentId)! }))
      .filter(({ ps }) => ps.checkedInAt && ps.boardingPassNo)
      .map(({ p, ps }) => ({
        passengerName: p.type === 'INF' ? `${p.fullName} (INF)` : p.fullName,
        flightNo: s.flightNo,
        origin: s.origin,
        destination: s.destination,
        departAt: s.departAt.toISOString(),
        boardingAt: new Date(s.departAt.getTime() - BOARDING_BEFORE_MS).toISOString(),
        seatNo: ps.seatNo,
        boardingPassNo: ps.boardingPassNo!,
        gate: gateFor(s.flightNo),
      }));
  }
}
