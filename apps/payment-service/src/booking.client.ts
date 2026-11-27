import { Injectable } from '@nestjs/common';
import { env, InternalHttpClient } from '@fb/common';

export interface InternalBooking {
  id: string;
  pnr: string;
  userId: string;
  status: string;
  totalAmount: number;
  expiresAt: string;
  contactEmail: string;
  payable: boolean;
}

export interface InternalChange {
  id: string;
  bookingId: string;
  pnr: string;
  userId: string;
  status: string;
  amount: number;
  expiresAt: string;
  payable: boolean;
}

/** REST nội bộ sang booking-service (BI1, BI2). Chỉ GET nên được retry. */
@Injectable()
export class BookingClient {
  private readonly http = new InternalHttpClient('booking-service', env('BOOKING_SERVICE_URL', 'http://booking-service:3003'));

  /** BI1 */
  booking(id: string) {
    return this.http.get<InternalBooking>(`/internal/bookings/${encodeURIComponent(id)}`);
  }

  /** BI2 */
  change(bookingId: string, changeId: string) {
    return this.http.get<InternalChange>(`/internal/bookings/${encodeURIComponent(bookingId)}/changes/${encodeURIComponent(changeId)}`);
  }
}
