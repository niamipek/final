# Hướng dẫn đọc code: từ tài liệu đến code

> Dành cho cả nhóm. Mục đích: hiểu phần đã làm mà không phải đọc hết repo, và có sẵn danh sách điểm cần nhóm thống nhất.
> Cập nhật: 2026-11-27. Tiến độ chi tiết từng việc xem [HANDOFF.md](../HANDOFF.md).

**Cách đọc:** đọc từ trên xuống. Phần 1–2 đủ để nắm hệ thống. Phần 3 dùng khi thảo luận nghiệp vụ. Phần 4 là danh sách điểm nhóm cần duyệt.

| Phần | Nội dung | Thời gian |
|---|---|---|
| 1 | Bức tranh chung (trích từ PLAN và ARCHITECTURE) | 15 phút |
| 2 | Theo một booking qua code | 45 phút |
| 3 | Quy tắc nghiệp vụ, có ví dụ tính tiền | 30 phút |
| 4 | Các điểm tự quyết định (nhóm duyệt) | 10 phút |
| 5 | Những phần nên bỏ qua, cách chạy thử | tham khảo |

---

## 1. Bức tranh chung

### 1.1 Hệ thống gồm gì (trích PLAN §3)

```
     Trình duyệt (React SPA), VNPay IPN
             │  HTTPS (ngrok)
      ┌──────▼──────┐
      │ web (nginx) │  ← file tĩnh FE; /api/* chuyển sang Gateway
      └──────┬──────┘
      ┌──────▼──────┐
      │ API Gateway │  ← xác thực JWT, phân quyền, rate limit, route
      └──────┬──────┘
   ┌────────┬────────┼─────────┬────────────┐
   ▼        ▼        ▼         ▼            ▼
 Auth    Flight   Booking   Payment    Notification
 (PG)    (PG)     (PG)      (PG)       (PG)
         │ Redis (cache kết quả tìm kiếm)
   ─────────── RabbitMQ (event bus) ───────────
   Prometheus ← /metrics của mọi service → Grafana
```

| Service | Lo việc gì | Trạng thái code |
|---|---|---|
| auth | Tài khoản, đăng nhập, JWT, hồ sơ, hành khách lưu sẵn | Xong, đã test |
| flight | Sân bay, hãng, chuyến bay, gói giá, **tính giá vé**, tồn chỗ, sơ đồ ghế, giữ/nhả/chốt chỗ | Xong, đã test |
| booking | Booking, hành khách, ghế, dịch vụ bổ trợ, voucher, vòng đời booking, số vé, check-in, hủy, đổi chuyến | Xong, đã test |
| payment | Thanh toán VNPay (tạo link, IPN, return), hoàn tiền (API VNPay hoặc ghi nhận), báo cáo doanh thu | Xong, đã test, kể cả giao dịch thật trên VNPay sandbox (IPN về qua ngrok) |
| notification | Gửi email theo event, QR vé và thẻ lên máy bay, gửi lại khi lỗi | Xong, đã test, kể cả gửi thật qua Gmail SMTP (domain test như `@example.test` chỉ ghi file .eml) |
| api-gateway | Cửa vào duy nhất: định tuyến, JWT, phân quyền admin, giới hạn tần suất, Swagger gom chung | Xong, đã test |

**Hai cách các service nói chuyện với nhau:**
- **REST** (gọi và chờ trả lời): chỉ khi cần câu trả lời ngay. Chiều gọi chỉ có `payment → booking → flight`, không có vòng. Đường dẫn bắt đầu bằng `/internal/...` và phải kèm header `X-Internal-Key`.
- **Event qua RabbitMQ** (báo "việc này đã xảy ra"): bên nào quan tâm thì tự nghe và tự xử lý. Ví dụ booking phát `booking.confirmed`, flight nghe để chốt ghế, notification nghe để gửi email.

### 1.2 Quy trình đặt vé của khách (trích PLAN §2.1)

1. **Tìm chuyến bay**: một chiều hoặc khứ hồi, số khách, khoang.
2. **Chọn chuyến và gói giá** cho chiều đi (và chiều về).
3. **Nhập hành khách và liên hệ** → `POST /bookings`. Hệ thống giữ chỗ 15 phút, cấp **PNR**, hiện đồng hồ đếm ngược.
4. **Chọn ghế và dịch vụ bổ trợ** (bỏ qua được). Tổng tiền tính lại.
5. **Thanh toán** VNPay.
6. **Xác nhận**: xuất số vé, gửi e-ticket qua email.

### 1.3 Saga đặt vé (trích PLAN §3.2 và ARCHITECTURE §3.3)

"Saga" là một giao dịch trải qua nhiều service. Không có service nào đứng giữa ra lệnh. **booking-service giữ trạng thái**, các service khác nghe event rồi tự làm phần của mình.

```
PENDING_PAYMENT ──trả tiền──▶ CONFIRMED ──check-in──▶ CHECKED_IN ──bay xong──▶ COMPLETED
      │                           │
      ├─ hết 15 phút ─▶ EXPIRED   └─ khách hủy / hãng hủy ─▶ CANCELLED ──payment hoàn xong──▶ REFUNDED
      └─ khách hủy ───▶ CANCELLED
```

Các bước khi mọi thứ suôn sẻ:
1. Booking hỏi flight thông tin chuyến và giá (snapshot), kiểm tra hành khách.
2. Booking gọi flight **giữ chỗ** (REST). Mọi chặng giữ được thì thành công, một chặng thiếu chỗ thì hủy hết.
3. Booking sinh PNR, lưu `PENDING_PAYMENT` (hạn 15 phút).
4. Khách trả tiền → payment phát `payment.succeeded` → booking chuyển `CONFIRMED`, sinh số vé → phát `booking.confirmed` → flight chốt chỗ `SOLD`, notification gửi email.

Khi có bước hỏng thì **bù trừ** (làm ngược lại bước trước):

| Bước hỏng | Bù trừ |
|---|---|
| Giữ chỗ xong nhưng lưu booking lỗi | booking gọi flight nhả chỗ ngay |
| Hết 15 phút chưa trả tiền | `booking.expired` → flight nhả chỗ và ghế |
| Tiền về khi booking đã hết hạn/bị hủy, hoặc sai số tiền | `booking.payment_rejected` → payment hoàn đúng số đó |
| Khách hủy vé | `booking.cancelled` → flight trả chỗ, payment hoàn theo fare rule |
| Hãng hủy chuyến | booking hủy mọi booking của chuyến, hoàn 100% |

### 1.4 Ba kỹ thuật chống lỗi cần biết tên (trích ARCHITECTURE §3.4)

| Tên | Giải quyết vấn đề gì | Ở đâu trong code |
|---|---|---|
| **Outbox** | Lưu DB xong nhưng gửi event thất bại thì mất event. Cách làm: ghi event vào bảng `outbox` **trong cùng transaction**, một job đẩy sang RabbitMQ sau | `enqueueEvent(tx, ...)` trong `libs/common/src/outbox.ts` |
| **Consumer idempotent** | RabbitMQ có thể giao một event hai lần. Ghi `eventId` vào bảng `processed_events`; đã có thì bỏ qua | `claimEvent(tx, eventId)` |
| **Cập nhật có điều kiện** | Tiền về đúng lúc job hết hạn chạy. `UPDATE ... WHERE status = 'PENDING_PAYMENT'`: chỉ một bên thắng | `updateMany({ where: { id, status: 'PENDING_PAYMENT' } })` trong `lifecycle.service.ts` |

---

## 2. Theo một booking qua code

Mỗi bước chỉ mở **một hàm**. Không cần đọc phần còn lại của file.

| Bước | File | Hàm | Đọc để thấy gì |
|---|---|---|---|
| 1. Khách tạo booking | [apps/booking-service/src/bookings/bookings.service.ts](../apps/booking-service/src/bookings/bookings.service.ts) | `create()` và `persist()` | Lấy snapshot từ flight → kiểm tra hành khách → gọi giữ chỗ → lưu booking và event `booking.created` trong một transaction. Lưu lỗi thì gọi nhả chỗ (bù trừ) |
| 2. Flight giữ chỗ | [apps/flight-service/src/inventory/inventory.service.ts](../apps/flight-service/src/inventory/inventory.service.ts) | `hold()` | `SELECT ... FOR UPDATE` khóa dòng tồn chỗ để hai người không cùng lấy chỗ cuối. Thiếu một chặng là rollback cả hai |
| 3. Tiền về | [apps/booking-service/src/bookings/lifecycle.service.ts](../apps/booking-service/src/bookings/lifecycle.service.ts) | `onPaymentSucceeded()`, `reject()` | Booking quyết định nhận tiền (đúng trạng thái, đúng số tiền) hay từ chối. Nhận thì sinh số vé và phát `booking.confirmed` |
| 4. Flight chốt ghế | [apps/flight-service/src/inventory/consumers.ts](../apps/flight-service/src/inventory/consumers.ts) | `onConfirmed()` và `once()` | Nghe event, chuyển chỗ đang giữ sang `SOLD`. `once()` là phần chống xử lý trùng |
| 5. Hết hạn hoặc hủy | [apps/booking-service/src/bookings/lifecycle.service.ts](../apps/booking-service/src/bookings/lifecycle.service.ts) | `expireDue()`, `cancel()` | Job mỗi 60 giây tìm booking quá hạn. Hủy thì phát event để flight nhả chỗ (`onReleased()` bên flight) và payment hoàn tiền |

**Nếu còn thời gian**, đọc thêm 2 luồng phụ:
- Check-in: [checkin.service.ts](../apps/booking-service/src/bookings/checkin.service.ts), hàm `checkin()`.
- Đổi chuyến: [change.service.ts](../apps/booking-service/src/bookings/change.service.ts), hàm `quote()` rồi `request()` rồi `apply()`.

---

## 3. Quy tắc nghiệp vụ

Toàn bộ nằm trong [apps/booking-service/src/rules.ts](../apps/booking-service/src/rules.ts) (riêng phần giá vé theo loại khách nằm ở [apps/flight-service/src/pricing.ts](../apps/flight-service/src/pricing.ts)). Các hàm trong 2 file này không đụng DB, nên dễ đọc và dễ viết unit test.

Mọi ví dụ dưới đây dùng **cùng một booking mẫu** để nhóm dễ so số:

> **Booking mẫu:** chuyến một chiều HAN → SGN, gói **ECO_STANDARD**, giá gói **1.200.000đ**.
> Hành khách: An (ADT), Bình (ADT, bế em bé), Chi (CHD, 8 tuổi), Dũng (INF, 10 tháng, đi kèm Bình).

### 3.1 Hành khách hợp lệ (`validatePassengers`)

| Loại | Tuổi | Tính tuổi tại ngày nào | Điều kiện thêm |
|---|---|---|---|
| ADT (người lớn) | từ 12 tuổi | ngày bay **chặng đầu** | bắt buộc có số giấy tờ |
| CHD (trẻ em) | 2 đến 11 tuổi | ngày bay **chặng đầu** | |
| INF (em bé) | từ 7 ngày đến dưới 2 tuổi | ngày bay **từng chặng** | phải gắn với một ADT; mỗi ADT bế tối đa 1 INF |

Giới hạn số lượng: ít nhất 1 ADT, tổng ADT + CHD tối đa 9, số INF không vượt số ADT.

**Vì sao INF tính tuổi theo từng chặng:** bé 1 tuổi 11 tháng 25 ngày bay đi hôm nay, 10 ngày sau bay về thì đã đủ 2 tuổi, không ngồi lòng được nữa. Hệ thống báo lỗi và yêu cầu đặt vé CHD cho bé.

Booking mẫu: 2 ADT + 1 CHD = 3 người có ghế, 1 INF ≤ 2 ADT → hợp lệ.

### 3.2 Giá vé (`pricing.ts` bên flight)

```
giá vé mỗi khách = giá gói × hệ số khách (làm tròn nghìn)  +  thuế/phí theo loại khách
```

| Loại | Hệ số | Thuế/phí |
|---|---|---|
| ADT | 1,0 | 120.000 |
| CHD | 0,9 | 120.000 |
| INF | 0,1 | 0 |

Booking mẫu (giá gói 1.200.000):

| Khách | Giá vé | Thuế | Cộng |
|---|---|---|---|
| An (ADT) | 1.200.000 | 120.000 | 1.320.000 |
| Bình (ADT) | 1.200.000 | 120.000 | 1.320.000 |
| Chi (CHD) | 1.080.000 | 120.000 | 1.200.000 |
| Dũng (INF) | 120.000 | 0 | 120.000 |
| **Tiền vé** | 3.600.000 | 360.000 | **3.960.000** |

Booking **lưu lại bản chụp (snapshot)** giá và điều kiện gói lúc đặt. Sau này admin đổi giá thì booking cũ không đổi theo.

### 3.3 Phí chọn ghế (`seatFee`)

Máy bay có 3 loại ghế: thường (`STANDARD`), hàng đầu (`FRONT`, hàng 4–5, 80.000đ), cạnh cửa thoát hiểm (`EXIT`, hàng 12–13, 120.000đ).

| Gói | Ghế thường | Ghế FRONT / EXIT |
|---|---|---|
| ECO_SAVER | 50.000 | 80.000 / 120.000 |
| ECO_STANDARD | miễn phí | 80.000 / 120.000 |
| ECO_FLEX, BUSINESS | miễn phí | miễn phí |

- **Không chọn ghế thì không mất tiền**: khi check-in hệ thống tự gán ghế trống, ưu tiên ghế thường.
- Ghế **EXIT** chỉ dành cho ADT **không** bế em bé (quy định an toàn). INF không có ghế.

Booking mẫu: An chọn 12A (EXIT) 120.000, Chi chọn 4C (FRONT) 80.000, Bình chọn ghế thường 0đ. **Phí ghế = 200.000.** Bình không được chọn ghế EXIT vì đang bế Dũng.

### 3.4 Dịch vụ bổ trợ

Hành lý ký gửi thêm: 10kg 160.000, 20kg 250.000, 30kg 350.000. Suất ăn: 80.000–100.000.
Mỗi khách mỗi chặng chọn tối đa 1 gói hành lý và 1 suất ăn. INF không được mua hành lý.

Booking mẫu: An mua BAG20 (250.000) và phở (80.000). **Dịch vụ = 330.000.**

### 3.5 Voucher (`voucherDiscount`)

- Chỉ giảm trên **tiền vé** (gồm thuế), không giảm phí ghế và dịch vụ.
- Có mức giảm tối đa (`maxDiscount`) và đơn tối thiểu (`minAmount`); làm tròn xuống nghìn đồng.
- Có giới hạn số lượt. Booking hết hạn hoặc bị hủy khi chưa trả tiền thì **trả lại lượt**.

Mã mẫu: `GIAM10` (10%, tối đa 200.000), `GIAM50K` (50.000 cho đơn từ 1 triệu), `MOTLAN` (100.000, chỉ 1 lượt).

Booking mẫu dùng GIAM10: 10% × 3.960.000 = 396.000, vượt mức tối đa nên **giảm 200.000**.

### 3.6 Tổng tiền

```
tổng = tiền vé + phí ghế + dịch vụ − voucher
     = 3.960.000 + 200.000 + 330.000 − 200.000 = 4.290.000
```

Chọn lại ghế hay dịch vụ thì tổng được tính lại. Khi tiền về, booking so số tiền VNPay báo với tổng **hiện tại**; lệch thì từ chối và hoàn lại (trường hợp khách trả bằng link cũ trước khi đổi ghế).

### 3.7 Hoàn vé khi khách hủy (`refundQuote`)

Xét **lần lượt**, gặp bước nào thỏa thì dừng:

| Bước | Điều kiện | Hoàn phần giá vé |
|---|---|---|
| 1. Ân hạn 24h | Hủy trong 24h kể từ lúc mua **và** mọi chặng còn hơn 24h mới bay | 100% |
| 2. Gói không cho hoàn | ECO_SAVER | 0% |
| 3. Còn lại | theo gói | (100% − phí hoàn): STANDARD hoàn 70%, FLEX và BUSINESS hoàn 90% |

Sau đó:
- **Thuế/phí luôn được hoàn** (đây là phí sân bay, khách không bay thì không phải trả).
- **Phí ghế và dịch vụ không hoàn.**
- **Trừ phần voucher đã giảm**, tối đa bằng phần giá vé được hoàn.

Booking mẫu đã trả **4.290.000**, gồm:

| Khoản | Số tiền | Được hoàn? |
|---|---|---|
| Tiền vé (chưa thuế) | 3.600.000 | Theo bảng bước ở trên |
| Thuế/phí | 360.000 | Luôn hoàn |
| Phí chọn ghế | 200.000 | Không |
| Dịch vụ (hành lý, suất ăn) | 330.000 | Không |
| Voucher GIAM10 | −200.000 | Bị trừ lại khỏi tiền hoàn |

| Tình huống | Tiền vé (chưa thuế) được hoàn | Thuế hoàn | Trừ voucher | **Khách nhận** | Khách mất |
|---|---|---|---|---|---|
| Hủy sau 3 giờ, chuyến còn 5 ngày (ân hạn) | 3.600.000 (100%) | 360.000 | −200.000 | **3.760.000** | 530.000 (ghế + dịch vụ) |
| Hủy sau 3 ngày (STANDARD, phí 30%) | 2.520.000 (70%) | 360.000 | −200.000 | **2.680.000** | 1.610.000 |
| Cùng tình huống nhưng gói ECO_SAVER | 0 | 360.000 | 0 (không còn gì để trừ) | **360.000** | 3.930.000 |

Cột "Khách mất" = 4.290.000 − "Khách nhận".

Bảng hoàn tiền áp cho booking `CONFIRMED` mà chặng đầu chưa bay. Booking chưa trả tiền hủy được nhưng không có gì để hoàn (xem mục 4, dòng 6). Đã check-in thì không hủy được.

### 3.8 Hãng hủy chuyến hoặc đổi giờ

- Admin đổi trạng thái chuyến sang `CANCELLED` → mọi booking có chuyến đó bị hủy, **hoàn 100% số khách đã trả** (cả ghế, dịch vụ, phí đổi).
- Chuyến `DELAYED` hoặc đổi giờ → booking cập nhật giờ mới và phát `booking.schedule_changed` để gửi email báo khách.

### 3.9 Đổi chuyến (`changeQuote`)

Điều kiện: gói cho phép đổi (SAVER không được), chuyến cũ còn ít nhất **3 giờ** mới bay, chuyến mới **cùng tuyến, cùng gói, giá gói không thấp hơn**.

```
tiền phải trả = Σ chênh lệch giá vé từng khách + phí đổi × số khách có ghế (ADT + CHD)
```

Booking mẫu đổi sang chuyến cùng gói nhưng giá gói 1.400.000:

| Khách | Vé cũ | Vé mới | Chênh lệch |
|---|---|---|---|
| An, Bình (ADT) | 1.320.000 | 1.520.000 | 200.000 × 2 |
| Chi (CHD) | 1.200.000 | 1.380.000 | 180.000 |
| Dũng (INF) | 120.000 | 140.000 | 20.000 |
| **Chênh lệch** | | | **600.000** |

Phí đổi STANDARD 350.000 × 3 khách có ghế = 1.050.000. **Khách trả 1.650.000.**

- Nếu tiền phải trả = 0 (ví dụ gói FLEX, cùng giá) thì đổi ngay, không cần thanh toán.
- Mỗi booking chỉ có 1 yêu cầu đổi đang chờ thanh toán; yêu cầu này cũng hết hạn sau 15 phút.
- Sau khi đổi: chặng đó có **số vé mới**, ghế đã chọn và trạng thái check-in bị xóa.

### 3.10 Check-in online (`checkinWindow`)

- Mở **24 giờ** trước giờ bay, đóng **1 giờ** trước giờ bay. Ví dụ bay 08:00 ngày 10/12: mở 08:00 ngày 9/12, đóng 07:00 ngày 10/12.
- Chỉ booking `CONFIRMED` (hoặc đã check-in chặng khác) và chuyến không bị hủy.
- Khách chưa chọn ghế được tự gán ghế trống. INF được check-in cùng người lớn bế bé.
- Mọi khách của chặng check-in xong thì booking chuyển `CHECKED_IN`. Thẻ lên máy bay có QR, cửa ra máy bay, giờ lên máy bay (trước giờ bay 40 phút).
- Khách chưa đăng nhập check-in được bằng PNR + họ (lấy lookup token, hiệu lực 30 phút). Khi đó số điện thoại và số giấy tờ bị che, chỉ hiện 3 ký tự cuối.

### 3.11 PNR và số vé

- **PNR**: 6 ký tự, bỏ các ký tự dễ nhầm `0 O 1 I`, ví dụ `K7XQ2M`. Trùng thì sinh lại.
- **Số vé**: sinh lúc `CONFIRMED`, **mỗi khách × mỗi chặng một số**, dạng `738-1000000004` (mã hãng 3 số + số thứ tự từ sequence của DB). Booking mẫu khứ hồi sẽ có 4 khách × 2 chặng = 8 số vé.

### 3.12 Các mốc thời gian tự động (job)

| Job | Chu kỳ | Việc |
|---|---|---|
| Hết hạn booking | 60 giây | `PENDING_PAYMENT` quá 15 phút → `EXPIRED`, nhả chỗ, trả lượt voucher |
| Hoàn tất | 15 phút | Chuyến cuối đã bay → `COMPLETED` |
| Nhắc check-in | 15 phút | Cửa check-in vừa mở → phát event để gửi email nhắc |
| Lưới an toàn bên flight | 60 giây | Chỗ đang giữ quá `hạn booking + 5 phút` mà chưa chốt → tự nhả |

---

## 4. Các điểm tự quyết định (nhóm duyệt)

Tài liệu không nói rõ những điểm dưới đây nên code đã tự chọn một cách. **Nhóm đã duyệt cả 12 mục (28/11/2026)** và PLAN §3.3 đã được cập nhật theo. Số tiền trong cột "Ví dụ" lấy từ booking mẫu ở phần 3.

| # | Quyết định | Lý do | Ví dụ | Nhóm duyệt |
|---|---|---|---|---|
| 1 | Hoàn vé **trừ phần voucher đã giảm** | Khách không được hoàn nhiều hơn số thực trả cho vé | Ân hạn: 3.960.000 − 200.000 = 3.760.000 | ☑ |
| 2 | **Thuế/phí luôn được hoàn**, kể cả gói SAVER | Thuế sân bay chỉ thu khi khách bay; thực tế các hãng đều hoàn | SAVER vẫn hoàn 360.000 | ☑ |
| 3 | Phí đổi chuyến tính **theo đầu người có ghế** (ADT + CHD), INF không tính | Docs ghi "phí 350k" nhưng không nói theo booking hay theo khách; các hãng thu theo khách | 350.000 × 3 = 1.050.000 | ☑ |
| 4 | Đổi chuyến **mất ghế đã chọn**, phí ghế cũ không hoàn | Ghế gắn với chuyến cũ; chuyến mới có sơ đồ ghế khác | Mất 200.000 phí ghế | ☑ |
| 5 | Đổi chuyến **mất trạng thái check-in** và cấp **số vé mới** | Vé cũ ứng với chuyến cũ, không dùng lại được | | ☑ |
| 6 | **Cho hủy booking đang chờ thanh toán** | Để nhả chỗ sớm thay vì chờ 15 phút; docs chỉ nói hủy booking `CONFIRMED` | Không hoàn tiền vì chưa trả | ☑ |
| 7 | **INF có số vé riêng** | Giống thực tế các hãng | 4 khách × 1 chặng = 4 số vé | ☑ |
| 8 | **Hãng hủy chuyến hoàn 100% mọi khoản đã trả**, gồm ghế, dịch vụ, phí đổi | Docs ghi "hoàn 100% toàn bộ"; hiểu "toàn bộ" là mọi khoản | Hoàn đủ 4.290.000 | ☑ |
| 9 | Voucher **chỉ giảm trên tiền vé** (gồm thuế), không giảm ghế/dịch vụ | Tránh giảm vào dịch vụ không hoàn được, làm phép tính hoàn tiền phức tạp | 10% × 3.960.000 | ☑ |
| 10 | Mỗi khách mỗi chặng **tối đa 1 gói hành lý và 1 suất ăn**; INF không mua hành lý | Đơn giản hóa; muốn nhiều hành lý thì chọn gói lớn hơn | | ☑ |
| 11 | Khách có thể **check-in từng chặng**; booking chỉ chuyển `CHECKED_IN` khi mọi khách của chặng đã check-in | Chặng về mở check-in muộn hơn chặng đi nhiều ngày | | ☑ |
| 12 | **Bỏ thư viện `@nestjs/schedule`**, dùng job `setInterval` tự viết (`scheduleEvery` trong `libs/common`) | Thư viện lỗi khi chạy trên Windows. Job vẫn an toàn khi chạy nhiều instance vì mọi cập nhật đều có điều kiện trạng thái | | ☑ |

Đã đưa vào docs: mục 1–11 vào PLAN §3.3, mục 12 vào ARCHITECTURE §2.3.

---

## 5. Tham khảo

### 5.1 Bỏ qua khi đọc

| Bỏ qua | Lý do |
|---|---|
| `src/generated/` | Code Prisma tự sinh |
| `*.dto.ts` | Chỉ là khai báo kiểu và kiểm tra đầu vào; xem trên Swagger dễ hơn |
| `seed.ts` | Dữ liệu demo |
| `admin.controller.ts` | CRUD đơn giản |
| `libs/common` | Chỉ đọc khi muốn biết outbox, RabbitMQ chạy ra sao |

### 5.2 Chạy thử

- Swagger: flight `http://localhost:3002/docs`, booking `http://localhost:3003/docs`. Mỗi endpoint có ghi mã (B1, F3…) khớp với [API_ENDPOINTS.md](API_ENDPOINTS.md).
- Hướng dẫn chạy local và các lưu ý trên Windows: [HANDOFF.md](../HANDOFF.md), mục "Ghi chú chạy local".
- Chạy cả kịch bản E2E qua gateway: `npm run e2e` (Postman collection trong `postman/`, mở bằng Postman cũng được; nhớ điền `adminEmail`, `adminPassword`, `vnpHashSecret` vào environment).

### 5.3 Muốn đọc sâu hơn trong docs

| Câu hỏi | Đọc |
|---|---|
| Use case nào do service nào làm | ARCHITECTURE §2.4 |
| Vì sao dùng REST chỗ này, event chỗ kia | ARCHITECTURE §3.1 |
| Luồng hủy vé, check-in, hãng hủy chuyến chi tiết | ARCHITECTURE §4.3–4.5 (sequence diagram) |
| Danh sách endpoint và event | API_ENDPOINTS.md |
| Các bảng và quan hệ trong từng database | [ERD.md](ERD.md) |
