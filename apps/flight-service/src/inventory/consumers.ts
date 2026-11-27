import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  BookingCancelledData,
  BookingChangedData,
  BookingConfirmedData,
  BookingExpiredData,
  claimEvent,
  EventEnvelope,
  Events,
  RabbitService,
} from '@fb/common';
import { PrismaService } from '../prisma.service';
import { InventoryService } from './inventory.service';

/** flight-service nghe event của booking để chốt hoặc nhả chỗ (không cần trả lời, flight lỗi thì xử lý sau). */
@Injectable()
export class FlightConsumers implements OnModuleInit {
  private readonly logger = new Logger('FlightConsumers');

  constructor(
    private readonly rabbit: RabbitService,
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
  ) {}

  async onModuleInit() {
    await this.rabbit.subscribe(Events.BookingConfirmed, (e) => this.once(e, () => this.onConfirmed(e.data)));
    await this.rabbit.subscribe(Events.BookingExpired, (e) => this.once(e, () => this.onReleased(e.data)));
    await this.rabbit.subscribe(Events.BookingCancelled, (e) => this.once(e, () => this.onReleased(e.data)));
    await this.rabbit.subscribe(Events.BookingChanged, (e) => this.once(e, () => this.onChanged(e.data)));
  }

  /** Chống xử lý trùng: ghi eventId trước khi xử lý; xử lý lỗi thì xóa để retry được. */
  private async once(e: EventEnvelope, fn: () => Promise<void>) {
    const fresh = await claimEvent(this.prisma, e.eventId);
    if (!fresh) return this.logger.log(`skip duplicate ${e.type} ${e.eventId}`);
    try {
      await fn();
    } catch (err) {
      await this.prisma.processedEvent.delete({ where: { eventId: e.eventId } }).catch(() => undefined);
      throw err;
    }
  }

  private async onConfirmed(d: BookingConfirmedData) {
    await this.inventory.sell(d.bookingId, d.holdRef, d.seats ?? []);
    this.logger.log(`booking ${d.pnr}: seats SOLD`);
  }

  private async onReleased(d: BookingExpiredData | BookingCancelledData) {
    const n = await this.inventory.release(d.holdRef);
    this.logger.log(`hold ${d.holdRef}: released ${n} segment(s)`);
  }

  /** UC33: nhả chỗ chuyến cũ, chốt chỗ chuyến mới (đã giữ bằng newHoldRef). */
  private async onChanged(d: BookingChangedData) {
    await this.inventory.release(d.holdRef, d.oldFlightId);
    await this.inventory.sell(d.bookingId, d.newHoldRef, []);
    // Gộp hold mới về holdRef của booking để các lần hủy/hoàn sau nhả đúng mọi chặng.
    await this.prisma.$transaction([
      this.prisma.inventoryHold.updateMany({ where: { holdRef: d.newHoldRef }, data: { holdRef: d.holdRef } }),
      this.prisma.flightSeat.updateMany({ where: { holdRef: d.newHoldRef }, data: { holdRef: d.holdRef } }),
    ]);
    this.logger.log(`booking ${d.pnr}: changed from ${d.oldFlightId} to ${d.segment.flightId}`);
  }
}
