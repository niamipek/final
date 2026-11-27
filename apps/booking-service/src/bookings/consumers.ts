import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { claimEvent, EventEnvelope, Events, PaymentSucceededData, RabbitService } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { LifecycleService } from './lifecycle.service';
import { ChangeService } from './change.service';
import { Tx } from './view';

/**
 * booking-service nghe event của payment và flight. Mỗi event xử lý trong MỘT transaction gồm:
 * ghi eventId vào processed_events (chống trùng) + thay đổi dữ liệu + event mới vào outbox.
 * Lỗi → rollback toàn bộ, RabbitMQ retry (1s/2s/4s) rồi đưa vào DLQ.
 */
@Injectable()
export class BookingConsumers implements OnModuleInit {
  private readonly logger = new Logger('BookingConsumers');

  constructor(private readonly rabbit: RabbitService, private readonly prisma: PrismaService, private readonly lifecycle: LifecycleService, private readonly changes: ChangeService) {}

  async onModuleInit() {
    const on = (type: string, fn: (tx: Tx, data: any) => Promise<unknown>) => this.rabbit.subscribe(type, (e) => this.once(e, fn));
    await on(Events.PaymentSucceeded, (tx, d: PaymentSucceededData) => (d.purpose === 'CHANGE' ? this.changes.onPaid(tx, d) : this.lifecycle.onPaymentSucceeded(tx, d)));
    await on(Events.PaymentFailed, (tx, d) => this.lifecycle.onPaymentFailed(tx, d));
    await on(Events.PaymentRefunded, (tx, d) => this.lifecycle.onPaymentRefunded(tx, d));
    await on(Events.FlightStatusChanged, (tx, d) => this.lifecycle.onFlightStatusChanged(tx, d));
    await on(Events.FlightSellFailed, (tx, d) => this.lifecycle.onSellFailed(tx, d));
  }

  private async once(e: EventEnvelope, fn: (tx: Tx, data: any) => Promise<unknown>) {
    await this.prisma.$transaction(
      async (tx) => {
        if (!(await claimEvent(tx, e.eventId))) {
          this.logger.log(`skip duplicate ${e.type} ${e.eventId}`);
          return;
        }
        await fn(tx, e.data);
      },
      { timeout: 30_000 },
    );
  }
}
