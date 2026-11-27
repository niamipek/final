import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import {
  badRequest,
  conflict,
  enqueueEvent,
  Events,
  envInt,
  notFound,
  paging,
  vnDayRange,
  VN_OFFSET_MS,
} from '@fb/common';
import { PrismaService } from '../prisma.service';
import { cabinTotals, generateSeats, SeatLayout } from '../layout';
import { PaxCounts, paxFares, quote } from '../pricing';
import { CreateFlightDto, FlightStatusDto, ListFlightsQuery, SearchQuery, SetFaresDto, UpdateFlightDto } from './flights.dto';

export const REDIS = 'REDIS';
const SEARCH_CACHE_SECONDS = 60;
const TURNAROUND_MS = 30 * 60 * 1000;

const cutoffMs = () => envInt('BOOKING_CUTOFF_HOURS', 3) * 60 * 60 * 1000;

function validatePax(p: Partial<PaxCounts>): PaxCounts {
  const pax = { adults: p.adults ?? 1, children: p.children ?? 0, infants: p.infants ?? 0 };
  if (pax.adults < 1) throw badRequest('INVALID_PASSENGERS', 'Cần ít nhất 1 người lớn');
  if (pax.adults + pax.children > 9) throw badRequest('INVALID_PASSENGERS', 'Tối đa 9 khách (người lớn + trẻ em)');
  if (pax.infants > pax.adults) throw badRequest('INVALID_PASSENGERS', 'Số em bé không được vượt số người lớn');
  return pax;
}

/** "HH:mm" giờ Việt Nam của một mốc UTC */
function vnTime(d: Date) {
  const t = new Date(d.getTime() + VN_OFFSET_MS);
  return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

@Injectable()
export class FlightsService {
  private readonly logger = new Logger('Flights');

  constructor(private readonly prisma: PrismaService, @Inject(REDIS) private readonly redis: Redis) {}

  // ---------------------------------------------------------------- UC07 tìm kiếm

  async search(q: SearchQuery) {
    const pax = validatePax(q);
    const from = q.from.toUpperCase();
    const to = q.to.toUpperCase();
    if (from === to) throw badRequest('VALIDATION_ERROR', 'Điểm đi phải khác điểm đến');
    const todayVn = new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
    if (q.departDate < todayVn) throw badRequest('VALIDATION_ERROR', 'Ngày đi không được ở quá khứ');
    if (q.tripType === 'ROUND_TRIP') {
      if (!q.returnDate) throw badRequest('VALIDATION_ERROR', 'Khứ hồi cần ngày về');
      if (q.returnDate < q.departDate) throw badRequest('VALIDATION_ERROR', 'Ngày về phải sau hoặc bằng ngày đi');
    }

    const key = `search:${JSON.stringify({ ...q, from, to })}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) return { ...JSON.parse(cached), cached: true };

    const cabin = q.cabin ?? 'ECONOMY';
    const outbound = await this.searchOneWay(from, to, q.departDate, cabin, pax, q);
    const inbound = q.tripType === 'ROUND_TRIP' ? await this.searchOneWay(to, from, q.returnDate!, cabin, pax, q) : undefined;
    const result = { tripType: q.tripType, cabin, passengers: pax, outbound, ...(inbound ? { inbound } : {}) };
    await this.redis.set(key, JSON.stringify(result), 'EX', SEARCH_CACHE_SECONDS).catch(() => undefined);
    return { ...result, cached: false };
  }

  private async searchOneWay(from: string, to: string, date: string, cabin: 'ECONOMY' | 'BUSINESS', pax: PaxCounts, q: SearchQuery) {
    const [start, end] = vnDayRange(date);
    const earliest = new Date(Date.now() + cutoffMs());
    const flights = await this.prisma.flight.findMany({
      where: {
        originCode: from,
        destinationCode: to,
        status: 'SCHEDULED',
        departAt: { gte: start > earliest ? start : earliest, lt: end },
      },
      include: {
        airline: true,
        inventory: { where: { cabin } },
        fares: { where: { active: true, fareFamily: { cabin } }, include: { fareFamily: true } },
      },
      orderBy: { departAt: 'asc' },
    });
    const seatsNeeded = pax.adults + pax.children;
    const airlines = q.airlines?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    let rows = flights
      .map((f) => {
        const inv = f.inventory[0];
        const seatsLeft = inv ? inv.total - inv.held - inv.sold : 0;
        const fares = f.fares
          .sort((a, b) => a.price - b.price)
          .map((fa) => ({ fareFamilyCode: fa.fareFamilyCode, name: fa.fareFamily.name, price: fa.price }));
        const lowest = fares[0];
        return {
          id: f.id,
          flightNo: f.flightNo,
          airline: { code: f.airline.code, name: f.airline.name },
          origin: f.originCode,
          destination: f.destinationCode,
          departAt: f.departAt,
          arriveAt: f.arriveAt,
          departTimeVn: vnTime(f.departAt),
          durationMinutes: Math.round((f.arriveAt.getTime() - f.departAt.getTime()) / 60000),
          cabin,
          seatsLeft,
          lowestPrice: lowest?.price ?? null,
          lowestFareFamily: lowest?.fareFamilyCode ?? null,
          estimatedTotal: lowest ? quote(lowest.price, pax).total : null,
          fares,
        };
      })
      .filter((r) => r.seatsLeft >= seatsNeeded && r.lowestPrice !== null);
    if (airlines?.length) rows = rows.filter((r) => airlines.includes(r.airline.code));
    if (q.minPrice !== undefined) rows = rows.filter((r) => r.lowestPrice! >= q.minPrice!);
    if (q.maxPrice !== undefined) rows = rows.filter((r) => r.lowestPrice! <= q.maxPrice!);
    if (q.departFrom) rows = rows.filter((r) => r.departTimeVn >= q.departFrom!);
    if (q.departTo) rows = rows.filter((r) => r.departTimeVn <= q.departTo!);
    if (q.sort === 'price') rows.sort((a, b) => a.lowestPrice! - b.lowestPrice!);
    if (q.sort === 'duration') rows.sort((a, b) => a.durationMinutes - b.durationMinutes);
    if (q.sort === 'departTime') rows.sort((a, b) => a.departAt.getTime() - b.departAt.getTime());
    return rows;
  }

  // ---------------------------------------------------------------- UC09 chi tiết + giá gói

  async detail(id: string, paxQuery: Partial<PaxCounts>) {
    const f = await this.prisma.flight.findUnique({
      where: { id },
      include: {
        airline: true,
        aircraft: { select: { model: true, registration: true } },
        inventory: true,
        fares: { where: { active: true }, include: { fareFamily: true } },
      },
    });
    if (!f) throw notFound('FLIGHT_NOT_FOUND', 'Không tìm thấy chuyến bay');
    const withPax = paxQuery.adults !== undefined || paxQuery.children !== undefined || paxQuery.infants !== undefined;
    const pax = withPax ? validatePax(paxQuery) : undefined;
    const cabins = f.inventory.map((inv) => ({
      cabin: inv.cabin,
      seatsLeft: inv.total - inv.held - inv.sold,
      fareFamilies: f.fares
        .filter((fa) => fa.fareFamily.cabin === inv.cabin)
        .sort((a, b) => a.fareFamily.sortOrder - b.fareFamily.sortOrder)
        .map((fa) => ({
          ...this.fareRule(fa.fareFamily),
          price: fa.price,
          paxFares: paxFares(fa.price),
          ...(pax ? { estimate: quote(fa.price, pax) } : {}),
        })),
    }));
    return {
      id: f.id,
      flightNo: f.flightNo,
      airline: { code: f.airline.code, name: f.airline.name },
      aircraft: f.aircraft,
      origin: f.originCode,
      destination: f.destinationCode,
      departAt: f.departAt,
      arriveAt: f.arriveAt,
      durationMinutes: Math.round((f.arriveAt.getTime() - f.departAt.getTime()) / 60000),
      status: f.status,
      bookable: this.isBookable(f),
      ...(pax ? { passengers: pax } : {}),
      cabins,
    };
  }

  /** F4 · UC10: sơ đồ ghế. Ghế HELD đã quá hạn được trả về như AVAILABLE; không lộ holdRef. */
  async seatMap(id: string) {
    const f = await this.prisma.flight.findUnique({ where: { id }, select: { id: true, flightNo: true } });
    if (!f) throw notFound('FLIGHT_NOT_FOUND', 'Không tìm thấy chuyến bay');
    const seats = await this.prisma.flightSeat.findMany({ where: { flightId: id }, orderBy: [{ row: 'asc' }, { seatNo: 'asc' }] });
    const now = new Date();
    return {
      flightId: id,
      flightNo: f.flightNo,
      seats: seats.map((s) => ({
        seatNo: s.seatNo,
        row: s.row,
        cabin: s.cabin,
        seatType: s.seatType,
        extraFee: s.extraFee,
        status: s.status === 'HELD' && s.holdExpiresAt && s.holdExpiresAt < now ? 'AVAILABLE' : s.status,
      })),
    };
  }

  /** FI1: snapshot chuyến bay + fare rule + giá vé theo loại khách, kiểm tra còn đặt được. */
  async snapshot(id: string, fareCode: string) {
    const f = await this.prisma.flight.findUnique({
      where: { id },
      include: { airline: true, fares: { where: { fareFamilyCode: fareCode }, include: { fareFamily: true } } },
    });
    if (!f) throw notFound('FLIGHT_NOT_FOUND', 'Không tìm thấy chuyến bay');
    const fare = f.fares[0];
    if (!fare || !fare.active) throw notFound('FARE_NOT_FOUND', `Chuyến ${f.flightNo} không bán gói ${fareCode}`);
    if (!this.isBookable(f)) {
      throw conflict('FLIGHT_NOT_BOOKABLE', `Chuyến ${f.flightNo} không còn nhận đặt chỗ (chỉ nhận chuyến SCHEDULED, trước giờ bay ≥ ${envInt('BOOKING_CUTOFF_HOURS', 3)}h)`);
    }
    return {
      flight: {
        id: f.id,
        flightNo: f.flightNo,
        airlineCode: f.airline.code,
        airlineName: f.airline.name,
        ticketPrefix: f.airline.ticketPrefix,
        origin: f.originCode,
        destination: f.destinationCode,
        departAt: f.departAt,
        arriveAt: f.arriveAt,
        status: f.status,
      },
      cabin: fare.fareFamily.cabin,
      fareRule: this.fareRule(fare.fareFamily),
      basePrice: fare.price,
      paxFares: paxFares(fare.price),
      snapshotAt: new Date().toISOString(),
    };
  }

  private isBookable(f: { status: string; departAt: Date }) {
    return f.status === 'SCHEDULED' && f.departAt.getTime() - Date.now() >= cutoffMs();
  }

  fareRule(ff: {
    code: string;
    name: string;
    cabin: string;
    carryOnKg: number;
    checkedKg: number;
    changeable: boolean;
    changeFee: number;
    refundable: boolean;
    refundFeePct: number;
    freeSeatSelection: string;
    standardSeatFee: number;
  }) {
    return {
      code: ff.code,
      name: ff.name,
      cabin: ff.cabin,
      carryOnKg: ff.carryOnKg,
      checkedKg: ff.checkedKg,
      changeable: ff.changeable,
      changeFee: ff.changeFee,
      refundable: ff.refundable,
      refundFeePct: ff.refundFeePct,
      freeSeatSelection: ff.freeSeatSelection,
      standardSeatFee: ff.standardSeatFee,
    };
  }

  // ---------------------------------------------------------------- UC12 admin

  async list(q: ListFlightsQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: any = {};
    if (q.date) {
      const [s, e] = vnDayRange(q.date);
      where.departAt = { gte: s, lt: e };
    }
    if (q.from) where.originCode = q.from.toUpperCase();
    if (q.to) where.destinationCode = q.to.toUpperCase();
    if (q.status) where.status = q.status;
    const [data, total] = await Promise.all([
      this.prisma.flight.findMany({ where, skip, take, orderBy: { departAt: 'asc' }, include: { airline: true, inventory: true } }),
      this.prisma.flight.count({ where }),
    ]);
    return { data, meta: { page, limit, total } };
  }

  async get(id: string) {
    const f = await this.prisma.flight.findUnique({
      where: { id },
      include: { airline: true, aircraft: true, inventory: true, fares: { include: { fareFamily: true } } },
    });
    if (!f) throw notFound('FLIGHT_NOT_FOUND', 'Không tìm thấy chuyến bay');
    return f;
  }

  async create(dto: CreateFlightDto) {
    const departAt = new Date(dto.departAt);
    const arriveAt = new Date(dto.arriveAt);
    const origin = dto.originCode.toUpperCase();
    const dest = dto.destinationCode.toUpperCase();
    if (origin === dest) throw badRequest('VALIDATION_ERROR', 'Điểm đi phải khác điểm đến');
    if (arriveAt <= departAt) throw badRequest('VALIDATION_ERROR', 'Giờ đến phải sau giờ đi');
    if (departAt <= new Date()) throw badRequest('VALIDATION_ERROR', 'Giờ đi phải ở tương lai');
    const [o, d, airline, aircraft] = await Promise.all([
      this.prisma.airport.findUnique({ where: { code: origin } }),
      this.prisma.airport.findUnique({ where: { code: dest } }),
      this.prisma.airline.findUnique({ where: { id: dto.airlineId } }),
      this.prisma.aircraft.findUnique({ where: { id: dto.aircraftId } }),
    ]);
    if (!o || !d) throw badRequest('AIRPORT_NOT_FOUND', 'Sân bay không tồn tại');
    if (!airline) throw badRequest('AIRLINE_NOT_FOUND', 'Hãng bay không tồn tại');
    if (!aircraft) throw badRequest('AIRCRAFT_NOT_FOUND', 'Máy bay không tồn tại');
    if (aircraft.airlineId !== airline.id) throw badRequest('AIRCRAFT_AIRLINE_MISMATCH', 'Máy bay không thuộc hãng này');
    await this.ensureNoScheduleConflict(aircraft.id, departAt, arriveAt);

    const seats = generateSeats(aircraft.seatLayout as unknown as SeatLayout);
    const cabins = new Set(seats.map((s) => s.cabin));
    const fares = dto.fares ?? [];
    await this.validateFares(fares, cabins);

    const flight = await this.prisma.$transaction(async (tx) => {
      const f = await tx.flight.create({
        data: { flightNo: dto.flightNo, airlineId: airline.id, aircraftId: aircraft.id, originCode: origin, destinationCode: dest, departAt, arriveAt },
      });
      await tx.cabinInventory.createMany({ data: cabinTotals(seats).map((c) => ({ flightId: f.id, ...c })) });
      await tx.flightSeat.createMany({ data: seats.map((s) => ({ flightId: f.id, ...s })) });
      if (fares.length) {
        await tx.flightFare.createMany({ data: fares.map((fa) => ({ flightId: f.id, fareFamilyCode: fa.fareFamilyCode, price: fa.price, active: fa.active ?? true })) });
      }
      return f;
    });
    return this.get(flight.id);
  }

  async update(id: string, dto: UpdateFlightDto) {
    const f = await this.get(id);
    if (f.departAt <= new Date() || f.status === 'DEPARTED') throw conflict('FLIGHT_ALREADY_DEPARTED', 'Chuyến bay đã cất cánh');
    if (f.status === 'CANCELLED') throw conflict('FLIGHT_CANCELLED', 'Chuyến bay đã hủy');
    const changingTime = dto.departAt || dto.arriveAt;
    if (changingTime && f.inventory.some((i) => i.held + i.sold > 0)) {
      throw conflict('FLIGHT_HAS_BOOKINGS', 'Chuyến đã có khách đặt: đổi giờ bằng trạng thái DELAYED để hệ thống báo cho khách');
    }
    const departAt = dto.departAt ? new Date(dto.departAt) : f.departAt;
    const arriveAt = dto.arriveAt ? new Date(dto.arriveAt) : f.arriveAt;
    if (arriveAt <= departAt) throw badRequest('VALIDATION_ERROR', 'Giờ đến phải sau giờ đi');
    if (changingTime) await this.ensureNoScheduleConflict(f.aircraftId, departAt, arriveAt, id);
    await this.prisma.flight.update({ where: { id }, data: { flightNo: dto.flightNo, departAt, arriveAt } });
    return this.get(id);
  }

  /** F14 · UC12: DELAYED (kèm giờ mới) hoặc CANCELLED → phát `flight.status_changed` qua outbox. */
  async changeStatus(id: string, dto: FlightStatusDto) {
    const f = await this.get(id);
    if (f.status === 'CANCELLED') throw conflict('FLIGHT_CANCELLED', 'Chuyến bay đã hủy');
    if (f.status === 'DEPARTED' || f.departAt <= new Date()) throw conflict('FLIGHT_ALREADY_DEPARTED', 'Chuyến bay đã cất cánh');
    let departAt = f.departAt;
    let arriveAt = f.arriveAt;
    if (dto.status === 'DELAYED') {
      if (!dto.newDepartAt) throw badRequest('VALIDATION_ERROR', 'DELAYED cần newDepartAt');
      departAt = new Date(dto.newDepartAt);
      if (departAt <= f.departAt) throw badRequest('VALIDATION_ERROR', 'Giờ mới phải sau giờ cũ');
      arriveAt = dto.newArriveAt ? new Date(dto.newArriveAt) : new Date(f.arriveAt.getTime() + (departAt.getTime() - f.departAt.getTime()));
      if (arriveAt <= departAt) throw badRequest('VALIDATION_ERROR', 'Giờ đến phải sau giờ đi');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.flight.update({ where: { id }, data: { status: dto.status, departAt, arriveAt } });
      await enqueueEvent(tx, Events.FlightStatusChanged, {
        flightId: id,
        flightNo: f.flightNo,
        oldStatus: f.status,
        newStatus: dto.status,
        oldDepartAt: f.departAt.toISOString(),
        newDepartAt: departAt.toISOString(),
        newArriveAt: arriveAt.toISOString(),
      });
    });
    return this.get(id);
  }

  async setFares(id: string, dto: SetFaresDto) {
    const f = await this.get(id);
    await this.validateFares(dto.fares, new Set(f.inventory.map((i) => i.cabin)));
    await this.prisma.$transaction(
      dto.fares.map((fa) =>
        this.prisma.flightFare.upsert({
          where: { flightId_fareFamilyCode: { flightId: id, fareFamilyCode: fa.fareFamilyCode } },
          create: { flightId: id, fareFamilyCode: fa.fareFamilyCode, price: fa.price, active: fa.active ?? true },
          update: { price: fa.price, active: fa.active ?? true },
        }),
      ),
    );
    return this.get(id);
  }

  private async validateFares(fares: { fareFamilyCode: string; price: number }[], cabins: Set<string>) {
    for (const fa of fares) {
      if (!(fa.price > 0)) throw badRequest('INVALID_PRICE', 'Giá phải lớn hơn 0');
      const ff = await this.prisma.fareFamily.findUnique({ where: { code: fa.fareFamilyCode } });
      if (!ff) throw badRequest('FARE_FAMILY_NOT_FOUND', `Gói ${fa.fareFamilyCode} không tồn tại`);
      if (!cabins.has(ff.cabin)) throw badRequest('FARE_CABIN_MISMATCH', `Máy bay không có khoang ${ff.cabin} cho gói ${ff.code}`);
    }
  }

  private async ensureNoScheduleConflict(aircraftId: string, departAt: Date, arriveAt: Date, excludeId?: string) {
    const clash = await this.prisma.flight.findFirst({
      where: {
        aircraftId,
        status: { not: 'CANCELLED' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        departAt: { lt: new Date(arriveAt.getTime() + TURNAROUND_MS) },
        arriveAt: { gt: new Date(departAt.getTime() - TURNAROUND_MS) },
      },
    });
    if (clash) throw conflict('AIRCRAFT_SCHEDULE_CONFLICT', `Máy bay đã có chuyến ${clash.flightNo} trùng lịch`);
  }

  /** Đánh dấu chuyến đã cất cánh. */
  async markDeparted() {
    const r = await this.prisma.flight.updateMany({
      where: { status: { in: ['SCHEDULED', 'DELAYED'] }, departAt: { lt: new Date() } },
      data: { status: 'DEPARTED' },
    });
    if (r.count) this.logger.log(`${r.count} flight(s) marked DEPARTED`);
  }
}
