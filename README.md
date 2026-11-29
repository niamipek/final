# Flight Booking - Hệ thống đặt vé máy bay theo kiến trúc Microservices

Đồ án Final môn Kiến trúc hướng dịch vụ. Hệ thống cho phép:
- tìm chuyến bay, đặt vé một chiều hoặc khứ hồi (người lớn, trẻ em, em bé), chọn ghế và dịch vụ bổ trợ, áp mã giảm giá;
- thanh toán qua **VNPay sandbox**, nhận vé điện tử và email qua **Gmail SMTP**;
- check-in, đổi chuyến, hủy vé, hoàn tiền;
- quản trị chuyến bay, giá và booking (vai trò admin).

## Kiến trúc

```
Internet ──ngrok──► web (nginx :8080) ──/api──► api-gateway (:3000) ──REST──► auth / flight / booking / payment / notification
                                                                           │
                                     RabbitMQ (event, saga choreography) ◄─┘   mỗi service một PostgreSQL riêng
```

| Service | Trách nhiệm | Lưu trữ |
|---|---|---|
| api-gateway | Định tuyến, xác thực JWT (RS256), phân quyền, rate limit, correlation-id, gộp Swagger | - |
| auth-service | Đăng ký, đăng nhập, refresh token (rotation), hồ sơ, quản lý user | auth-db |
| flight-service | Sân bay, hãng, chuyến bay, giá, tồn chỗ, sơ đồ ghế, dịch vụ bổ trợ | flight-db, Redis (cache tìm kiếm) |
| booking-service | Đặt vé, PNR, vé điện tử, check-in, đổi/hủy, voucher; giữ trạng thái saga | booking-db |
| payment-service | Thanh toán VNPay (tạo URL, IPN, return), hoàn tiền | payment-db |
| notification-service | Gửi email theo event (kèm QR), retry khi lỗi | notification-db |

Giao tiếp:
- **Đồng bộ:** REST nội bộ `/internal/*`, xác thực bằng `X-Internal-Key`, timeout 3s, chỉ retry lời gọi idempotent.
- **Bất đồng bộ:** RabbitMQ qua transactional outbox. Consumer idempotent (bảng `processed_events`); lỗi thì retry 1s/2s/4s rồi chuyển vào DLQ.

Chi tiết trong [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Chạy bằng Docker (khuyến nghị)

Yêu cầu: Docker Desktop (Compose v2) và Node.js ≥ 20.

```bash
# 1. Tạo file cấu hình rồi sửa các giá trị change-me (xem bảng biến bên dưới)
cp .env.example .env

# 2. Sinh cặp khóa JWT RS256 vào keys/ (thư mục này không commit)
node scripts/gen-keys.js

# 3. Build và chạy toàn bộ hệ thống (lần đầu mất vài phút)
docker compose up -d --build

# 4. (Tùy chọn) Public ra Internet qua ngrok: cần NGROK_AUTHTOKEN và NGROK_DOMAIN trong .env
docker compose --profile public up -d
```

Kiểm tra bằng `docker compose ps`: mọi container phải ở trạng thái `healthy` hoặc `running`.

- Lần chạy đầu, mỗi service tự chạy migration (`prisma migrate deploy`) và seed dữ liệu demo nếu DB rỗng:
  - 10 sân bay, 3 hãng, chuyến bay trong 21 ngày tới;
  - voucher `GIAM10`, `GIAM50K`, `MOTLAN`;
  - tài khoản admin lấy từ `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
- Tắt seed bằng `SEED_DEMO_DATA=false`.
- Dừng hệ thống: `docker compose down`. Xóa luôn dữ liệu: thêm `-v`.

### Địa chỉ sau khi chạy

| Thành phần | URL |
|---|---|
| Web (FE + proxy `/api`) | http://localhost:8080 |
| API Gateway | http://localhost:3000/api |
| Swagger (gộp tất cả service) | http://localhost:3000/docs |
| Grafana (user `admin`, mật khẩu `GRAFANA_ADMIN_PASSWORD`) | http://localhost:3100 |
| Prometheus | http://localhost:9090 |
| RabbitMQ Management | http://localhost:15672 |
| ngrok inspector (khi bật profile `public`) | http://localhost:4040 |
| Public URL | `https://<NGROK_DOMAIN>` |

### Biến môi trường chính (`.env`)

| Nhóm | Biến | Ghi chú |
|---|---|---|
| Bí mật nội bộ | `INTERNAL_API_KEY`, `LOOKUP_TOKEN_SECRET`, `POSTGRES_PASSWORD`, `RABBITMQ_PASS`, `GRAFANA_ADMIN_PASSWORD` | Đặt chuỗi ngẫu nhiên |
| Admin seed | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | **Đổi mật khẩu trước khi public qua ngrok** |
| ngrok | `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`, `PUBLIC_BASE_URL` | Domain tĩnh miễn phí của ngrok |
| VNPay sandbox | `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_REFUND_MODE`, `VNPAY_RETURN_URL` | Đăng ký tại https://sandbox.vnpaytest.vn/devreg/. Khai báo IPN URL là `https://<NGROK_DOMAIN>/api/payments/vnpay/ipn` |
| Gmail SMTP | `SMTP_USER`, `SMTP_PASS` | `SMTP_PASS` là App Password (cần bật xác thực 2 bước). Để trống thì email được ghi ra file `.eml` thay vì gửi |

Hệ thống vẫn chạy được khi chưa có tài khoản VNPay hoặc Gmail. Thanh toán thật chỉ cần thêm VNPay và ngrok để IPN về được.

### Thẻ test VNPay sandbox

| Ngân hàng | Số thẻ | Chủ thẻ | Ngày phát hành | OTP |
|---|---|---|---|---|
| NCB | 9704198526191432198 | NGUYEN VAN A | 07/15 | 123456 |

## Giao diện web (React)

FE nằm trong `web/` (Vite + React + TypeScript + Tailwind + TanStack Query). Khi chạy Docker, nginx phục vụ bản build tại http://localhost:8080 (hoặc `https://<NGROK_DOMAIN>`).

Chạy FE ở chế độ dev (tự reload khi sửa code; backend vẫn chạy bằng Docker):

```bash
cd web && npm install && npm run dev     # http://localhost:5173, /api được proxy sang gateway :3000
```

| # | Màn | Đường dẫn | Ai dùng |
|---|---|---|---|
| 1 | Tìm chuyến, lọc, chọn gói giá | `/` | Mọi người |
| 2 | Đăng nhập / đăng ký / quên mật khẩu (OTP) | `/login` | Mọi người |
| 3 | Nhập hành khách, giữ chỗ | `/book?...` (mở từ màn 1) | Khách đã đăng nhập |
| 4–5 | Chọn ghế → dịch vụ + voucher → thanh toán VNPay | `/bookings/:id/checkout` | Chủ booking |
| 6 | Kết quả thanh toán | `/payment/result` (VNPay chuyển về) | Mọi người |
| 7 | Đặt chỗ của tôi | `/bookings` | Khách đã đăng nhập |
| 8 | Chi tiết booking: vé, hủy/hoàn, check-in, boarding pass, đổi chuyến | `/bookings/:id` | Chủ booking hoặc khách tra cứu |
| 9 | Tra cứu PNR + họ | `/lookup` | Mọi người |
| 10 | Hồ sơ, đổi mật khẩu, hành khách lưu sẵn, lịch sử giao dịch | `/profile` | Khách đã đăng nhập |
| 11 | Trang 404 | đường dẫn bất kỳ không tồn tại | Mọi người |
| 12 | Tổng quan, báo cáo doanh thu / lấp đầy | `/admin` | Admin |
| 13 | Chuyến bay: tạo, sửa, đặt giá, delay / hủy | `/admin/flights` | Admin |
| 14 | Booking | `/admin/bookings` | Admin |
| 15 | Thanh toán và hoàn tiền (xử lý lại hoàn lỗi) | `/admin/payments` | Admin |
| 16 | Người dùng: khóa / mở, đổi role | `/admin/users` | Admin |
| 17 | Danh mục: sân bay, hãng, máy bay, gói giá, dịch vụ, voucher, nhật ký email | `/admin/catalog` | Admin |

## Kiểm thử

```bash
npm ci                 # cài dependency cho monorepo (một lần)
npm test               # 83 unit test (Jest) của 6 service, không cần DB
npm run e2e            # Postman/Newman E2E qua gateway (cần hệ thống đang chạy)
```

- Collection: [postman/flight-booking.postman_collection.json](postman/flight-booking.postman_collection.json), sinh lại bằng `npm run e2e:build`.
- Bộ E2E có 57 request, 10 folder: gateway, auth, tìm chuyến, đặt vé, thanh toán (IPN giả lập có ký HMAC), tra cứu và check-in, bảo mật, hủy/hoàn, admin, rate limit.
- Chạy qua nginx: `E2E_BASE_URL=http://localhost:8080 npm run e2e`.
- Đăng nhập bị giới hạn 5 lần/phút, nên hai lần chạy liền nhau cần cách nhau khoảng 1 phút.
- Chi tiết từng loại test và kết quả: [docs/KIEM_THU.md](docs/KIEM_THU.md).

## Giám sát

- Mỗi service expose `/metrics`: HTTP request và latency, event RabbitMQ, lời gọi nội bộ, outbox, metric nghiệp vụ.
- Prometheus scrape theo [infra/prometheus](infra/prometheus) và có cảnh báo (alert rules).
- Grafana tự nạp datasource và dashboard khi khởi động.

## Chạy từng service khi phát triển (không dùng Docker cho service)

```bash
npm ci && npm run build
npm run infra:up                           # chỉ bật DB, Redis, RabbitMQ (cổng 5433–5437, 6380, 5673)
cd apps/auth-service && npm start          # tương tự cho các service khác
```

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [docs/USE_CASES.md](docs/USE_CASES.md) | Sơ đồ và đặc tả use case theo tác nhân |
| [docs/ERD.md](docs/ERD.md) | ERD từng service (sinh từ `schema.prisma` bằng `npm run erd`) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc, giao tiếp, saga, bảo mật, triển khai |
| [docs/API_ENDPOINTS.md](docs/API_ENDPOINTS.md), [docs/REST_API.xlsx](docs/REST_API.xlsx) | Danh sách REST API (public và internal) |
| [docs/HUONG_DAN_GIAM_SAT.md](docs/HUONG_DAN_GIAM_SAT.md) | Hướng dẫn từng bước kiểm tra Prometheus và Grafana |
| [docs/KIEM_THU.md](docs/KIEM_THU.md) | Chiến lược và kết quả kiểm thử (unit, E2E, kịch bản, thủ công) |
| [docs/PLAN.md](docs/PLAN.md) | Kế hoạch, phạm vi, quy tắc nghiệp vụ |
| [docs/HUONG_DAN_DOC_CODE.md](docs/HUONG_DAN_DOC_CODE.md) | Hướng dẫn đọc code và các luồng chính |

## Cấu trúc thư mục

```
apps/            6 service NestJS (mỗi service có prisma/schema.prisma và Dockerfile riêng)
libs/common/     @fb/common: error filter, health/metrics, RabbitMQ, outbox, HTTP nội bộ, guard
web/             nginx: phục vụ FE, proxy /api tới gateway
infra/           cấu hình Prometheus, Grafana
postman/         collection và environment E2E
scripts/         sinh khóa JWT, ERD, chạy E2E
docs/            tài liệu thiết kế
```
