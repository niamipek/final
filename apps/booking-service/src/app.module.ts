import { Module } from '@nestjs/common';
import { CoreModule, env, OutboxRelay, RabbitService } from '@fb/common';
import { PrismaService } from './prisma.service';
import { FlightClient } from './flight.client';
import { BookingsService } from './bookings/bookings.service';
import { LifecycleService } from './bookings/lifecycle.service';
import { CheckinService } from './bookings/checkin.service';
import { ChangeService } from './bookings/change.service';
import { BookingsController } from './bookings/bookings.controller';
import { AdminBookingsController } from './bookings/admin.controller';
import { InternalBookingsController } from './bookings/internal.controller';
import { BookingConsumers } from './bookings/consumers';
import { BookingJobs } from './jobs';
import { VoucherSeeder } from './seed';

@Module({
  imports: [CoreModule.forRoot('booking-service')],
  controllers: [BookingsController, AdminBookingsController, InternalBookingsController],
  providers: [
    PrismaService,
    FlightClient,
    BookingsService,
    LifecycleService,
    CheckinService,
    ChangeService,
    BookingConsumers,
    BookingJobs,
    VoucherSeeder,
    { provide: RabbitService, useFactory: () => new RabbitService('booking', env('RABBITMQ_URL')) },
    { provide: OutboxRelay, useFactory: (p: PrismaService, r: RabbitService) => new OutboxRelay(p, r), inject: [PrismaService, RabbitService] },
  ],
})
export class AppModule {}
