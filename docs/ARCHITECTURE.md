# Kiến trúc hệ thống – Đặt vé máy bay

Tài liệu này trả lời 5 câu hỏi về kiến trúc: hệ thống gồm những thành phần nào và triển khai ra sao, vì sao chia service như vậy, mỗi service chịu trách nhiệm gì, các service nói chuyện với nhau ra sao, và khi giao tiếp lỗi thì xử lý thế nào.
- Use case xem [USE_CASES.md](USE_CASES.md). Use case nào do service nào hiện thực xem [§2.4](#24-use-case-do-service-nào-hiện-thực).
- Endpoint và payload event xem [API_ENDPOINTS.md](API_ENDPOINTS.md).
- Quy tắc nghiệp vụ (giá, hoàn vé, ghế) xem [PLAN.md §3.3](PLAN.md#33-quy-tắc-nghiệp-vụ).

## 1. Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TB
    FE["Trình duyệt: React SPA<br/>Guest · Customer · Admin"]
    VNP["VNPay sandbox"]
    GM["Gmail SMTP"]
    NG["ngrok<br/>HTTPS public"]

    FE -->|HTTPS| NG
    FE -->|"redirect thanh toán"| VNP
    VNP -->|"IPN (ký HMAC-SHA512)"| NG
    NG --> WEB

    subgraph DC["Docker Compose network"]
        WEB["web (nginx)<br/>file tĩnh FE · /api/* → Gateway"]

        subgraph SVC["Microservices: mỗi service mở GET /metrics"]
            GW["API Gateway :3000<br/>verify JWT (RS256) · RBAC · rate limit · correlation-id"]
            AUTH["auth-service :3001"]
            FLT["flight-service :3002"]
            BKG["booking-service :3003"]
            PAY["payment-service :3004"]
            NOTI["notification-service :3005"]
        end

        subgraph DATA["Lưu trữ: mỗi service một PostgreSQL riêng"]
            ADB[("auth-db")]
            FDB[("flight-db")]
            BDB[("booking-db")]
            PDB[("payment-db")]
            NDB[("notification-db")]
            RDS[("Redis<br/>cache tìm kiếm")]
        end

        subgraph INFRA["Hạ tầng"]
            MQ{{"RabbitMQ<br/>exchange flight-booking.events<br/>(topic) + DLQ"}}
            PROM["Prometheus"]
            GRAF["Grafana :3100"]
        end

        WEB --> GW
        GW --> AUTH & FLT & BKG & PAY & NOTI
        BKG ==>|"REST /internal"| FLT
        PAY ==>|"REST /internal"| BKG

        AUTH --- ADB
        FLT --- FDB
        FLT --- RDS
        BKG --- BDB
        PAY --- PDB
        NOTI --- NDB

        AUTH -.->|"event (P3)"| MQ
        FLT <-.->|event| MQ
        BKG <-.->|event| MQ
        PAY <-.->|event| MQ
        MQ -.->|event| NOTI

        PROM -->|"scrape /metrics (15s)"| SVC
        PROM -->|"scrape"| MQ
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
    class WEB,MQ,PROM,GRAF infra
    class FE,VNP,GM,NG ext
```

**Cách đọc sơ đồ:**

| Ký hiệu | Ý nghĩa |
|---|---|
| Mũi tên liền mảnh `-->` | Lời gọi đồng bộ không phải giữa hai service: request đi vào (trình duyệt hoặc VNPay → ngrok → web → Gateway → service), gọi ra ngoài (SMTP, VNPay refund), Prometheus scrape, Grafana truy vấn |
| Mũi tên liền đậm `==>` | REST đồng bộ **giữa các service**, gọi `/internal/*` kèm header `X-Internal-Key` |
| Mũi tên chấm `-.->` | Chỉ dùng cho event bất đồng bộ qua RabbitMQ |
| Đường không mũi tên | Service kết nối database hoặc cache của chính nó |
| Hình trụ | Database riêng của từng service (**database per service**, mỗi database một container PostgreSQL) |
| Màu | Xanh dương: service · Xanh lá: lưu trữ · Cam: hạ tầng (web, message, monitoring) · Xám: bên ngoài |

### 1.1 Thành phần triển khai (Docker Compose)

| Container | Vai trò | Cổng mở ra máy host | Nhận kết nối từ |
|---|---|---|---|
| `ngrok` | Tạo URL HTTPS public, trỏ vào `web` | 4040 (giao diện agent) | Internet: trình duyệt, VNPay |
| `web` | nginx: phục vụ bản build React; chuyển `/api/*` sang Gateway, không route thẳng tới service | 8080 → 80 | ngrok |
| `api-gateway` | Điểm vào duy nhất của API | 3000 (chỉ để test bằng Postman trên máy) | web |
| `auth-service`, `flight-service`, `booking-service`, `payment-service`, `notification-service` | 5 service nghiệp vụ, cổng 3001–3005 | Không mở | Gateway; service khác qua `/internal/*`; Prometheus |
| `auth-db`, `flight-db`, `booking-db`, `payment-db`, `notification-db` | 5 PostgreSQL, mỗi service một container | Không mở | Chỉ service sở hữu |
| `redis` | Cache kết quả tìm kiếm | Không mở | flight-service |
| `rabbitmq` | Message broker | 15672 (giao diện quản trị) | Các service publish/consume event |
| `prometheus` | Thu metrics | 9090 | Grafana |
| `grafana` | Dashboard | 3100 | Người vận hành |

- **Service tìm nhau bằng tên:** mọi container chung một network của Docker Compose, gọi nhau bằng tên container qua DNS nội bộ của Docker (vd `http://flight-service:3002`). Địa chỉ đặt trong biến môi trường (`FLIGHT_SERVICE_URL`, `BOOKING_SERVICE_URL`, `RABBITMQ_URL`), không viết cứng trong code.
- **Database per service ở mức vật lý:** mỗi service chỉ được cấp connection string của database mình, nên không thể đọc hay ghi database của service khác.
- **Redis chỉ là cache tìm kiếm** của flight-service (60 giây). Giữ chỗ và giữ ghế **không** dùng Redis lock mà dùng transaction và row lock của PostgreSQL (`SELECT ... FOR UPDATE`), vì tồn chỗ và ghế nằm cùng một database.
- **Rate limit** đếm trong bộ nhớ của Gateway, vì Gateway chỉ chạy 1 instance. Nếu chạy nhiều instance thì chuyển bộ đếm sang Redis.

### 1.2 Quy ước bảo mật ở biên

- Chỉ `web` được public qua ngrok. `web` chỉ chuyển `/api/*` sang Gateway, nên mọi API vẫn phải qua Gateway. Các service và database chỉ nằm trong mạng Docker.
- Gateway **xóa** các header `X-User-Id`, `X-User-Role`, `X-Internal-Key` nếu client tự gửi, rồi mới gắn giá trị của mình. Nhờ vậy service phía sau tin được các header này.
- Gateway verify JWT bằng **public key** của auth-service (RS256), **không gọi auth-service mỗi request**. Chỉ auth-service giữ private key nên chỉ auth phát hành được token. Sau đó Gateway gắn `X-User-Id`, `X-User-Role` cho service phía sau. Access token sống ngắn (15 phút) nên chấp nhận việc token đã logout hoặc tài khoản vừa bị khóa vẫn dùng được đến khi hết hạn.
- Phân quyền hai tầng:
  - Gateway kiểm tra role cho `/api/admin/**`.
  - Service kiểm tra quyền sở hữu tài nguyên (quyền *Owner*): `user_id` của tài nguyên phải khớp `X-User-Id`, sai thì trả `404`.
- `lookupToken` (UC32) do booking-service ký bằng secret riêng và tự verify. Gateway cho các route có quyền *Lookup* đi qua mà không bắt JWT.
- `/api/payments/vnpay/ipn` và `/api/payments/vnpay/return` được Gateway cho qua không cần JWT. Tính xác thực dựa trên chữ ký `vnp_SecureHash`, do payment-service kiểm tra.
- `/internal/*` không có trong bảng định tuyến của Gateway. Service nhận lời gọi nội bộ kiểm tra header `X-Internal-Key`.

## 2. Phân chia service và lý do

### 2.1 Trách nhiệm và dữ liệu sở hữu

| Service | Trách nhiệm | Dữ liệu sở hữu (chỉ service này được ghi) | Không làm |
|---|---|---|---|
| **api-gateway** | Điểm vào duy nhất của API; verify JWT; kiểm tra role cho `/api/admin/**`; xóa header nội bộ do client tự gửi; rate limit; sinh `X-Correlation-Id`; định tuyến | Không có database | Không chứa nghiệp vụ; không kiểm tra quyền sở hữu tài nguyên; không verify `lookupToken` |
| **auth-service** | Đăng ký, đăng nhập, refresh/logout, hồ sơ, hành khách lưu sẵn, quản lý user; ký JWT bằng private key | `users`, `refresh_tokens`, `saved_passengers`, `password_resets` (P3) | Không được service khác gọi trong luồng đặt vé; không tự gửi email (OTP đi qua event cho notification) |
| **flight-service** | Danh mục sân bay, hãng, máy bay; chuyến bay và trạng thái; gói giá + fare rule; **bảng giá**: giá vé theo loại khách (hệ số ADT/CHD/INF, thuế/phí), danh mục và giá dịch vụ bổ trợ; **tồn chỗ theo khoang và sơ đồ ghế** (giữ, nhả, chốt theo `holdRef`); tìm kiếm | `airports`, `airlines`, `aircrafts`, `flights`, `fare_families`, `flight_fares`, `cabin_inventory`, `inventory_holds`, `flight_seats`, `ancillary_catalog` | Không biết booking có những hành khách nào; không tính tổng tiền của booking |
| **booking-service** | Vòng đời booking (tạo, giữ chỗ, xác nhận, hết hạn, hủy, đổi); hành khách; **tính tiền booking**: cộng giá vé lấy từ snapshot, phí ghế, dịch vụ bổ trợ, trừ voucher, tính tiền hoàn và tiền đổi; PNR, số vé, e-ticket; check-in, boarding pass; tra cứu PNR và `lookupToken`; giữ trạng thái của saga và quyết định nhận hay từ chối một khoản thanh toán | `bookings`, `booking_segments`, `passengers`, `passenger_segments`, `booking_ancillaries`, `booking_changes` (P3), `vouchers` (P3), `outbox` | Không giữ số ghế trống; không tự tính giá vé theo loại khách; không gọi VNPay |
| **payment-service** | Tạo URL VNPay, nhận IPN, verify chữ ký; giao dịch; hoàn tiền (VNPay refund API); thu tiền đổi chuyến | `payments`, `refunds`, `outbox` | Không tự quyết số tiền hoàn: dùng số booking gửi trong event; không quyết định booking có được xác nhận hay không |
| **notification-service** | Nghe event, gửi email qua Gmail SMTP, lưu nhật ký gửi | `notification_logs` | Không có API cho người dùng cuối; không gọi service khác để tìm người nhận, vì event đã mang sẵn `contact` |

**Quy tắc sở hữu dữ liệu:**
1. Mỗi service có database PostgreSQL riêng. Không service nào đọc hay ghi **thẳng** database của service khác. Cần dữ liệu thì gọi API hoặc nghe event.
2. Tham chiếu chéo chỉ lưu **ID**, không có khóa ngoại xuyên database. Ví dụ `bookings.user_id`, `booking_segments.flight_id`, `inventory_holds.hold_ref` (= `bookingId`).
3. Dữ liệu cần "đóng băng" tại thời điểm đặt được lưu **snapshot** ở booking-service: giá vé theo loại khách, fare rule. Sau này admin đổi giá thì booking cũ không bị ảnh hưởng. Riêng **giờ bay** trong snapshot được booking cập nhật khi nhận `flight.status_changed` (chuyến delay), vì check-in và email phải theo giờ mới.
4. `libs/common` chỉ chứa phần kỹ thuật dùng chung: filter lỗi, logger kèm correlation-id, metrics, client RabbitMQ, outbox, guard `X-Internal-Key`. Kiểu dữ liệu (interface TypeScript) của API nội bộ và payload event được dùng chung. Entity, repository và logic nghiệp vụ của service nào nằm trong service đó, không đưa vào `libs/common`.

### 2.2 Vì sao chia thành 5 service này

Nguyên tắc chia: mỗi service bao một **ngữ cảnh nghiệp vụ** (bounded context) có dữ liệu riêng, nhịp thay đổi riêng và cách chịu tải riêng.

| Quyết định | Lý do | Nếu làm khác thì vướng gì |
|---|---|---|
| **Tách flight khỏi booking** | Flight là dữ liệu do admin quản lý, bị đọc rất nhiều (tìm kiếm, có cache Redis). Booking là giao dịch của khách, bị ghi nhiều. Hai bên scale khác nhau. | Gộp lại thì mỗi lần tìm kiếm phải chạm vào bảng booking đang bị khóa khi giữ chỗ. Lỗi ở luồng đặt vé kéo sập luôn tìm kiếm. |
| **Tồn chỗ và ghế nằm ở flight, không ở booking** | Số chỗ trống là thuộc tính của chuyến bay. Thao tác giữ chỗ phải khóa và trừ `cabin_inventory` trong **cùng một transaction** với `flight_seats` và `inventory_holds`. | Đặt ở booking thì flight-service muốn trả "còn bao nhiêu chỗ" khi tìm kiếm phải gọi sang booking. Đường nóng nhất của hệ thống lại phụ thuộc thêm một service. |
| **Gói giá, fare rule và cách tính giá vé theo loại khách nằm ở flight** | Giá gắn với chuyến bay và do admin cấu hình cùng chuyến. Tìm kiếm (UC07) và xem giá gói (UC09) cần giá; booking cũng cần đúng con số đó (lấy qua `FI1`). Chỉ một nơi tính nên giá khách thấy lúc xem trùng với giá lúc đặt. | Để booking tự tính lại thì hai service giữ hai bản công thức, lệch nhau là khách thấy giá khác lúc thanh toán. Tách thêm "pricing-service" thì tìm kiếm thêm một bước gọi mạng, mà nhóm 2–3 người không có lợi ích gì tương xứng. |
| **Tách payment khỏi booking** | Payment làm việc với hệ thống bên ngoài (VNPay): IPN, chữ ký, chống xử lý trùng, hoàn tiền có thể lỗi phải chạy lại. Đây là phần nhạy cảm, cần cô lập để kiểm soát và log riêng. | Gộp lại thì VNPay chậm hoặc lỗi làm chậm luôn mọi API booking. Khóa bí mật VNPay nằm chung với nhiều code hơn. |
| **Tách notification** | Gửi email chậm (SMTP 1–3 giây) và có thể lỗi. Không luồng nào cần chờ email gửi xong. | Gửi email ngay trong booking thì Gmail lỗi làm IPN trả lỗi cho VNPay, VNPay gọi lại, rủi ro xử lý trùng. |
| **Tách auth** | Mật khẩu, refresh token và private key ký JWT là dữ liệu nhạy cảm nhất, ít liên quan nghiệp vụ bay. | — |

**Vì sao không chia nhỏ hơn:**
- **Check-in không thành service riêng.** Check-in chỉ là cập nhật trạng thái `passenger_segments` của booking. Tách ra thì hai service cùng sửa một trạng thái, phải đồng bộ phân tán mà không được gì.
- **Báo cáo không thành service riêng.** Mỗi service tự trả số liệu của mình: flight trả tỉ lệ lấp đầy, booking trả số vé bán và giá trị bán theo vé / dịch vụ bổ trợ, payment trả tiền thực thu (đã trừ hoàn tiền). Dashboard admin ghép ba nguồn ở FE. Một reporting-service riêng phải copy dữ liệu của cả ba, quá sức với phạm vi đồ án.
- **Không có "user-profile-service"** tách khỏi auth: dữ liệu hồ sơ ít và luôn đi cùng tài khoản.

**Điểm yếu đã biết:** booking-service là service lớn nhất, vì nó giữ trạng thái của saga và mọi thao tác sau khi đặt (ghế, dịch vụ bổ trợ, check-in, hủy, đổi). Nhóm chấp nhận vì mọi việc trong đó đều xoay quanh **một** vòng đời booking. Tách ra sẽ sinh thêm giao dịch phân tán.

### 2.3 Tác vụ định kỳ (actor Thời gian)

Các tác vụ chạy ngay trong service sở hữu dữ liệu, bằng hàm `scheduleEvery` trong `libs/common` (dùng `setInterval`; không dùng `@nestjs/schedule` vì thư viện này lỗi khi chạy trên Windows). Tác vụ an toàn khi chạy nhiều instance: mỗi bước là `UPDATE` có điều kiện theo trạng thái cũ (vd `WHERE status = 'PENDING_PAYMENT'`), instance nào cập nhật được thì instance đó phát event; outbox relay lấy event bằng `FOR UPDATE SKIP LOCKED`.

| Service | Tác vụ | Chu kỳ | UC |
|---|---|---|---|
| booking | Chuyển booking `PENDING_PAYMENT` quá `expires_at` sang `EXPIRED`, publish `booking.expired` | 1 phút | UC19 |
| booking | Chuyển `CONFIRMED` / `CHECKED_IN` sang `COMPLETED` khi chặng cuối đã khởi hành (theo giờ bay đã cập nhật) | 15 phút | — |
| booking | Publish `booking.checkin_opened` cho chặng khởi hành trong 24h tới (P3) | 15 phút | UC29 |
| flight | Lưới an toàn: nhả hold quá `hold_until` (= `expires_at` + 5 phút), phòng khi mất `booking.expired` | 1 phút | UC19 |
| booking, payment | Outbox relay: đẩy event chưa gửi sang RabbitMQ ([§3.4](#34-xử-lý-lỗi-khi-giao-tiếp)) | 1 giây | — |
| payment | Payment `PENDING` quá hạn 5 phút mà không có IPN → `EXPIRED`; xử lý lại refund `PENDING` bị bỏ dở | 1 phút | UC25 |
| notification | Gửi lại email `FAILED` (tối đa 3 lần) | 1 phút | UC27 |

### 2.4 Use case do service nào hiện thực

Use case được nhóm theo mục tiêu của actor (xem [USE_CASES.md](USE_CASES.md)). Bảng dưới là nơi duy nhất ánh xạ use case sang service.

| Nhóm use case | UC | Service chính (+ phối hợp) | REST nội bộ | Event |
|---|---|---|---|---|
| 1. Quản lý tài khoản | UC01–UC04 | auth | – | – |
|  | UC05 (P3) | auth (+ notification gửi OTP) | – | phát `auth.password_reset_requested` |
| 2. Tìm kiếm chuyến bay | UC07, UC09 | flight | – | – |
| 3. Check-in trực tuyến | UC32 | booking | – | – |
|  | UC21 | booking (+ flight gán ghế) | booking → flight `FI5` | phát `booking.checked_in` |
| 4. Đặt vé | UC14, UC15 | booking (+ flight giữ chỗ) | booking → flight `FI1`, `FI2` (`FI3` khi bù trừ) | phát `booking.created` |
|  | UC10 | booking (+ flight trả sơ đồ ghế `F4`) | booking → flight `FI4` | – |
|  | UC31 | booking (+ flight trả danh mục `F5`) | booking → flight `FI6` | – |
|  | UC17 | booking | – | – |
|  | UC18 | booking (+ payment hoàn tiền) | – | phát `booking.cancelled`; nhận `payment.refunded`, phát `booking.refunded` |
|  | UC33 (P3) | booking (+ payment thu chênh lệch) | booking → flight `FI1`, `FI2`; payment → booking `BI2` | nhận `payment.succeeded` (`purpose=CHANGE`), phát `booking.changed` |
|  | UC19 | booking (tác vụ định kỳ) | – | phát `booking.expired` |
| 5. Gửi thông báo | UC27 | notification | – | nhận `booking.confirmed` |
|  | UC28 | booking tìm người nhận, notification gửi | – | booking nhận `flight.status_changed`, phát `booking.schedule_changed` hoặc `booking.cancelled` |
|  | UC29 (P3) | booking (tác vụ định kỳ) + notification | – | phát `booking.checkin_opened` |
| 6. Thanh toán | UC23 | payment | payment → booking `BI1` | – |
|  | UC24 | payment | – | phát `payment.succeeded` / `payment.failed` |
|  | UC20 | booking | – | nhận `payment.succeeded`, phát `booking.confirmed` |
|  | UC16 (P3) | booking | – | – |
|  | UC25 | payment | – | nhận `booking.cancelled`, `booking.payment_rejected`; phát `payment.refunded` |
|  | UC26 | payment | – | – |
| 7. Quản lý chuyến bay | UC11, UC13, UC34 | flight | – | – |
|  | UC12 | flight | – | phát `flight.status_changed` |
| Quản trị đơn lẻ | UC06 | auth | – | – |
|  | UC22 | booking | – | – |
|  | UC30 | flight + booking + payment (FE ghép 3 báo cáo) | – | – |

## 3. Giao tiếp giữa các service

### 3.1 Khi nào dùng REST, khi nào dùng event

| Dùng | Khi nào | Ví dụ |
|---|---|---|
| **REST đồng bộ** | Bên gọi **phải có câu trả lời ngay** mới đi tiếp được | Còn chỗ không? Giá vé bao nhiêu? Booking còn hạn không, phải trả bao nhiêu? |
| **Event qua RabbitMQ** | Báo "việc này đã xảy ra"; bên nhận xử lý sau cũng được; có thể nhiều bên cùng quan tâm | Thanh toán thành công, booking đã xác nhận, chuyến bay bị hủy |

Chiều gọi REST chỉ đi một hướng, **không có vòng**:

```
payment ──REST──► booking ──REST──► flight
```

- flight, notification và auth **không gọi REST** sang service nghiệp vụ nào.
- Nhờ vậy flight không phụ thuộc ai: tìm kiếm vẫn chạy khi booking hoặc payment đang lỗi.
- Khi payment cần thêm dữ liệu của booking (vd số tiền phải trả khi đổi chuyến) thì vẫn là payment gọi booking (`BI2`). Booking không bao giờ gọi REST sang payment.

**Event mang đủ dữ liệu cho bên nhận** (*event-carried state transfer*):
- Event gửi cho notification luôn kèm `contact` và nội dung cần đưa vào email, nên notification không phải gọi ngược service nào.
- Notification chỉ nghe event của **booking** (và `auth.password_reset_requested`, P3). Nó không nghe `flight.status_changed` hay `payment.refunded`, vì hai event này không biết gửi cho ai: flight không biết hành khách, payment không giữ email liên hệ.
- Booking nghe hai event đó rồi phát event của chính mình, có đủ người nhận: `booking.schedule_changed`, `booking.cancelled`, `booking.refunded`.

### 3.2 Ma trận phụ thuộc

| # | Từ | Đến | Kiểu | Nội dung | Vì sao chọn kiểu này |
|---|---|---|---|---|---|
| 1 | Trình duyệt, VNPay | web → Gateway | HTTPS qua ngrok | Mọi request của người dùng; IPN | Một domain public duy nhất |
| 2 | Gateway | 5 service | REST (proxy) | Chuyển tiếp theo prefix (bảng định tuyến ở API_ENDPOINTS §2) | — |
| 3 | booking | flight | REST `FI1` | Snapshot chuyến bay, fare rule, giá vé theo loại khách | Cần giá đúng tại thời điểm tạo booking |
| 4 | booking | flight | REST `FI2`, `FI3`, `FI4` | Giữ / nhả chỗ, giữ ghế | Phải biết ngay giữ được hay không để trả lời khách |
| 5 | booking | flight | REST `FI5`, `FI6` | Tự gán ghế khi check-in; báo giá dịch vụ bổ trợ | Cần kết quả để in boarding pass / tính tiền |
| 6 | payment | booking | REST `BI1` (`BI2` khi đổi chuyến, P3) | Trạng thái, chủ booking, số tiền phải trả, hạn thanh toán | Không tin số tiền do client gửi lên |
| 7 | VNPay | payment | HTTPS (IPN) | Kết quả giao dịch | Do VNPay quy định |
| 8 | payment | booking | event `payment.succeeded`, `payment.failed`, `payment.refunded` | Kết quả thanh toán, hoàn tiền | IPN phải trả lời VNPay nhanh; booking tạm lỗi thì message vẫn nằm chờ trong queue |
| 9 | booking | flight | event `booking.confirmed`, `booking.expired`, `booking.cancelled`, `booking.changed` (P3) | Chốt chỗ thành `SOLD`, hoặc nhả chỗ | Flight không cần trả lời gì; flight tạm lỗi thì xử lý sau |
| 10 | booking | payment | event `booking.cancelled`, `booking.payment_rejected` | Yêu cầu hoàn tiền (số tiền do booking tính) | Hoàn tiền gọi VNPay, có thể lâu hoặc lỗi |
| 11 | flight | booking | event `flight.status_changed`, `flight.sell_failed` (P3) | Chuyến delay/hủy; không chốt được chỗ | Chỉ booking biết booking nào có chặng trên chuyến đó |
| 12 | booking | notification | event `booking.created`, `.confirmed`, `.cancelled`, `.refunded`, `.schedule_changed`, `.checked_in` (P3: `.checkin_opened`, `.changed`) | Gửi email | Email không được chặn luồng chính; payload mang sẵn `contact` |
| 13 | auth | notification | event `auth.password_reset_requested` (P3) | Gửi OTP | Auth không tự gửi email |
| 14 | notification | Gmail | SMTP | Gửi email | — |
| 15 | payment | VNPay | HTTPS | Refund API sandbox | — |

Danh sách event đầy đủ kèm payload và việc bên nhận làm: [API_ENDPOINTS.md §8](API_ENDPOINTS.md#8-danh-sách-event-rabbitmq).

### 3.3 Saga đặt vé: choreography, booking giữ trạng thái

- **Kiểu saga là choreography.** Không có service trung tâm ra lệnh cho từng bước. Mỗi service nghe event rồi tự làm phần của mình: flight chốt hoặc nhả chỗ, payment hoàn tiền, notification gửi email.
- **booking-service là chủ trạng thái của saga.** Mọi bước đều quy về state machine của booking: `PENDING_PAYMENT → CONFIRMED → CHECKED_IN → COMPLETED`, nhánh phụ `EXPIRED`, `CANCELLED`, `REFUNDED`. Chỉ booking được quyết định nhận hay từ chối một khoản thanh toán.
- **Bước giữ chỗ là REST đồng bộ** (booking → flight `FI2`), vì phải trả lời khách ngay giữ được hay không. Các bước sau đều là event.
- **Vì sao không dùng orchestration:** saga chỉ có 3 service tham gia và mỗi bước chỉ có một event. Thêm orchestrator là thêm một nơi giữ trạng thái song song với booking mà không bớt được bước nào.

| Bước hỏng | Bù trừ |
|---|---|
| Lưu booking lỗi sau khi đã giữ chỗ | booking gọi `FI3 release` với cùng `holdRef` |
| Hết 15 phút chưa thanh toán | `booking.expired` → flight nhả chỗ và ghế |
| Tiền về khi booking đã hết hạn hoặc bị hủy, hoặc sai số tiền | `booking.payment_rejected` → payment hoàn đúng số tiền đó |
| Khách hủy vé | `booking.cancelled` → flight trả chỗ, payment hoàn theo fare rule |
| Hãng hủy chuyến | `flight.status_changed` → booking hủy và hoàn 100% mọi booking của chuyến (sơ đồ 4.5) |
| flight không chốt được chỗ vì hold đã bị dọn (P3) | `flight.sell_failed` → booking hủy, hoàn 100% |

### 3.4 Xử lý lỗi khi giao tiếp

| Tình huống | Cách xử lý |
|---|---|
| REST nội bộ chậm hoặc lỗi | Timeout 3 giây; retry tối đa 2 lần chỉ với lời gọi **idempotent** (GET, hoặc hold/release có `holdRef`). Hết retry trả `503` cho client |
| Giữ chỗ thành công nhưng lưu booking lỗi | booking gọi `FI3 release` với cùng `holdRef` (**bù trừ**) |
| Lưu DB xong nhưng publish event lỗi | **Outbox pattern**, bắt buộc (P1) ở payment và booking: ghi event vào bảng `outbox` trong **cùng transaction** với thay đổi trạng thái; tác vụ relay đẩy sang RabbitMQ rồi đánh dấu đã gửi. Không có outbox thì IPN đã lưu `SUCCESS` nhưng mất `payment.succeeded`. VNPay gọi lại cũng bị chặn ở bước chống trùng (`RspCode=02`), nên khách mất tiền mà không có vé |
| Consumer xử lý event lỗi | Retry 3 lần, sau đó chuyển message vào DLQ `*.dlq`; Grafana hiển thị số message trong DLQ |
| Event đến hai lần (outbox và RabbitMQ đều giao *ít nhất một lần*) | Consumer **idempotent**: bỏ qua nếu trạng thái đã đúng (vd booking đã `CONFIRMED` thì bỏ qua `payment.succeeded` thứ hai); notification bỏ qua email trùng `bookingId` + loại email |
| VNPay gọi IPN nhiều lần | payment kiểm tra `vnp_TxnRef` đã xử lý chưa, nếu rồi thì trả `RspCode=02` |
| IPN và hết hạn xảy ra cùng lúc | booking cập nhật có điều kiện `UPDATE ... WHERE status='PENDING_PAYMENT'`, chỉ một bên thắng. Bên thua đi theo nhánh "từ chối thanh toán" (sơ đồ 4.2) |
| Tiền về nhưng booking không còn `PENDING_PAYMENT`, hoặc `amount` khác `total_amount` (khách trả bằng URL cũ sau khi đổi ghế/dịch vụ) | booking không xác nhận, publish `booking.payment_rejected { paymentId, amount }`; payment hoàn đúng số đó. Payment không tự bỏ qua một IPN thành công, kể cả của payment đã bị thay bằng URL mới |
| `booking.confirmed` đến sau khi lưới an toàn của flight đã nhả hold (flight hoặc RabbitMQ ngừng hơn 5 phút; hiếm, làm ở P3) | flight thử giữ lại rồi chốt; hết chỗ thì publish `flight.sell_failed` → booking hủy, hoàn 100% |

**Định dạng event:** mọi event có `eventId`, `type`, `occurredAt`, `correlationId`, `data` ([API_ENDPOINTS.md §8](API_ENDPOINTS.md#8-danh-sách-event-rabbitmq)). `correlationId` lấy từ request gốc, nên log của mọi service theo cùng một mã kể cả ở các bước bất đồng bộ.

## 4. Sequence diagram các luồng chính

Mọi request từ FE đều đi qua `web` rồi API Gateway. Sơ đồ 4.1, 4.4 và 4.5 vẽ bước Gateway; sơ đồ 4.3 lược bỏ cho gọn. PNG của từng sơ đồ nằm trong `docs/diagrams/png/seq_*.png` (để chèn vào báo cáo).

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
    F-->>B: snapshot chuyến bay, fare rule, giá vé theo loại khách
    B->>B: validate hành khách, cộng tổng tiền, sinh bookingId
    B->>F: POST /internal/inventory/hold (holdRef = bookingId, holdUntil = expires_at + 5 phút)
    alt Không đủ chỗ ở một chặng
        F-->>B: 409 INSUFFICIENT_SEATS (không chặng nào bị giữ)
        B-->>C: 409
    else Giữ được
        F-->>B: 200 (ghi inventory_holds)
        B->>B: sinh PNR, trong 1 transaction lưu PENDING_PAYMENT (expires_at = now + 15 phút) + outbox booking.created
        B-->>C: 201 { pnr, expiresAt }
        B-)MQ: booking.created (outbox relay)
    end

    C->>GW: POST /api/payments/vnpay { bookingId }
    GW->>P: chuyển tiếp
    P->>B: GET /internal/bookings/:id
    B-->>P: PENDING_PAYMENT, total_amount, expires_at
    P->>P: tạo payment PENDING, ký URL (vnp_ExpireDate = expires_at)
    P-->>C: paymentUrl
    C->>V: redirect, nhập thẻ test
    V->>P: GET /api/payments/vnpay/ipn (qua ngrok → web → Gateway)
    P->>P: verify chữ ký, so số tiền, chống xử lý trùng theo vnp_TxnRef
    P->>P: trong 1 transaction: payment SUCCESS + outbox payment.succeeded
    P-->>V: RspCode = 00
    P-)MQ: payment.succeeded (outbox relay)
    MQ-)B: payment.succeeded
    B->>B: còn PENDING_PAYMENT và amount = total_amount → CONFIRMED, sinh ticket_no cho từng khách × chặng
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
        B-)MQ: booking.payment_rejected { paymentId, amount }
        MQ-)P: hoàn đúng amount qua VNPay refund API
        P-)MQ: payment.refunded
        MQ-)B: payment.refunded → ghi nhận đã hoàn
        B-)MQ: booking.refunded { amount, contact }
        MQ-)N: email báo đã hoàn tiền
    end
```

- Flight tự nhả chỗ khi quá `hold_until` (= `expires_at` + 5 phút). Đây là lưới an toàn nếu event `booking.expired` bị mất. Nguồn quyết định hết hạn vẫn là booking-service.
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
    B-)MQ: booking.cancelled { refundAmount, contact }
    par
        MQ-)F: trả chỗ và ghế SOLD về tồn chỗ
    and
        MQ-)N: email xác nhận hủy
    and
        MQ-)P: booking.cancelled
    end
    alt refundAmount > 0
        P->>V: refund API (sandbox)
        alt VNPay hoàn thành công
            V-->>P: thành công
            P-)MQ: payment.refunded
            MQ-)B: payment.refunded → booking REFUNDED
            B-)MQ: booking.refunded
            MQ-)N: email đã hoàn tiền
        else VNPay lỗi
            V-->>P: lỗi
            P->>P: refund FAILED, chờ Admin xử lý lại (P8, UC25)
        end
    else refundAmount = 0 (vd ECO_SAVER)
        P->>P: bỏ qua, không tạo giao dịch hoàn (booking giữ CANCELLED)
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
    GW->>B: chuyển tiếp (route Lookup: không bắt JWT)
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

### 4.5 Admin đổi trạng thái chuyến bay: delay hoặc hủy (UC12, UC28)

```mermaid
sequenceDiagram
    autonumber
    actor A as Admin (FE)
    participant GW as API Gateway
    participant F as flight-service
    participant MQ as RabbitMQ
    participant B as booking-service
    participant P as payment-service
    participant N as notification-service

    A->>GW: PATCH /api/admin/flights/:id/status { status, newDepartAt }
    GW->>GW: verify JWT, role = ADMIN
    GW->>F: chuyển tiếp
    F->>F: cập nhật trạng thái chuyến bay
    F-->>A: 200
    F-)MQ: flight.status_changed { flightId, newStatus, newDepartAt }
    MQ-)B: flight.status_changed
    B->>B: tìm các booking có chặng thuộc chuyến này
    alt DELAYED
        B->>B: cập nhật giờ bay trong snapshot của chặng
        B-)MQ: booking.schedule_changed (mỗi booking, kèm contact)
        MQ-)N: email báo giờ bay mới
    else CANCELLED
        B->>B: CONFIRMED → CANCELLED, refundAmount = 100% (kể cả ghế, dịch vụ bổ trợ)
        B->>B: PENDING_PAYMENT → CANCELLED, refundAmount = 0
        B-)MQ: booking.cancelled { reason = FLIGHT_CANCELLED } (mỗi booking)
        MQ-)P: hoàn tiền khi refundAmount > 0, sau đó như sơ đồ 4.3
        MQ-)N: email báo chuyến bị hủy
    end
```

- Notification không nghe trực tiếp `flight.status_changed`, vì flight không biết ai đi chuyến đó. Booking là nơi biết danh sách booking và email liên hệ, nên booking phát lại event cho từng booking.
- Booking `PENDING_PAYMENT` bị hủy theo chuyến mà sau đó tiền vẫn về: đi theo nhánh "từ chối thanh toán" ở sơ đồ 4.2.
