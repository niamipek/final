import { Injectable, OnModuleInit } from '@nestjs/common';
import { RabbitService } from '@fb/common';
import { TEMPLATES } from '../templates';
import { NotificationsService } from './notifications.service';

/**
 * notification chỉ nghe event có sẵn người nhận (contact/email): các event booking.* và auth.password_reset_requested.
 * Không nghe flight.status_changed hay payment.refunded vì không biết gửi cho ai (API_ENDPOINTS §8).
 */
@Injectable()
export class NotificationConsumers implements OnModuleInit {
  constructor(private readonly rabbit: RabbitService, private readonly notifications: NotificationsService) {}

  async onModuleInit() {
    for (const type of Object.keys(TEMPLATES)) {
      await this.rabbit.subscribe(type, (e) => this.notifications.handle(e));
    }
  }
}
