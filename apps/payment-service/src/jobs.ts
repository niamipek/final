import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { scheduleEvery } from '@fb/common';
import { PaymentsService } from './payments/payments.service';
import { RefundsService } from './payments/refunds.service';

/** Tác vụ định kỳ. An toàn khi chạy nhiều instance: mọi cập nhật đều có điều kiện theo trạng thái cũ. */
@Injectable()
export class PaymentJobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private stops: (() => void)[] = [];
  constructor(private readonly payments: PaymentsService, private readonly refunds: RefundsService) {}

  onApplicationBootstrap() {
    this.stops.push(scheduleEvery('expire-payments', 60_000, () => this.payments.expireStale()));
    this.stops.push(scheduleEvery('process-stale-refunds', 60_000, () => this.refunds.processStale()));
  }

  onApplicationShutdown() {
    this.stops.forEach((s) => s());
  }
}
