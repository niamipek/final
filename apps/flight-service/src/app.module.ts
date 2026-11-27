import { Logger, Module } from '@nestjs/common';
import Redis from 'ioredis';
import { CoreModule, env, OutboxRelay, RabbitService } from '@fb/common';
import { PrismaService } from './prisma.service';
import { FlightsService, REDIS } from './flights/flights.service';
import { AdminFlightsController, PublicFlightsController } from './flights/flights.controller';
import { AdminCatalogController } from './catalog/catalog.controller';
import { InventoryService } from './inventory/inventory.service';
import { InternalController } from './inventory/internal.controller';
import { FlightConsumers } from './inventory/consumers';
import { DemoSeeder } from './seed';
import { FlightJobs } from './jobs';

@Module({
  imports: [CoreModule.forRoot('flight-service')],
  controllers: [PublicFlightsController, AdminFlightsController, AdminCatalogController, InternalController],
  providers: [
    PrismaService,
    FlightsService,
    InventoryService,
    FlightJobs,
    FlightConsumers,
    DemoSeeder,
    {
      provide: REDIS,
      useFactory: () => {
        const redis = new Redis(env('REDIS_URL'), { maxRetriesPerRequest: 1, enableOfflineQueue: false });
        redis.on('error', (e) => new Logger('Redis').warn(e.message));
        return redis;
      },
    },
    { provide: RabbitService, useFactory: () => new RabbitService('flight', env('RABBITMQ_URL')) },
    { provide: OutboxRelay, useFactory: (p: PrismaService, r: RabbitService) => new OutboxRelay(p, r), inject: [PrismaService, RabbitService] },
  ],
})
export class AppModule {}
