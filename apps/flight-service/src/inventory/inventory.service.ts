import { Injectable, Logger } from '@nestjs/common';
import { badRequest, conflict, enqueueEvent, Events, notFound } from '@fb/common';
import { Counter } from 'prom-client';
import { PrismaService } from '../prisma.service';
import { Prisma } from '../generated/prisma';

type Tx = Prisma.TransactionClient;
type Cabin = 'ECONOMY' | 'BUSINESS';

export interface HoldItem {
  flightId: string;
  cabin: Cabin;
  quantity: number;
}

const holdConflicts = new Counter({ name: 'seat_hold_conflicts_total', help: 'Số lần giữ chỗ/ghế thất bại do hết chỗ hoặc ghế đã có người giữ', labelNames: ['kind'] });
const holdsCounter = new Counter({ name: 'inventory_holds_total', help: 'Thao tác tồn chỗ', labelNames: ['action'] });

/**
 * Tồn chỗ và ghế. Mọi thao tác chạy trong transaction có khóa dòng PostgreSQL (`SELECT ... FOR UPDATE`),
 * không dùng Redis lock (ARCHITECTURE.md §1.1).
 */
@Injectable()
export class InventoryService {
  private readonly logger = new Logger('Inventory');

  constructor(private readonly prisma: PrismaService) {}

  /** FI2 · UC15: giữ chỗ all-or-nothing cho mọi chặng. Idempotent theo holdRef. */
  async hold(holdRef: string, holdUntil: Date, items: HoldItem[]) {
    if (!items.length) throw badRequest('VALIDATION_ERROR', 'items không được rỗng');
    // Mỗi booking chỉ giữ một hạng ghế trên một chuyến (khớp unique hold_ref + flight_id).
    if (new Set(items.map((i) => i.flightId)).size !== items.length) {
      throw badRequest('VALIDATION_ERROR', 'Mỗi chuyến bay chỉ được xuất hiện một lần trong items');
    }
    const view = (rows: { flightId: string; cabin: string; quantity: number }[]) =>
      rows.map(({ flightId, cabin, quantity }) => ({ flightId, cabin, quantity }));
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.inventoryHold.findMany({ where: { holdRef } });
      if (existing.length) {
        if (existing.every((h) => h.status === 'HELD')) return { holdRef, holdUntil: existing[0].holdUntil, items: view(existing) };
        throw conflict('HOLD_ALREADY_CLOSED', 'holdRef này đã được chốt hoặc nhả');
      }
      const locked = await this.lockInventory(tx, items);
      const shortages = items
        .map((it) => {
          const inv = locked.get(`${it.flightId}:${it.cabin}`);
          const available = inv ? inv.total - inv.held - inv.sold : 0;
          return { flightId: it.flightId, cabin: it.cabin, requested: it.quantity, available };
        })
        .filter((s) => s.available < s.requested);
      if (shortages.length) {
        holdConflicts.inc({ kind: 'inventory' });
        throw conflict('INSUFFICIENT_SEATS', 'Không đủ chỗ trống', shortages);
      }
      for (const it of items) {
        await tx.cabinInventory.update({
          where: { flightId_cabin: { flightId: it.flightId, cabin: it.cabin } },
          data: { held: { increment: it.quantity } },
        });
      }
      await tx.inventoryHold.createMany({
        data: items.map((it) => ({ holdRef, flightId: it.flightId, cabin: it.cabin, quantity: it.quantity, holdUntil })),
      });
      holdsCounter.inc({ action: 'hold' });
      return { holdRef, holdUntil, items: view(items) };
    });
  }

  /** Nhả chỗ (HELD hoặc SOLD) và ghế của holdRef; có thể giới hạn theo chuyến. Idempotent. */
  async release(holdRef: string, flightId?: string, tx?: Tx): Promise<number> {
    const run = async (t: Tx) => {
      const holds = await t.inventoryHold.findMany({
        where: { holdRef, ...(flightId ? { flightId } : {}), status: { in: ['HELD', 'SOLD'] } },
      });
      if (holds.length) {
        await this.lockInventory(t, holds.map((h) => ({ flightId: h.flightId, cabin: h.cabin, quantity: h.quantity })));
      }
      for (const h of holds) {
        await t.cabinInventory.update({
          where: { flightId_cabin: { flightId: h.flightId, cabin: h.cabin } },
          data: h.status === 'HELD' ? { held: { decrement: h.quantity } } : { sold: { decrement: h.quantity } },
        });
        await t.inventoryHold.update({ where: { id: h.id }, data: { status: 'RELEASED' } });
      }
      await t.flightSeat.updateMany({
        where: { holdRef, ...(flightId ? { flightId } : {}) },
        data: { status: 'AVAILABLE', holdRef: null, holdExpiresAt: null },
      });
      if (holds.length) holdsCounter.inc({ action: 'release' }, holds.length);
      return holds.length;
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /**
   * Chốt bán khi booking được xác nhận: chỗ HELD → SOLD, ghế HELD → SOLD.
   * Nếu lưới an toàn đã nhả hold (hiếm), thử giữ lại; hết chỗ thì phát `flight.sell_failed`.
   */
  async sell(bookingId: string, holdRef: string, seats: { flightId: string; seatNo: string }[]) {
    await this.prisma.$transaction(async (tx) => {
      const holds = await tx.inventoryHold.findMany({ where: { holdRef } });
      if (holds.length) await this.lockInventory(tx, holds.map((h) => ({ flightId: h.flightId, cabin: h.cabin, quantity: h.quantity })));
      for (const h of holds) {
        if (h.status === 'SOLD') continue;
        const inv = await tx.cabinInventory.findUniqueOrThrow({ where: { flightId_cabin: { flightId: h.flightId, cabin: h.cabin } } });
        if (h.status === 'HELD') {
          await tx.cabinInventory.update({ where: { id: inv.id }, data: { held: { decrement: h.quantity }, sold: { increment: h.quantity } } });
        } else if (inv.total - inv.held - inv.sold >= h.quantity) {
          await tx.cabinInventory.update({ where: { id: inv.id }, data: { sold: { increment: h.quantity } } });
          this.logger.warn(`hold ${holdRef} on ${h.flightId} was released by safety net, re-sold successfully`);
        } else {
          this.logger.error(`hold ${holdRef} on ${h.flightId} was released and the cabin is full -> flight.sell_failed`);
          await enqueueEvent(tx, Events.FlightSellFailed, { bookingId, holdRef, flightId: h.flightId });
          continue;
        }
        await tx.inventoryHold.update({ where: { id: h.id }, data: { status: 'SOLD' } });
      }
      await tx.flightSeat.updateMany({ where: { holdRef, status: 'HELD' }, data: { status: 'SOLD', holdExpiresAt: null } });
      // Ghế trong payload nhưng đã bị nhả (lưới an toàn): lấy lại nếu còn trống.
      for (const s of seats) {
        await tx.flightSeat.updateMany({
          where: { flightId: s.flightId, seatNo: s.seatNo, status: 'AVAILABLE' },
          data: { status: 'SOLD', holdRef, holdExpiresAt: null },
        });
      }
      holdsCounter.inc({ action: 'sell' });
    });
  }

  /** FI4 · UC10: giữ ghế cụ thể (all-or-nothing); ghế cũ của cùng booking không còn được chọn sẽ được nhả. */
  async holdSeats(holdRef: string, flightId: string, seatNos: string[]) {
    return this.prisma.$transaction(async (tx) => {
      const hold = await tx.inventoryHold.findUnique({ where: { holdRef_flightId: { holdRef, flightId } } });
      if (!hold || hold.status !== 'HELD') throw conflict('HOLD_NOT_FOUND', 'Booking chưa giữ chỗ trên chuyến này');
      const unique = [...new Set(seatNos.map((s) => s.toUpperCase()))];
      if (unique.length > hold.quantity) throw badRequest('TOO_MANY_SEATS', `Chỉ được chọn tối đa ${hold.quantity} ghế`);

      const rows = unique.length
        ? await tx.$queryRaw<{ id: string; seat_no: string; cabin: Cabin; seat_type: string; extra_fee: number; status: string; hold_ref: string | null; hold_expires_at: Date | null }[]>`
            SELECT id, seat_no, cabin, seat_type, extra_fee, status, hold_ref, hold_expires_at FROM flight_seats
            WHERE flight_id = ${flightId} AND seat_no = ANY(${unique}::text[]) ORDER BY seat_no FOR UPDATE`
        : [];
      const missing = unique.filter((s) => !rows.find((r) => r.seat_no === s));
      if (missing.length) throw badRequest('SEAT_NOT_FOUND', 'Ghế không tồn tại', { seats: missing });
      const wrongCabin = rows.filter((r) => r.cabin !== hold.cabin).map((r) => r.seat_no);
      if (wrongCabin.length) throw badRequest('SEAT_CABIN_MISMATCH', `Chỉ được chọn ghế khoang ${hold.cabin}`, { seats: wrongCabin });
      const now = new Date();
      const taken = rows
        .filter((r) => r.hold_ref !== holdRef && (r.status === 'SOLD' || (r.status === 'HELD' && r.hold_expires_at && r.hold_expires_at > now)))
        .map((r) => r.seat_no);
      if (taken.length) {
        holdConflicts.inc({ kind: 'seat' });
        throw conflict('SEAT_UNAVAILABLE', `Ghế ${taken.join(', ')} đã có người giữ`, { seats: taken });
      }

      await tx.flightSeat.updateMany({
        where: { flightId, holdRef, seatNo: { notIn: unique } },
        data: { status: 'AVAILABLE', holdRef: null, holdExpiresAt: null },
      });
      if (unique.length) {
        await tx.flightSeat.updateMany({
          where: { flightId, seatNo: { in: unique } },
          data: { status: 'HELD', holdRef, holdExpiresAt: hold.holdUntil },
        });
      }
      return {
        flightId,
        seats: rows.map((r) => ({ seatNo: r.seat_no, cabin: r.cabin, seatType: r.seat_type, extraFee: r.extra_fee })),
      };
    });
  }

  /**
   * FI5 · UC21: tự gán ghế khi check-in. Ưu tiên ghế STANDARD, các khách cùng booking ngồi cạnh nhau;
   * hết ghế thường thì dùng FRONT, cuối cùng mới tới EXIT (khi được phép).
   */
  async autoAssign(holdRef: string, flightId: string, cabin: Cabin, count: number, allowExit: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const rows = await tx.$queryRaw<{ id: string; seat_no: string; row: number; seat_type: string }[]>`
        SELECT id, seat_no, row, seat_type FROM flight_seats
        WHERE flight_id = ${flightId} AND cabin = ${cabin}::"Cabin"
          AND (status = 'AVAILABLE' OR (status = 'HELD' AND hold_expires_at < ${now}))
        ORDER BY row, seat_no FOR UPDATE SKIP LOCKED`;
      const pick = (types: string[]) => rows.filter((r) => types.includes(r.seat_type));
      const tiers = [pick(['STANDARD']), pick(['STANDARD', 'FRONT']), allowExit ? rows : pick(['STANDARD', 'FRONT'])];
      let chosen: typeof rows = [];
      for (const pool of tiers) {
        if (pool.length < count) continue;
        const byRow = new Map<number, typeof rows>();
        pool.forEach((r) => byRow.set(r.row, [...(byRow.get(r.row) ?? []), r]));
        const together = [...byRow.values()].find((list) => list.length >= count);
        chosen = together ? together.slice(0, count) : pool.slice(0, count);
        break;
      }
      if (chosen.length < count) throw conflict('NO_SEAT_AVAILABLE', 'Không còn ghế trống để tự gán');
      await tx.flightSeat.updateMany({
        where: { id: { in: chosen.map((c) => c.id) } },
        data: { status: 'SOLD', holdRef, holdExpiresAt: null },
      });
      return { flightId, seatNos: chosen.map((c) => c.seat_no) };
    });
  }

  /** Lưới an toàn (UC19): nhả các hold quá `hold_until` (= expires_at + 5 phút) phòng khi mất `booking.expired`. */
  async releaseExpiredHolds() {
    const expired = await this.prisma.inventoryHold.findMany({
      where: { status: 'HELD', holdUntil: { lt: new Date() } },
      select: { holdRef: true },
      distinct: ['holdRef'],
      take: 200,
    });
    for (const h of expired) {
      const n = await this.release(h.holdRef);
      if (n) this.logger.warn(`safety net released ${n} expired hold(s) of ${h.holdRef}`);
    }
  }

  /** Khóa các dòng cabin_inventory liên quan theo thứ tự cố định để tránh deadlock. */
  private async lockInventory(tx: Tx, items: HoldItem[]) {
    const flightIds = [...new Set(items.map((i) => i.flightId))];
    const rows = await tx.$queryRaw<{ id: string; flight_id: string; cabin: Cabin; total: number; held: number; sold: number }[]>`
      SELECT id, flight_id, cabin, total, held, sold FROM cabin_inventory
      WHERE flight_id = ANY(${flightIds}::text[]) ORDER BY id FOR UPDATE`;
    const map = new Map(rows.map((r) => [`${r.flight_id}:${r.cabin}`, r]));
    for (const it of items) {
      if (!map.has(`${it.flightId}:${it.cabin}`)) throw notFound('FLIGHT_NOT_FOUND', `Chuyến ${it.flightId} không có khoang ${it.cabin}`);
    }
    return map;
  }
}
