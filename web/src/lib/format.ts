// Định dạng hiển thị: tiền VND, giờ Việt Nam, nhãn trạng thái.
import type { BookingStatus, FlightStatus, PaxType, PaymentStatus, RefundStatus } from '../api/types';

const TZ = 'Asia/Ho_Chi_Minh';

export const money = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('vi-VN')} ₫`);

export const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—';

export const date = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ }) : '—';

export const dateShort = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ }) : '—';

export const dateTime = (iso: string | null | undefined) =>
  iso ? `${time(iso)} ${dateShort(iso)}` : '—';

export const duration = (minutes: number) => `${Math.floor(minutes / 60)}g ${String(minutes % 60).padStart(2, '0')}p`;

/** YYYY-MM-DD theo giờ Việt Nam (cho input type=date và tham số API). */
export const ymd = (d: Date = new Date()) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export const addDays = (days: number, from: Date = new Date()) => new Date(from.getTime() + days * 86400_000);

/** ISO (UTC) → giá trị cho input type=datetime-local theo giờ Việt Nam. */
export const toLocalInput = (iso: string | null | undefined) =>
  iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : '';

/** Giá trị input datetime-local (giờ Việt Nam) → ISO UTC. */
export const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : '');

export const paxLabel: Record<PaxType, string> = { ADT: 'Người lớn', CHD: 'Trẻ em', INF: 'Em bé' };

type Tone = 'green' | 'blue' | 'amber' | 'red' | 'slate' | 'purple';

export const bookingStatus: Record<BookingStatus, [string, Tone]> = {
  PENDING_PAYMENT: ['Chờ thanh toán', 'amber'],
  CONFIRMED: ['Đã xác nhận', 'green'],
  CHECKED_IN: ['Đã check-in', 'blue'],
  COMPLETED: ['Đã bay', 'slate'],
  CANCELLED: ['Đã hủy', 'red'],
  EXPIRED: ['Hết hạn', 'slate'],
  REFUNDED: ['Đã hoàn tiền', 'purple'],
};

export const flightStatus: Record<FlightStatus, [string, Tone]> = {
  SCHEDULED: ['Đúng lịch', 'green'],
  DELAYED: ['Delay', 'amber'],
  CANCELLED: ['Đã hủy', 'red'],
  DEPARTED: ['Đã bay', 'slate'],
};

export const paymentStatus: Record<PaymentStatus, [string, Tone]> = {
  PENDING: ['Chờ thanh toán', 'amber'],
  SUCCESS: ['Thành công', 'green'],
  FAILED: ['Thất bại', 'red'],
  CANCELLED: ['Đã hủy', 'slate'],
  EXPIRED: ['Hết hạn', 'slate'],
  REFUNDED: ['Đã hoàn', 'purple'],
};

export const refundStatus: Record<RefundStatus, [string, Tone]> = {
  PENDING: ['Chờ xử lý', 'amber'],
  PROCESSING: ['Đang xử lý', 'blue'],
  PROCESSED: ['Đã hoàn', 'green'],
  FAILED: ['Lỗi', 'red'],
};

export const seatSelectionLabel = { NONE: 'Chọn ghế có phí', STANDARD: 'Miễn phí ghế thường', ALL: 'Miễn phí mọi ghế' } as const;

/** Tách họ (từ đầu tiên) trong tên tiếng Việt, dùng gợi ý cho tra cứu PNR. */
export const lastNameOf = (fullName: string) => fullName.trim().split(/\s+/)[0] || '';
