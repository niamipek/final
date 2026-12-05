// Kiểu dữ liệu lấy theo response thật của backend (xem docs/API_ENDPOINTS.md).

export type PaxType = 'ADT' | 'CHD' | 'INF';
export type Gender = 'MALE' | 'FEMALE';
export type Cabin = 'ECONOMY' | 'BUSINESS';
export type BookingStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CHECKED_IN' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED' | 'REFUNDED';
export type FlightStatus = 'SCHEDULED' | 'DELAYED' | 'CANCELLED' | 'DEPARTED';
export type PaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'REFUNDED';
export type RefundStatus = 'PENDING' | 'PROCESSING' | 'PROCESSED' | 'FAILED';

export interface Paged<T> {
  data: T[];
  meta: { page: number; limit: number; total: number };
}

export interface Airport {
  code: string;
  name: string;
  city: string;
}

// ------------------------------------------------------------------ flight search / detail

export interface SearchFlight {
  id: string;
  flightNo: string;
  airline: { code: string; name: string };
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  durationMinutes: number;
  cabin: Cabin;
  seatsLeft: number;
  lowestPrice: number;
  lowestFareFamily: string;
  estimatedTotal: number;
  fares: { fareFamilyCode: string; name: string; price: number }[];
}

export interface SearchResult {
  tripType: 'ONE_WAY' | 'ROUND_TRIP';
  cabin: Cabin;
  passengers: { adults: number; children: number; infants: number };
  outbound: SearchFlight[];
  inbound?: SearchFlight[];
}

export interface FareRule {
  code: string;
  name: string;
  cabin: Cabin;
  carryOnKg: number;
  checkedKg: number;
  changeable: boolean;
  changeFee: number;
  refundable: boolean;
  refundFeePct: number;
  freeSeatSelection: 'NONE' | 'STANDARD' | 'ALL';
  standardSeatFee: number;
  sortOrder?: number;
}

export interface PaxFare {
  fare: number;
  tax: number;
  total: number;
  factor: number;
}

export interface FareFamilyOffer extends FareRule {
  price: number;
  paxFares: Record<PaxType, PaxFare>;
  estimate?: {
    lines: { type: PaxType; count: number; fare: number; tax: number; subtotal: number }[];
    fareTotal: number;
    taxTotal: number;
    total: number;
  };
}

export interface FlightDetail {
  id: string;
  flightNo: string;
  airline: { code: string; name: string };
  aircraft: { model: string; registration: string };
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  durationMinutes: number;
  status: FlightStatus;
  bookable: boolean;
  cabins: { cabin: Cabin; seatsLeft: number; fareFamilies: FareFamilyOffer[] }[];
}

export interface Seat {
  seatNo: string;
  row: number;
  cabin: Cabin;
  seatType: 'STANDARD' | 'FRONT' | 'EXIT';
  extraFee: number;
  status: 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED' | string;
}

export interface SeatMap {
  flightId: string;
  flightNo: string;
  seats: Seat[];
}

export interface Ancillary {
  code: string;
  type: 'BAGGAGE' | 'MEAL';
  name: string;
  description: string | null;
  weightKg: number | null;
  price: number;
  active: boolean;
}

// ------------------------------------------------------------------ booking

export interface BookingSegment {
  id: string;
  direction: 'OUT' | 'IN';
  flightId: string;
  flightNo: string;
  airline: { code: string; name: string };
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  flightStatus: FlightStatus;
  cabin: Cabin;
  fareFamily: { code: string; name: string };
  /** Giá gốc/khách người lớn của gói lúc đặt */
  basePrice: number;
  fareRule: FareRule;
  checkin: { opensAt: string; closesAt: string; open: boolean };
}

export interface PassengerSegment {
  id: string;
  segmentId: string;
  fare: number;
  tax: number;
  seatNo: string | null;
  seatType: string | null;
  seatFee: number;
  ticketNo: string | null;
  checkedInAt: string | null;
  boardingPassNo: string | null;
  ancillaries: { code: string; type: 'BAGGAGE' | 'MEAL'; name: string; weightKg: number | null; price: number }[];
}

export interface BookingPassenger {
  id: string;
  type: PaxType;
  fullName: string;
  dob: string;
  gender: Gender;
  idNumber: string | null;
  accompanyingAdultId: string | null;
  segments: PassengerSegment[];
}

export interface Booking {
  id: string;
  pnr: string;
  status: BookingStatus;
  contact: { email: string; phone: string; name: string };
  expiresAt: string | null;
  amounts: { fare: number; seats: number; ancillaries: number; discount: number; total: number; paid: number; refund: number | null };
  voucherCode: string | null;
  segments: BookingSegment[];
  passengers: BookingPassenger[];
  pendingChange: { id: string; newFlightId: string; amount: number; expiresAt: string } | null;
  actions: { pay: boolean; selectSeats: boolean; cancel: boolean; change: boolean; checkin: boolean; ticket: boolean };
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  userId?: string;
  changes?: any[];
}

export interface Ticket {
  passengerName: string;
  type: PaxType;
  ticketNo: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  cabin: Cabin;
  fareFamily: string;
  seatNo: string | null;
  baggage: { carryOnKg: number; checkedKg: number };
  qr: string;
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
  qr?: string;
}

export interface RefundQuote {
  bookingId: string;
  status: BookingStatus;
  paidAmount: number;
  rule: string;
  fareRefund: number;
  taxRefund: number;
  discountDeducted: number;
  refundAmount: number;
  nonRefundable: { seats: number; ancillaries: number };
  segments: { departAt: string; refundable: boolean; refundFeePct: number; fareRefund: number; taxRefund: number }[];
}

export interface ChangeQuote {
  segmentId: string;
  oldFlight: { id: string; flightNo: string; departAt: string; basePrice: number };
  newFlight: { id: string; flightNo: string; departAt: string; basePrice: number };
  fareDiff: number;
  changeFee: number;
  amount: number;
  note: string;
}

// ------------------------------------------------------------------ payment

export interface Payment {
  id: string;
  bookingId: string;
  changeId: string | null;
  pnr: string;
  purpose: 'BOOKING' | 'CHANGE';
  amount: number;
  status: PaymentStatus;
  txnRef: string;
  vnpTransactionNo: string | null;
  responseCode: string | null;
  responseMessage: string | null;
  bankCode: string | null;
  cardType: string | null;
  paidAt: string | null;
  refundedAmount: number;
  rejectReason: string | null;
  expiresAt: string;
  createdAt: string;
  refunds?: { id: string; amount: number; status: RefundStatus; reason: string; processedAt: string | null; createdAt: string }[];
  userId?: string;
}

export interface Refund {
  id: string;
  paymentId: string;
  bookingId: string;
  amount: number;
  reason: string;
  status: RefundStatus;
  mode: 'API' | 'RECORD';
  vnpResponseCode: string | null;
  message: string | null;
  attempts: number;
  processedAt: string | null;
  createdAt: string;
  /** null khi khoản hoàn không gắn được với giao dịch nào (ví dụ ghi nhận phần chưa có tiền) */
  payment: { pnr: string; txnRef: string; amount: number; vnpTransactionNo: string | null } | null;
}

// ------------------------------------------------------------------ user

export interface SavedPassenger {
  id: string;
  type: PaxType;
  fullName: string;
  dob: string;
  gender: Gender;
  idNumber: string | null;
}
