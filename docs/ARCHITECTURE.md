# Kiến trúc hệ thống – Đặt vé máy bay

Tài liệu này trả lời 4 câu hỏi về kiến trúc: hệ thống gồm những service nào, vì sao chia như vậy, mỗi service chịu trách nhiệm gì, và các service nói chuyện với nhau ra sao.
- Use case xem [USE_CASES.md](USE_CASES.md).
- Endpoint và payload event xem [API_ENDPOINTS.md](API_ENDPOINTS.md).
- Quy tắc nghiệp vụ (giá, hoàn vé, ghế) xem [PLAN.md §3.3](PLAN.md#33-quy-tắc-nghiệp-vụ).

## 1. Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TB
    FE["React FE<br/>Guest · Customer · Admin"]
    VNP["VNPay sandbox"]
    GM["Gmail SMTP"]
    NG["ngrok<br/>HTTPS public"]

    FE -->|HTTPS| NG
    FE -.->|redirect thanh toán| VNP
    VNP -->|"IPN (ký HMAC-SHA512)"| NG
    NG --> GW

    subgraph DC["Docker Compose network"]
        subgraph SVC["Microservices: mỗi service mở GET /metrics"]
            GW["API Gateway :3000<br/>verify JWT · RBAC · rate limit · correlation-id"]
            AUTH["auth-service :3001"]
            FLT["flight-service :3002"]
            BKG["booking-service :3003"]
            PAY["payment-service :3004"]
            NOTI["notification-service :3005"]
        end

        subgraph DATA["Lưu trữ: database per service"]
            ADB[("auth_db")]
            FDB[("flight_db")]
            BDB[("booking_db")]
            PDB[("payment_db")]
            NDB[("notification_db")]
            RDS[("Redis")]
        end

        subgraph INFRA["Hạ tầng"]
            MQ{{"RabbitMQ<br/>exchange flight-booking.events<br/>(topic) + DLQ"}}
            PROM["Prometheus"]
            GRAF["Grafana :3100"]
        end

        GW --> AUTH & FLT & BKG & PAY & NOTI
        BKG ==>|"REST /internal"| FLT
        PAY ==>|"REST /internal"| BKG

        AUTH --- ADB
        FLT --- FDB
        FLT --- RDS
        BKG --- BDB
        PAY --- PDB
        NOTI --- NDB

        FLT <-.->|event| MQ
        BKG <-.->|event| MQ
        PAY <-.->|event| MQ
        MQ -.->|event| NOTI

        PROM -.->|"scrape /metrics (15s)"| SVC
        PROM -.->|"scrape"| MQ
        GRAF -->|"query (PromQL)"| PROM
    end

    NOTI -->|SMTP| GM
    PAY -->|"refund API"| VNP

    classDef svc fill:#dae8fc,stroke:#6c8ebf,color:#000
    classDef data fill:#d5e8d4,stroke:#82b366,color:#000
    classDef infra fill:#ffe6cc,stroke:#d79b00,color:#000
    classDef ext fill:#f5f5f5,stroke:#666,color:#000
    class GW,AUTH,FLT,BKG,PAY,NOTI svc
    class ADB,FDB,BDB,PDB,NDB,RDS data
    class MQ,PROM,GRAF infra
    class FE,VNP,GM,NG ext
```

**Cách đọc sơ đồ:**

| Ký hiệu | Ý nghĩa |
|---|---|
| Mũi tên liền mảnh `-->` | Request từ bên ngoài, Gateway chuyển tiếp |
| Mũi tên liền đậm `==>` | REST đồng bộ giữa các service, gọi `/internal/*` kèm header `X-Internal-Key` |
| Mũi tên chấm `-.->` | Event bất đồng bộ qua RabbitMQ |
| Hình trụ | Database riêng của từng service (**database per service**) |
| Màu | Xanh dương: service · Xanh lá: lưu trữ · Cam: hạ tầng (message, monitoring) · Xám: bên ngoài |

Quy ước bảo mật ở biên:
- Chỉ Gateway được public qua ngrok. Các service khác chỉ nằm trong mạng Docker, không map port ra ngoài khi demo.
- Gateway tự verify JWT bằng secret dùng chung, **không gọi auth-service mỗi request**. Sau đó Gateway gắn `X-User-Id`, `X-User-Role` cho service phía sau. Access token sống ngắn (15 phút) nên chấp nhận được việc token đã logout vẫn dùng được đến khi hết hạn.
- `/api/payments/vnpay/ipn` được Gateway cho qua không cần JWT. Tính xác thực dựa trên chữ ký `vnp_SecureHash`, do payment-service kiểm tra.

## 2. Phân chia service và lý do

### 2.1 Trách nhiệm và dữ liệu sở hữu

| Service | Trách nhiệm | Dữ liệu sở hữu (chỉ service này được ghi) | Không làm |
|---|---|---|---|
| **api-gateway** | Điểm vào duy nhất; verify JWT; kiểm tra role cho `/api/admin/**`; rate limit; sinh `X-Correlation-Id`; định tuyến | Không có database | Không chứa nghiệp vụ, không tính tiền |
| **auth-service** | Đăng ký, đăng nhập, refresh/logout, hồ sơ, hành khách lưu sẵn, quản lý user | `users`, `refresh_tokens`, `saved_passengers` | Không được service khác gọi trong luồng đặt vé |
| **flight-service** | Danh mục sân bay, hãng, máy bay; chuyến bay và trạng thái; gói giá + fare rule; danh mục dịch vụ bổ trợ; **tồn chỗ theo khoang và sơ đồ ghế** (giữ, nhả, chốt); tìm kiếm | `airports`, `airlines`, `aircrafts`, `flights`, `fare_families`, `flight_fares`, `cabin_inventory`, `flight_seats`, `ancillary_catalog` | Không biết booking có những hành khách nào |
| **booking-service** | Vòng đời booking (tạo, giữ chỗ, xác nhận, hết hạn, hủy, đổi); hành khách; tính tiền; PNR, số vé, e-ticket; check-in, boarding pass; tra cứu PNR; điều phối saga | `bookings`, `booking_segments`, `passengers`, `passenger_segments`, `booking_ancillaries`, `vouchers` | Không giữ số ghế trống; không gọi VNPay |
| **payment-service** | Tạo URL VNPay, nhận IPN, verify chữ ký; giao dịch; hoàn tiền (VNPay refund API); thu tiền đổi chuyến | `payments`, `refunds` | Không tự quyết số tiền hoàn: dùng số booking-service đã tính |
| **notification-service** | Nghe event, gửi email qua Gmail SMTP, lưu nhật ký gửi | `notification_logs` | Không có API cho người dùng cuối |

**Quy tắc sở hữu dữ liệu:**
1. Mỗi service có database PostgreSQL riêng. Không service nào đọc hay ghi **thẳng** database của service khác. Cần dữ liệu thì gọi API hoặc nghe event.
2. Tham chiếu chéo chỉ lưu **ID**, không có khóa ngoại xuyên database. Ví dụ `bookings.user_id` và `booking_segments.flight_id`.
3. Dữ liệu cần "đóng băng" tại thời điểm đặt được lưu **snapshot** ở booking-service: giá gói, fare rule, giờ bay. Sau này admin đổi giá thì booking cũ không bị ảnh hưởng.

### 2.2 Vì sao chia thành 5 service này

Nguyên tắc chia: mỗi service bao một **ngữ cảnh nghiệp vụ** (bounded context) có dữ liệu riêng, nhịp thay đổi riêng và cách chịu tải riêng.

| Quyết định | Lý do | Nếu làm khác thì vướng gì |
|---|---|---|
| **Tách flight khỏi booking** | Flight là dữ liệu do admin quản lý, bị đọc rất nhiều (tìm kiếm, có cache Redis). Booking là giao dịch của khách, bị ghi nhiều. Hai bên scale khác nhau. | Gộp lại thì mỗi lần tìm kiếm phải chạm vào bảng booking đang bị khóa khi giữ chỗ. Lỗi ở luồng đặt vé kéo sập luôn tìm kiếm. |
| **Tồn chỗ và ghế nằm ở flight, không ở booking** | Số chỗ trống là thuộc tính của chuyến bay. Thao tác giữ chỗ phải khóa và trừ `cabin_inventory` trong **cùng một transaction** với `flight_seats`. | Đặt ở booking thì flight-service muốn trả "còn bao nhiêu chỗ" khi tìm kiếm phải gọi sang booking. Đường nóng nhất của hệ thống lại phụ thuộc thêm một service. |
| **Gói giá và fare rule nằm ở flight** | Giá gắn với chuyến bay và do admin cấu hình cùng chuyến. Tìm kiếm cần giá thấp nhất mỗi chuyến. | Tách thêm "pricing-service" thì tìm kiếm thêm một bước gọi mạng, mà nhóm 2–3 người không có lợi ích gì tương xứng. |
| **Tách payment khỏi booking** | Payment làm việc với hệ thống bên ngoài (VNPay): IPN, chữ ký, chống xử lý trùng, hoàn tiền có thể lỗi phải chạy lại. Đây là phần nhạy cảm, cần cô lập để kiểm soát và log riêng. | Gộp lại thì VNPay chậm hoặc lỗi làm chậm luôn mọi API booking. Khóa bí mật VNPay nằm chung với nhiều code hơn. |
| **Tách notification** | Gửi email chậm (SMTP 1–3 giây) và có thể lỗi. Không luồng nào cần chờ email gửi xong. | Gửi email ngay trong booking thì Gmail lỗi làm IPN trả lỗi cho VNPay, VNPay gọi lại, rủi ro xử lý trùng. |
| **Tách auth** | Mật khẩu và refresh token là dữ liệu nhạy cảm nhất, ít liên quan nghiệp vụ bay. | — |

**Vì sao không chia nhỏ hơn:**
- **Check-in không thành service riêng.** Check-in chỉ là cập nhật trạng thái `passenger_segments` của booking. Tách ra thì hai service cùng sửa một trạng thái, phải đồng bộ phân tán mà không được gì.
- **Báo cáo không thành service riêng.** Mỗi service tự trả số liệu của mình: flight trả tỉ lệ lấp đầy, booking trả số vé bán, payment trả doanh thu. Dashboard admin ghép ba nguồn ở FE. Một reporting-service riêng phải copy dữ liệu của cả ba, quá sức với phạm vi đồ án.
- **Không có "user-profile-service"** tách khỏi auth: dữ liệu hồ sơ ít và luôn đi cùng tài khoản.

**Điểm yếu đã biết:** booking-service là service lớn nhất vì nó điều phối saga. Nhóm chấp nhận vì mọi việc trong đó đều xoay quanh **một** vòng đời booking. Tách ra sẽ sinh thêm giao dịch phân tán.

## 3. Giao tiếp giữa các service

### 3.1 Khi nào dùng REST, khi nào dùng event

| Dùng | Khi nào | Ví dụ |
|---|---|---|
| **REST đồng bộ** | Bên gọi **phải có câu trả lời ngay** mới đi tiếp được | Còn chỗ không? Giá gói bao nhiêu? Booking còn hạn không, tổng tiền bao nhiêu? |
| **Event qua RabbitMQ** | Báo "việc này đã xảy ra"; bên nhận xử lý sau cũng được; có thể nhiều bên cùng quan tâm | Thanh toán thành công, booking đã xác nhận, chuyến bay bị hủy |

Chiều gọi REST chỉ đi một hướng, **không có vòng**:

```
payment ──REST──► booking ──REST──► flight
```

- flight, notification và auth **không gọi REST** sang service nghiệp vụ nào.
- Nhờ vậy flight không phụ thuộc ai: tìm kiếm vẫn chạy khi booking hoặc payment đang lỗi.

### 3.2 Ma trận phụ thuộc

| # | Từ | Đến | Kiểu | Nội dung | Vì sao chọn kiểu này |
|---|---|---|---|---|---|
| 1 | FE | Gateway | REST | Mọi request của người dùng | Điểm vào duy nhất |
| 2 | Gateway | 5 service | REST (proxy) | Chuyển tiếp theo prefix (bảng định tuyến ở API_ENDPOINTS §2) | — |
| 3 | booking | flight | REST `FI1` | Snapshot chuyến bay, giá gói, fare rule | Cần giá đúng tại thời điểm tạo booking |
| 4 | booking | flight | REST `FI2`, `FI3`, `FI4` | Giữ / nhả chỗ, giữ ghế | Phải biết ngay giữ được hay không để trả lời khách |
| 5 | booking | flight | REST `FI5`, `FI6` | Tự gán ghế khi check-in; báo giá dịch vụ bổ trợ | Cần kết quả để in boarding pass / tính tiền |
| 6 | payment | booking | REST `BI1` | Trạng thái, chủ booking, tổng tiền, hạn thanh toán | Không tin số tiền do client gửi lên |
| 7 | VNPay | payment | HTTPS (IPN) | Kết quả giao dịch | Do VNPay quy định |
| 8 | payment | booking | event `payment.succeeded`, `payment.failed` | Kết quả thanh toán | IPN phải trả lời VNPay nhanh; booking tạm lỗi thì message vẫn nằm chờ trong queue |
| 9 | booking | flight | event `booking.confirmed`, `booking.expired`, `booking.cancelled` | Chốt chỗ thành `SOLD`, hoặc nhả chỗ | Flight không cần trả lời gì; flight tạm lỗi thì xử lý sau |
| 10 | booking | payment | event `booking.cancelled`, `booking.payment_late` | Yêu cầu hoàn tiền (số tiền do booking tính) | Hoàn tiền gọi VNPay, có thể lâu hoặc lỗi |
| 11 | payment | booking, notification | event `payment.refunded` | Hoàn tiền xong | Booking chuyển `REFUNDED`, gửi email |
| 12 | flight | booking, notification | event `flight.status_changed` | Chuyến bị delay/hủy | Nhiều bên cùng quan tâm |
| 13 | booking | notification | event `booking.created`, `booking.confirmed`, `booking.cancelled`, `booking.checked_in` | Gửi email | Email không được chặn luồng chính |
| 14 | notification | Gmail | SMTP | Gửi email | — |
| 15 | payment | VNPay | HTTPS | Refund API sandbox | — |

Danh sách event đầy đủ kèm payload: [API_ENDPOINTS.md §8](API_ENDPOINTS.md#8-danh-sách-event-rabbitmq).

### 3.3 Xử lý lỗi khi giao tiếp

| Tình huống | Cách xử lý |
|---|---|
| REST nội bộ chậm hoặc lỗi | Timeout 3 giây; retry tối đa 2 lần chỉ với lời gọi **idempotent** (GET, hoặc hold/release có `holdRef`). Hết retry trả `503` cho client |
| Giữ chỗ thành công nhưng lưu booking lỗi | booking gọi `FI3 release` với cùng `holdRef` (**bù trừ**) |
| Consumer xử lý event lỗi | Retry 3 lần, sau đó chuyển message vào DLQ `*.dlq`; Grafana hiển thị số message trong DLQ |
| Event đến hai lần | Consumer **idempotent**: bỏ qua nếu trạng thái đã đúng (vd booking đã `CONFIRMED` thì bỏ qua `payment.succeeded` thứ hai) |
| VNPay gọi IPN nhiều lần | payment kiểm tra `vnp_TxnRef` đã xử lý chưa, nếu rồi thì trả `RspCode=02` |
| IPN và hết hạn xảy ra cùng lúc | booking cập nhật có điều kiện `UPDATE ... WHERE status='PENDING_PAYMENT'`, chỉ một bên thắng. Bên thua đi theo nhánh "thanh toán trễ" (sequence 4.2) |
| Lưu DB xong nhưng publish event lỗi | Outbox pattern (P3): ghi event vào bảng `outbox` trong cùng transaction, job riêng đẩy sang RabbitMQ |

## 4. Sequence diagram các luồng chính

Mọi request từ FE đều đi qua API Gateway. Sơ đồ 4.1 và 4.4 vẽ đầy đủ bước này; sơ đồ 4.3 lược bỏ Gateway cho gọn. PNG của từng sơ đồ nằm trong `docs/diagrams/png/seq_*.png` (để chèn vào báo cáo).

### 4.1 Đặt vé → thanh toán → xuất vé (saga thành công)

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer (FE)
    participant GW as API Gateway
    participant B as booking-service
    participant F as flight-service
    participant P as payment-service
    participant V as VNPay
    participant MQ as RabbitMQ
    participant N as notification-service

    C->>GW: POST /api/bookings (chặng, gói, hành khách, liên hệ)
    GW->>GW: verify JWT, gắn X-User-Id
    GW->>B: chuyển tiếp
    B->>F: GET /internal/flights/:id/fares/:code (mỗi chặng)
    F-->>B: snapshot chuyến bay + giá gói + fare rule
    B->>B: validate hành khách, tính tiền, sinh bookingId + PNR
    B->>F: POST /internal/inventory/hold (holdRef = bookingId, mọi chặng)
    alt Không đủ chỗ ở một chặng
        F-->>B: 409 INVENTORY_UNAVAILABLE (không chặng nào bị giữ)
        B-->>C: 409
    else Giữ được
        F-->>B: 200 (giữ đến expires_at + 5 phút)
        B->>B: lưu PENDING_PAYMENT, expires_at = now + 15 phút
        B-)MQ: booking.created
        B-->>C: 201 { pnr, expiresAt }
    end

    C->>GW: POST /api/payments/vnpay { bookingId }
    GW->>P: chuyển tiếp
    P->>B: GET /internal/bookings/:id
    B-->>P: PENDING_PAYMENT, total_amount, expires_at
    P->>P: tạo payment PENDING, ký URL (vnp_ExpireDate = expires_at)
    P-->>C: paymentUrl
    C->>V: redirect, nhập thẻ test
    V->>P: GET /api/payments/vnpay/ipn (qua ngrok → Gateway)
    P->>P: verify chữ ký, so số tiền, chống xử lý trùng theo vnp_TxnRef
    P-->>V: RspCode = 00
    P-)MQ: payment.succeeded
    MQ-)B: payment.succeeded
    B->>B: CONFIRMED, sinh ticket_no cho từng khách × chặng
    B-)MQ: booking.confirmed
    MQ-)F: booking.confirmed → chỗ và ghế đang giữ thành SOLD
    MQ-)N: booking.confirmed → gửi e-ticket qua Gmail
    V-->>C: redirect về return URL
    C->>GW: GET /api/payments/vnpay/return
    GW->>P: chuyển tiếp
    P-->>C: kết quả đã verify chữ ký (FE hiển thị)
```

### 4.2 Hết hạn giữ chỗ và thanh toán trễ (bù trừ)

```mermaid
sequenceDiagram
    autonumber
    participant T as Thời gian (cron mỗi phút)
    participant B as booking-service
    participant F as flight-service
    participant P as payment-service
    participant MQ as RabbitMQ
    participant N as notification-service

    T->>B: quét booking PENDING_PAYMENT có expires_at < now
    B->>B: UPDATE status = EXPIRED WHERE status = PENDING_PAYMENT
    B-)MQ: booking.expired { holdRef }
    MQ-)F: nhả chỗ và ghế theo holdRef (idempotent)

    opt IPN thành công đến sau khi booking đã EXPIRED
        P-)MQ: payment.succeeded
        MQ-)B: payment.succeeded
        B->>B: booking đã EXPIRED, không xác nhận
        B-)MQ: booking.payment_late { paymentId }
        MQ-)P: hoàn 100% qua VNPay refund API
        P-)MQ: payment.refunded
        MQ-)N: email báo đã hoàn tiền
    end
```

- Flight tự nhả chỗ sau `expires_at + 5 phút`. Đây là lưới an toàn nếu event `booking.expired` bị mất. Nguồn quyết định hết hạn vẫn là booking-service.
- `vnp_ExpireDate` bằng `expires_at` nên phần lớn thanh toán trễ bị VNPay chặn từ đầu. Nhánh `opt` chỉ xảy ra trong khoảnh khắc sát giờ.

### 4.3 Hủy vé và hoàn tiền (UC18, UC25)

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer (FE)
    participant B as booking-service
    participant F as flight-service
    participant P as payment-service
    participant V as VNPay
    participant MQ as RabbitMQ
    participant N as notification-service

    C->>B: GET /api/bookings/:id/refund-quote
    B->>B: tính tiền hoàn theo PLAN §3.3 từ snapshot fare rule
    B-->>C: refundAmount
    C->>B: POST /api/bookings/:id/cancel
    B->>B: kiểm tra CONFIRMED, chưa check-in, chưa bay → CANCELLED
    B-)MQ: booking.cancelled { refundAmount }
    MQ-)F: trả chỗ và ghế SOLD về tồn chỗ
    MQ-)N: email xác nhận hủy
    alt refundAmount > 0
        MQ-)P: booking.cancelled
        P->>V: refund API (sandbox)
        alt VNPay hoàn thành công
            V-->>P: thành công
            P-)MQ: payment.refunded
            MQ-)B: payment.refunded → booking REFUNDED
            MQ-)N: email đã hoàn tiền
        else VNPay lỗi
            V-->>P: lỗi
            P->>P: refund FAILED, chờ Admin xử lý lại (P8, UC25)
        end
    else refundAmount = 0 (vd ECO_SAVER)
        B->>B: giữ CANCELLED, không tạo giao dịch hoàn
    end
```

### 4.4 Tra cứu PNR và check-in online (UC32, UC21)

```mermaid
sequenceDiagram
    autonumber
    actor G as Guest (FE)
    participant GW as API Gateway
    participant B as booking-service
    participant F as flight-service
    participant MQ as RabbitMQ
    participant N as notification-service

    G->>GW: POST /api/bookings/lookup { pnr, lastName }
    GW->>GW: rate limit 10 request/phút
    GW->>B: chuyển tiếp
    B-->>G: lookupToken (JWT 30 phút, chỉ cho booking này)
    G->>GW: POST /api/bookings/:id/check-in (X-Lookup-Token)
    GW->>B: chuyển tiếp
    B->>B: verify lookupToken, kiểm tra CONFIRMED và cửa sổ 24h → 1h trước giờ bay
    loop Mỗi hành khách chưa có ghế (trừ INF)
        B->>F: POST /internal/seats/auto-assign
        F-->>B: số ghế
    end
    B->>B: ghi checked_in_at, sinh boarding_pass_no
    B-)MQ: booking.checked_in
    MQ-)N: gửi boarding pass qua email
    B-->>G: boarding pass
```
