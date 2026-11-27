import { Injectable, Module, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { CoreModule, env, RabbitService, scheduleEvery } from '@fb/common';
import { PrismaService } from './prisma.service';
import { Mailer } from './notifications/mailer';
import { NotificationsService } from './notifications/notifications.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationConsumers } from './notifications/consumers';

/** Job gửi lại email lỗi mỗi phút. An toàn khi chạy nhiều instance ở mức đồ án (hiếm khi trùng, có log attempts). */
@Injectable()
class NotificationJobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private stop?: () => void;
  constructor(private readonly notifications: NotificationsService) {}
  onApplicationBootstrap() {
    this.stop = scheduleEvery('retry-failed-emails', 60_000, () => this.notifications.retryFailed());
  }
  onApplicationShutdown() {
    this.stop?.();
  }
}

@Module({
  imports: [CoreModule.forRoot('notification-service')],
  controllers: [NotificationsController],
  providers: [
    PrismaService,
    Mailer,
    NotificationsService,
    NotificationConsumers,
    NotificationJobs,
    { provide: RabbitService, useFactory: () => new RabbitService('notification', env('RABBITMQ_URL')) },
  ],
})
export class AppModule {}
