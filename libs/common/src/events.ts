import { randomUUID } from 'crypto';
import { correlationId } from './context';

/** Khung chung của mọi event (API_ENDPOINTS.md §8). */
export interface EventEnvelope<T = any> {
  eventId: string;
  type: string;
  occurredAt: string;
  correlationId: string;
  data: T;
}

export const EXCHANGE = 'flight-booking.events';
export const DEAD_LETTER_EXCHANGE = 'flight-booking.dlx';

export const Events = {
  BookingCreated: 'booking.created',
  BookingConfirmed: 'booking.confirmed',
  BookingExpired: 'booking.expired',
  BookingCancelled: 'booking.cancelled',
  BookingPaymentRejected: 'booking.payment_rejected',
  BookingRefunded: 'booking.refunded',
  BookingScheduleChanged: 'booking.schedule_changed',
  BookingCheckedIn: 'booking.checked_in',
  BookingCheckinOpened: 'booking.checkin_opened',
  BookingChanged: 'booking.changed',
  PaymentSucceeded: 'payment.succeeded',
  PaymentFailed: 'payment.failed',
  PaymentRefunded: 'payment.refunded',
  FlightStatusChanged: 'flight.status_changed',
  FlightSellFailed: 'flight.sell_failed',
  AuthPasswordResetRequested: 'auth.password_reset_requested',
} as const;

export function makeEvent<T>(type: string, data: T): EventEnvelope<T> {
  return {
    eventId: randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    correlationId: correlationId() ?? randomUUID(),
    data,
  };
}

// ---------------------------------------------------------------- payload types

export interface Contact {
  email: string;
  phone?: string;
  name?: string;
}

export interface SegmentSummary {
  segmentId: string;
  flightId: string;
  direction: 'OUT' | 'IN';
  flightNo: string;
  airlineName: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  cabin: string;
  fareFamilyCode: string;
  fareFamilyName: string;
  carryOnKg: number;
  checkedKg: number;
}

export interface PassengerSummary {
  passengerId: string;
  type: 'ADT' | 'CHD' | 'INF';
  fullName: string;
  segments: {
    segmentId: string;
    flightId: string;
    seatNo?: string | null;
    ticketNo?: string | null;
    extraBaggageKg?: number;
    meals?: string[];
  }[];
}

export interface BookingCreatedData {
  bookingId: string;
  pnr: string;
  expiresAt: string;
  totalAmount: number;
  segments: SegmentSummary[];
  contact: Contact;
}

export interface BookingConfirmedData {
  bookingId: string;
  pnr: string;
  holdRef: string;
  totalAmount: number;
  segments: SegmentSummary[];
  passengers: PassengerSummary[];
  seats: { flightId: string; seatNo: string }[];
  contact: Contact;
}

export interface BookingExpiredData {
  bookingId: string;
  holdRef: string;
}

export type CancelReason = 'CUSTOMER' | 'FLIGHT_CANCELLED' | 'SELL_FAILED' | 'ADMIN';

export interface BookingCancelledData {
  bookingId: string;
  pnr: string;
  holdRef: string;
  reason: CancelReason;
  refundAmount: number;
  wasConfirmed: boolean;
  flightNos: string[];
  contact: Contact;
}

export interface BookingPaymentRejectedData {
  bookingId: string;
  paymentId: string;
  amount: number;
  reason: 'LATE' | 'AMOUNT_MISMATCH';
}

export interface BookingRefundedData {
  bookingId: string;
  pnr: string;
  amount: number;
  contact: Contact;
}

export interface BookingScheduleChangedData {
  bookingId: string;
  pnr: string;
  flightId: string;
  flightNo: string;
  oldDepartAt: string;
  newDepartAt: string;
  contact: Contact;
}

export interface BoardingPass {
  passengerName: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  boardingAt: string;
  seatNo: string | null;
  boardingPassNo: string;
  gate: string;
}

export interface BookingCheckedInData {
  bookingId: string;
  pnr: string;
  boardingPasses: BoardingPass[];
  contact: Contact;
}

export interface BookingCheckinOpenedData {
  bookingId: string;
  pnr: string;
  segment: SegmentSummary;
  contact: Contact;
}

export interface BookingChangedData {
  bookingId: string;
  pnr: string;
  holdRef: string;
  oldFlightId: string;
  newHoldRef: string;
  segment: SegmentSummary;
  contact: Contact;
}

export interface PaymentSucceededData {
  bookingId: string;
  paymentId: string;
  purpose: 'BOOKING' | 'CHANGE';
  changeId?: string | null;
  amount: number;
  paidAt: string;
}

export interface PaymentFailedData {
  bookingId: string;
  paymentId: string;
  reason: string;
}

export interface PaymentRefundedData {
  bookingId: string;
  paymentId: string;
  refundId: string;
  amount: number;
  reason: string;
}

export interface FlightStatusChangedData {
  flightId: string;
  flightNo: string;
  oldStatus: string;
  newStatus: string;
  oldDepartAt: string;
  newDepartAt: string;
  newArriveAt: string;
}

export interface FlightSellFailedData {
  bookingId: string;
  holdRef: string;
  flightId: string;
}

export interface PasswordResetRequestedData {
  email: string;
  fullName: string;
  otp: string;
  expiresAt: string;
}
