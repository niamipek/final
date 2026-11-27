import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { scheduleEvery } from '@fb/common';
import { LifecycleService } from './bookings/lifecycle.service';

/**
 * Tác vụ định kỳ (ARCHITECTURE.md §2.3). An toàn khi chạy nhiều instance:
 * mỗi bước là UPDATE có điều kiện theo trạng thái cũ, instance nào cập nhật được thì instance đó phát event.
 */
@Injectable()
export class BookingJobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private stops: (() => void)[] = [];
  constructor(private readonly lifecycle: LifecycleService) {}

  onApplicationBootstrap() {
    this.stops.push(scheduleEvery('expire-bookings', 60_000, () => this.lifecycle.expireDue()));
    this.stops.push(scheduleEvery('complete-bookings', 15 * 60_000, () => this.lifecycle.completeDue()));
    this.stops.push(scheduleEvery('checkin-reminders', 15 * 60_000, () => this.lifecycle.remindCheckin()));
  }

  onApplicationShutdown() {
    this.stops.forEach((s) => s());
  }
}
