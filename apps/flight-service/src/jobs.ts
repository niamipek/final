import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { scheduleEvery } from '@fb/common';
import { FlightsService } from './flights/flights.service';
import { InventoryService } from './inventory/inventory.service';

/** Tác vụ định kỳ của flight-service. */
@Injectable()
export class FlightJobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private stops: (() => void)[] = [];
  constructor(private readonly flights: FlightsService, private readonly inventory: InventoryService) {}

  onApplicationBootstrap() {
    this.stops.push(scheduleEvery('release-expired-holds', 60_000, () => this.inventory.releaseExpiredHolds()));
    this.stops.push(scheduleEvery('mark-departed', 5 * 60_000, () => this.flights.markDeparted()));
  }

  onApplicationShutdown() {
    this.stops.forEach((s) => s());
  }
}
