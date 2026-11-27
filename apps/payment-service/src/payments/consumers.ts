import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { BookingCancelledData, BookingPaymentRejectedData, claimEvent, EventEnvelope, Events, RabbitService } from '@fb/common';
import { PrismaService } from '../prisma.service';
import { RefundsService } from './refunds.service';

/**
 * payment-service nghe yêu cầu hoàn tiền từ booking:
 * - booking.cancelled (refundAmount > 0): khách hủy hoặc hãng hủy chuyến;
 * - booking.payment_rejected: tiền về khi booking đã hết hạn/bị hủy, hoặc sai số tiền → hoàn đúng giao dịch đó.
 * Tạo refund cùng transaction với claimEvent; gọi VNPay sau khi commit (không giữ transaction trong lúc gọi HTTP).
 */
@Injectable()
export class PaymentConsumers implements OnModuleInit {
  private readonly logger = new Logger('PaymentConsumers');

  constructor(private readonly rabbit: RabbitService, private readonly prisma: PrismaService, private readonly refunds: RefundsService) {}

  async onModuleInit() {
    await this.rabbit.subscribe(Events.BookingCancelled, (e: EventEnvelope<BookingCancelledData>) =>
      e.data.refundAmount > 0
        ? this.once(e, { bookingId: e.data.bookingId, amount: e.data.refundAmount, reason: e.data.reason })
        : Promise.resolve(),
    );
    await this.rabbit.subscribe(Events.BookingPaymentRejected, (e: EventEnvelope<BookingPaymentRejectedData>) =>
      this.once(e, { bookingId: e.data.bookingId, amount: e.data.amount, reason: e.data.reason, paymentId: e.data.paymentId }),
    );
  }

  private async once(e: EventEnvelope, r: { bookingId: string; amount: number; reason: string; paymentId?: string }) {
    const ids = await this.prisma.$transaction(async (tx) => {
      if (!(await claimEvent(tx, e.eventId))) {
        this.logger.log(`skip duplicate ${e.type} ${e.eventId}`);
        return [];
      }
      return this.refunds.request(tx, { ...r, groupRef: e.eventId });
    });
    this.refunds.processMany(ids);
  }
}
