import { Module } from '@nestjs/common';
import { CoreModule, env, OutboxRelay, RabbitService } from '@fb/common';
import { PrismaService } from './prisma.service';
import { BookingClient } from './booking.client';
import { PaymentsService } from './payments/payments.service';
import { RefundsService } from './payments/refunds.service';
import { ReportsService } from './payments/reports.service';
import { AdminPaymentsController, PaymentsController } from './payments/payments.controller';
import { PaymentConsumers } from './payments/consumers';
import { PaymentJobs } from './jobs';

@Module({
  imports: [CoreModule.forRoot('payment-service')],
  controllers: [PaymentsController, AdminPaymentsController],
  providers: [
    PrismaService,
    BookingClient,
    PaymentsService,
    RefundsService,
    ReportsService,
    PaymentConsumers,
    PaymentJobs,
    { provide: RabbitService, useFactory: () => new RabbitService('payment', env('RABBITMQ_URL')) },
    { provide: OutboxRelay, useFactory: (p: PrismaService, r: RabbitService) => new OutboxRelay(p, r), inject: [PrismaService, RabbitService] },
  ],
})
export class AppModule {}
