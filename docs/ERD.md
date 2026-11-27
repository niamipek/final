# ERD – Cơ sở dữ liệu

> File này được sinh tự động bởi `node scripts/gen-erd.js` từ các file `apps/*/prisma/schema.prisma`. Sửa schema xong thì chạy lại lệnh, đừng sửa tay.

## Nguyên tắc chung

- **Mỗi service một database PostgreSQL riêng** (database-per-service). Không service nào đọc/ghi database của service khác.
- Vì vậy **không có khóa ngoại (FK) giữa các database**. Một service chỉ lưu `id` của bản ghi bên kia, khi cần thông tin thì gọi API nội bộ hoặc dùng bản chụp (snapshot) đã lưu lúc tạo. Xem bảng *Tham chiếu giữa các service* ở cuối.
- Khóa chính là `uuid`, trừ bảng danh mục dùng mã tự nhiên (`airports.code`, `fare_families.code`, `ancillary_catalog.code`, `vouchers.code`).
- Tiền lưu bằng số nguyên VND (`int`), không dùng số thực.
- Ký hiệu: **PK** khóa chính, **FK** khóa ngoại (trong cùng database), **UK** có ràng buộc unique (đơn hoặc ghép), `"null"` cột cho phép rỗng. Kiểu enum ghi bằng tên enum, giá trị xem dưới mỗi sơ đồ.

## auth-service (database `auth`)

Tài khoản, phiên đăng nhập, hành khách lưu sẵn, OTP quên mật khẩu.

```mermaid
erDiagram
  users {
    uuid id PK
    text email UK
    text password_hash
    text full_name
    text phone "null"
    Role role
    UserStatus status
    timestamp created_at
    timestamp updated_at
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    timestamp expires_at
    timestamp revoked_at "null"
    timestamp created_at
  }
  saved_passengers {
    uuid id PK
    uuid user_id FK
    text type
    text full_name
    date dob
    text gender
    text id_number "null"
    timestamp created_at
  }
  password_resets {
    uuid id PK
    uuid user_id FK
    text otp_hash
    timestamp expires_at
    timestamp used_at "null"
    int attempts
    timestamp created_at
  }
  users ||--o{ refresh_tokens : "user_id"
  users ||--o{ saved_passengers : "user_id"
  users ||--o{ password_resets : "user_id"
```

| Bảng | Ghi chú | Unique ghép |
|---|---|---|
| `users` |  |  |
| `refresh_tokens` | Chỉ lưu hash SHA-256 của refresh token. Rotation: token cũ bị thu hồi khi đổi lấy cặp mới. |  |
| `saved_passengers` |  |  |
| `password_resets` |  |  |

**Enum:**

- `Role`: CUSTOMER, ADMIN
- `UserStatus`: ACTIVE, LOCKED

## flight-service (database `flight`)

Sân bay, hãng, máy bay, chuyến bay, gói giá, tồn chỗ, sơ đồ ghế, dịch vụ bổ trợ.

```mermaid
erDiagram
  airports {
    varchar(3) code PK
    text name
    text city
    timestamp created_at
  }
  airlines {
    uuid id PK
    varchar(2) code UK
    varchar(3) ticket_prefix
    text name
    timestamp created_at
  }
  aircrafts {
    uuid id PK
    text registration UK
    text model
    uuid airline_id FK
    jsonb seat_layout
    timestamp created_at
  }
  flights {
    uuid id PK
    text flight_no
    uuid airline_id FK
    uuid aircraft_id FK
    varchar(3) origin_code
    varchar(3) destination_code
    timestamp depart_at
    timestamp arrive_at
    FlightStatus status
    timestamp created_at
    timestamp updated_at
  }
  cabin_inventory {
    uuid id PK
    uuid flight_id FK
    Cabin cabin UK
    int total
    int held
    int sold
  }
  inventory_holds {
    uuid id PK
    text hold_ref UK
    uuid flight_id UK
    Cabin cabin
    int quantity
    HoldStatus status
    timestamp hold_until
    timestamp created_at
    timestamp updated_at
  }
  fare_families {
    text code PK
    Cabin cabin
    text name
    int carry_on_kg
    int checked_kg
    bool changeable
    int change_fee
    bool refundable
    int refund_fee_pct
    FreeSeatSelection free_seat_selection
    int standard_seat_fee
    int sort_order
  }
  flight_fares {
    uuid id PK
    uuid flight_id FK
    text fare_family_code FK
    int price
    bool active
  }
  flight_seats {
    uuid id PK
    uuid flight_id FK
    text seat_no UK
    int row
    Cabin cabin
    SeatType seat_type
    int extra_fee
    SeatStatus status
    text hold_ref "null"
    timestamp hold_expires_at "null"
  }
  ancillary_catalog {
    text code PK
    AncillaryType type
    text name
    text description "null"
    int weight_kg "null"
    int price
    bool active
  }
  airlines ||--o{ aircrafts : "airline_id"
  airlines ||--o{ flights : "airline_id"
  aircrafts ||--o{ flights : "aircraft_id"
  flights ||--o{ cabin_inventory : "flight_id"
  flights ||--o{ flight_fares : "flight_id"
  fare_families ||--o{ flight_fares : "fare_family_code"
  flights ||--o{ flight_seats : "flight_id"
```

| Bảng | Ghi chú | Unique ghép |
|---|---|---|
| `airports` |  |  |
| `airlines` |  |  |
| `aircrafts` |  |  |
| `flights` |  |  |
| `cabin_inventory` | Tồn chỗ theo khoang: chỗ trống = total - held - sold | (flight_id, cabin) |
| `inventory_holds` | Chỗ đang giữ / đã bán của một booking (holdRef = bookingId) trên một chuyến | (hold_ref, flight_id) |
| `fare_families` |  |  |
| `flight_fares` |  | (flight_id, fare_family_code) |
| `flight_seats` |  | (flight_id, seat_no) |
| `ancillary_catalog` |  |  |

**Enum:**

- `Cabin`: ECONOMY, BUSINESS
- `FlightStatus`: SCHEDULED, DELAYED, CANCELLED, DEPARTED
- `SeatType`: STANDARD, FRONT, EXIT
- `SeatStatus`: AVAILABLE, HELD, SOLD
- `HoldStatus`: HELD, SOLD, RELEASED
- `FreeSeatSelection`: NONE, STANDARD, ALL
- `AncillaryType`: BAGGAGE, MEAL

**Cột cần chú ý:**

- `airlines.ticket_prefix`: 3 số đầu của số vé (vd Vietnam Airlines 738)
- `aircrafts.seat_layout`: { cabins: [{cabin, fromRow, toRow, letters}], front: {rows, fee}, exit: {rows, fee} }
- `fare_families.refund_fee_pct`: Phần trăm phí hoàn (0–100)
- `fare_families.standard_seat_fee`: Phí chọn ghế thường khi gói không miễn phí ghế thường (vd ECO_SAVER 50.000đ)
- `flight_fares.price`: Giá vé gốc người lớn (VND), chưa gồm thuế/phí

## booking-service (database `booking`)

Booking, hành khách, vé theo chặng, ghế, dịch vụ đã mua, đổi chuyến, voucher.

```mermaid
erDiagram
  bookings {
    uuid id PK
    text pnr UK
    uuid user_id
    BookingStatus status
    text contact_email
    text contact_phone
    text contact_name
    int fare_amount
    int seat_amount
    int ancillary_amount
    int discount_amount
    int total_amount
    int paid_amount
    text voucher_code "null"
    timestamp expires_at
    uuid payment_id "null"
    timestamp confirmed_at "null"
    timestamp cancelled_at "null"
    text cancel_reason "null"
    int refund_amount "null"
    timestamp refunded_at "null"
    timestamp created_at
    timestamp updated_at
  }
  booking_segments {
    uuid id PK
    uuid booking_id FK
    Direction direction UK
    uuid flight_id
    text flight_no
    text airline_code
    text airline_name
    text ticket_prefix
    text origin
    text destination
    timestamp depart_at
    timestamp arrive_at
    text flight_status
    text cabin
    text fare_family_code
    jsonb fare_rule
    int base_price
    jsonb pax_fares
    bool checkin_reminder_sent
    timestamp created_at
  }
  passengers {
    uuid id PK
    uuid booking_id FK
    int idx UK
    PaxType type
    text full_name
    text last_name
    date dob
    Gender gender
    text id_number "null"
    uuid accompanying_adult_id "null"
  }
  passenger_segments {
    uuid id PK
    uuid passenger_id FK
    uuid segment_id FK
    int fare
    int tax
    text seat_no "null"
    text seat_type "null"
    int seat_fee
    text ticket_no UK "null"
    timestamp checked_in_at "null"
    text boarding_pass_no UK "null"
  }
  booking_ancillaries {
    uuid id PK
    uuid passenger_segment_id FK
    text type
    text code
    text name
    int weight_kg "null"
    int price
    timestamp created_at
  }
  booking_changes {
    uuid id PK
    uuid booking_id FK
    uuid segment_id
    uuid old_flight_id
    uuid new_flight_id
    jsonb new_snapshot
    int fare_diff
    int change_fee
    int amount
    ChangeStatus status
    timestamp expires_at
    uuid payment_id "null"
    timestamp completed_at "null"
    timestamp created_at
  }
  vouchers {
    text code PK
    text description "null"
    VoucherType type
    int value
    int max_discount "null"
    int min_amount
    timestamp valid_from
    timestamp valid_to
    int usage_limit
    int used_count
    bool active
    timestamp created_at
  }
  bookings ||--o{ booking_segments : "booking_id"
  bookings ||--o{ passengers : "booking_id"
  passengers ||--o{ passenger_segments : "passenger_id"
  booking_segments ||--o{ passenger_segments : "segment_id"
  passenger_segments ||--o{ booking_ancillaries : "passenger_segment_id"
  bookings ||--o{ booking_changes : "booking_id"
```

| Bảng | Ghi chú | Unique ghép |
|---|---|---|
| `bookings` |  |  |
| `booking_segments` | Snapshot chuyến bay + fare rule + bảng giá theo loại khách tại thời điểm đặt (FI1). | (booking_id, direction) |
| `passengers` |  | (booking_id, idx) |
| `passenger_segments` |  | (passenger_id, segment_id) |
| `booking_ancillaries` |  |  |
| `booking_changes` | UC33: yêu cầu đổi chuyến cho một chặng; chỗ chuyến mới được giữ bằng `newHoldRef` (= id) đến khi thanh toán. |  |
| `vouchers` |  |  |

**Enum:**

- `BookingStatus`: PENDING_PAYMENT, CONFIRMED, CHECKED_IN, COMPLETED, CANCELLED, EXPIRED, REFUNDED
- `PaxType`: ADT, CHD, INF
- `Gender`: MALE, FEMALE
- `Direction`: OUT, IN
- `ChangeStatus`: PENDING_PAYMENT, COMPLETED, EXPIRED, CANCELLED
- `VoucherType`: PERCENT, AMOUNT

**Cột cần chú ý:**

- `bookings.fare_amount`: Σ (giá vé + thuế/phí) của mọi hành khách × chặng, lấy từ snapshot
- `bookings.total_amount`: Số tiền khách phải trả cho booking (không gồm tiền đổi chuyến)
- `bookings.paid_amount`: Tổng tiền đã thu (booking + các lần đổi chuyến)
- `booking_segments.fare_rule`: fare rule: changeable, changeFee, refundable, refundFeePct, freeSeatSelection, standardSeatFee, hành lý...
- `booking_segments.pax_fares`: { ADT: {fare, tax, total}, CHD: ..., INF: ... }
- `passengers.last_name`: Họ không dấu, viết hoa (tra cứu PNR + họ)
- `passengers.accompanying_adult_id`: INF: hành khách ADT đi kèm
- `booking_changes.new_snapshot`: Snapshot FI1 của chuyến mới
- `vouchers.value`: PERCENT: phần trăm (1–100); AMOUNT: số tiền VND

## payment-service (database `payment`)

Giao dịch VNPay và hoàn tiền.

```mermaid
erDiagram
  payments {
    uuid id PK
    uuid booking_id
    uuid change_id "null"
    uuid user_id
    text pnr
    PaymentPurpose purpose
    int amount
    PaymentStatus status
    text txn_ref UK
    text vnp_create_date
    text pay_url
    timestamp expires_at
    text vnp_transaction_no "null"
    text vnp_response_code "null"
    text bank_code "null"
    text card_type "null"
    text vnp_pay_date "null"
    timestamp paid_at "null"
    int refunded_amount
    timestamp rejected_at "null"
    text reject_reason "null"
    timestamp created_at
    timestamp updated_at
  }
  refunds {
    uuid id PK
    uuid payment_id FK "null"
    uuid booking_id
    text group_ref UK
    int amount
    text reason
    RefundStatus status
    RefundMode mode "null"
    text vnp_response_code "null"
    text message "null"
    int attempts
    timestamp processed_at "null"
    timestamp created_at
    timestamp updated_at
  }
  payments |o--o{ refunds : "payment_id"
```

| Bảng | Ghi chú | Unique ghép |
|---|---|---|
| `payments` |  |  |
| `refunds` |  | (group_ref, payment_id) |

**Enum:**

- `PaymentPurpose`: BOOKING, CHANGE
- `PaymentStatus`: PENDING, SUCCESS, FAILED, CANCELLED, EXPIRED, REFUNDED
- `RefundStatus`: PENDING, PROCESSING, PROCESSED, FAILED
- `RefundMode`: API, RECORD

**Cột cần chú ý:**

- `payments.txn_ref`: Mã giao dịch gửi VNPay (vnp_TxnRef), duy nhất
- `payments.vnp_create_date`: vnp_CreateDate (yyyyMMddHHmmss, GMT+7): refund API cần lại giá trị này
- `payments.rejected_at`: booking từ chối khoản này (booking.payment_rejected): không tính là tiền đã trả cho booking
- `refunds.payment_id`: null khi không tìm thấy giao dịch nào để hoàn (refund FAILED, admin xử lý tay)
- `refunds.group_ref`: eventId của booking.cancelled / booking.payment_rejected: gom các refund của cùng một yêu cầu
- `refunds.reason`: CUSTOMER / FLIGHT_CANCELLED / SELL_FAILED / LATE / AMOUNT_MISMATCH

## notification-service (database `notification`)

Nhật ký email đã gửi.

```mermaid
erDiagram
  notification_logs {
    uuid id PK
    text dedupe_key UK
    uuid event_id
    text event_type
    uuid booking_id "null"
    text pnr "null"
    text recipient
    text subject
    jsonb payload
    NotificationStatus status
    text transport "null"
    text message_id "null"
    text error "null"
    int attempts
    timestamp sent_at "null"
    timestamp created_at
    timestamp updated_at
  }
```

| Bảng | Ghi chú | Unique ghép |
|---|---|---|
| `notification_logs` |  |  |

**Enum:**

- `NotificationStatus`: PENDING, SENT, FAILED

**Cột cần chú ý:**

- `notification_logs.dedupe_key`: Chống gửi trùng: `<event>:<bookingId>` với email chỉ gửi một lần mỗi booking, `<event>:<eventId>` với loại còn lại
- `notification_logs.payload`: Dữ liệu event để dựng lại email khi gửi lại (OTP đã bị xóa khỏi đây)
- `notification_logs.transport`: smtp: gửi qua Gmail; file: chưa cấu hình SMTP, lưu file .eml để xem (dev)

## Bảng hạ tầng dùng chung

Có mặt trong database của các service ghi chú bên dưới, cấu trúc giống hệt nhau. Không vẽ vào sơ đồ từng service cho gọn.

| Bảng | Có ở | Dùng để |
|---|---|---|
| `outbox` | auth, flight, booking, payment | **Outbox pattern**: sự kiện cần gửi được ghi vào đây trong cùng transaction với dữ liệu nghiệp vụ; OutboxRelay đọc các dòng `published_at` rỗng, đẩy lên RabbitMQ rồi ghi `published_at`. |
| `processed_events` | flight, booking, payment | **Consumer idempotent**: lưu `event_id` đã xử lý; gặp lại sự kiện cũ thì bỏ qua. Notification dùng `notification_logs.dedupe_key` thay cho bảng này. |

```mermaid
erDiagram
  outbox {
    uuid id PK
    text event_type
    jsonb payload
    timestamp created_at
    timestamp published_at "null"
    int attempts
  }
  processed_events {
    uuid event_id PK
    timestamp processed_at
  }
```

## Tham chiếu giữa các service

Các cột dưới đây trỏ sang bảng ở service khác (hoặc cố ý không đặt FK). Database **không** kiểm tra ràng buộc này; tính đúng đắn do luồng nghiệp vụ (saga) bảo đảm.

| Từ (database) | Cột | Trỏ tới (database) | Cột đích | Ý nghĩa |
|---|---|---|---|---|
| booking | `bookings.user_id` | auth | `users.id` | Chủ booking (lấy từ JWT) |
| booking | `booking_segments.flight_id` | flight | `flights.id` | Chuyến bay của chặng; thông tin chuyến được chụp lại (snapshot) lúc đặt |
| booking | `booking_changes.old_flight_id / new_flight_id` | flight | `flights.id` | Chuyến cũ và chuyến mới khi đổi chuyến |
| booking | `booking_changes.id` | flight | `inventory_holds.hold_ref, flight_seats.hold_ref` | Mã giữ chỗ chuyến mới khi đổi chuyến |
| booking | `bookings.id` | flight | `inventory_holds.hold_ref, flight_seats.hold_ref` | Mã giữ chỗ và giữ ghế của booking |
| booking | `bookings.payment_id, booking_changes.payment_id` | payment | `payments.id` | Giao dịch đã thanh toán thành công |
| booking | `bookings.voucher_code` | booking | `vouchers.code` | Cùng database nhưng cố ý không đặt FK: voucher có thể bị xóa/hết hạn mà booking vẫn giữ mã |
| payment | `payments.booking_id, refunds.booking_id` | booking | `bookings.id` | Booking được thanh toán / hoàn tiền |
| payment | `payments.change_id` | booking | `booking_changes.id` | Lần đổi chuyến được thanh toán (purpose = CHANGE) |
| payment | `payments.user_id` | auth | `users.id` | Người trả tiền |
| notification | `notification_logs.booking_id` | booking | `bookings.id` | Booking liên quan đến email |
| notification | `notification_logs.event_id` | (mọi service) | `outbox.id` | Sự kiện RabbitMQ đã sinh ra email |

```mermaid
flowchart LR
  auth[(auth)]
  flight[(flight)]
  booking[(booking)]
  payment[(payment)]
  notification[(notification)]
  booking -- "user_id" --> auth
  booking -- "flight_id, hold_ref" --> flight
  booking -- "payment_id" --> payment
  payment -- "booking_id, change_id" --> booking
  payment -- "user_id" --> auth
  notification -- "booking_id" --> booking
```
