import { Injectable } from '@nestjs/common';
import { env, InternalHttpClient } from '@fb/common';
import { FareRule, PaxFares, SeatType } from './rules';

export interface FlightSnapshot {
  flight: {
    id: string;
    flightNo: string;
    airlineCode: string;
    airlineName: string;
    ticketPrefix: string;
    origin: string;
    destination: string;
    departAt: string;
    arriveAt: string;
    status: string;
  };
  cabin: 'ECONOMY' | 'BUSINESS';
  fareRule: FareRule;
  basePrice: number;
  paxFares: PaxFares;
  snapshotAt: string;
}

export interface HeldSeat {
  seatNo: string;
  cabin: string;
  seatType: SeatType;
  extraFee: number;
}

export interface AncillaryItem {
  code: string;
  type: 'BAGGAGE' | 'MEAL';
  name: string;
  weightKg: number | null;
  price: number;
}

/** REST nội bộ sang flight-service (FI1–FI6), qua X-Internal-Key; timeout 3s, retry với lời gọi idempotent. */
@Injectable()
export class FlightClient {
  private readonly http = new InternalHttpClient('flight-service', env('FLIGHT_SERVICE_URL', 'http://flight-service:3002'));

  /** FI1 */
  snapshot(flightId: string, fareCode: string) {
    return this.http.get<FlightSnapshot>(`/internal/flights/${encodeURIComponent(flightId)}/fares/${encodeURIComponent(fareCode)}`);
  }

  /** FI2: idempotent theo holdRef nên được retry. */
  hold(holdRef: string, holdUntil: Date, items: { flightId: string; cabin: string; quantity: number }[]) {
    return this.http.post('/internal/inventory/hold', { holdRef, holdUntil: holdUntil.toISOString(), items }, { idempotent: true });
  }

  /** FI3 */
  release(holdRef: string, flightId?: string) {
    return this.http.post<{ released: number }>('/internal/inventory/release', { holdRef, flightId }, { idempotent: true });
  }

  /** FI4: thay toàn bộ ghế của holdRef trên chuyến (idempotent). */
  holdSeats(holdRef: string, flightId: string, seatNos: string[]) {
    return this.http.post<{ flightId: string; seats: HeldSeat[] }>('/internal/seats/hold', { holdRef, flightId, seatNos }, { idempotent: true });
  }

  /** FI5: không idempotent (mỗi lần gọi gán thêm ghế) nên không retry. */
  autoAssign(holdRef: string, flightId: string, cabin: string, count: number) {
    return this.http.post<{ flightId: string; seatNos: string[] }>('/internal/seats/auto-assign', { holdRef, flightId, cabin, count, allowExit: false });
  }

  /** FI6 */
  ancillaries(codes: string[]) {
    return this.http.post<{ items: AncillaryItem[] }>('/internal/ancillaries/quote', { codes }, { idempotent: true });
  }
}
