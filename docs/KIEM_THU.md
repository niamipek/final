# Kiểm thử

Hệ thống được kiểm thử ở 4 mức, từ nhanh và hẹp đến chậm và rộng:

| Mức | Công cụ | Số lượng | Cần hệ thống đang chạy? | Lệnh |
|---|---|---|---|---|
| Unit test | Jest + ts-jest | 83 test / 6 service | Không (không cần DB, mock Prisma) | `npm test` |
| E2E API qua gateway | Postman + Newman | 59 request, 117 assertion / 10 folder | Có | `npm run e2e` |
| Kịch bản nghiệp vụ đặc biệt | Bash/Node trong `scripts/dev-tests` | 5 luồng | Có (chạy local) | `bash scripts/dev-tests/flowN.sh` |
| Kiểm thử thủ công tích hợp thật | Trình duyệt, VNPay sandbox, Gmail, Grafana | 3 kịch bản | Có (Docker + ngrok) | Xem mục 4 |

Kết quả lần chạy gần nhất (2026-11-29): **83/83 unit test pass, 117/117 assertion E2E pass.**

## 1. Unit test

Unit test tập trung vào phần logic dễ sai nhất: tính tiền, quy tắc nghiệp vụ, chữ ký, xác thực. Các phần đó được viết thành hàm thuần (không phụ thuộc DB) nên test nhanh và ổn định.

| Service | File | Test | Nội dung chính |
|---|---|---|---|
| auth-service | [auth.service.spec.ts](../apps/auth-service/src/auth/auth.service.spec.ts) | 15 | Đăng ký (chuẩn hóa email, bcrypt, trùng email → 409); đăng nhập (JWT RS256 15 phút, sai mật khẩu và email không tồn tại cùng lỗi, tài khoản khóa → 403); refresh rotation (token cũ bị thu hồi, dùng lại → 401, 2 request đồng thời chỉ 1 thành công); logout; đổi mật khẩu thu hồi mọi phiên; OTP quên mật khẩu (chỉ lưu hash, dùng 1 lần, khóa sau 5 lần sai) |
| api-gateway | [routes.spec.ts](../apps/api-gateway/src/routes.spec.ts) | 18 | Định tuyến `/api/*` tới đúng service, `/internal/*` không public, nhận diện route admin, rate limit theo cửa sổ thời gian |
| booking-service | [rules.spec.ts](../apps/booking-service/src/rules.spec.ts) | 19 | Sinh PNR, tính tuổi, validate hành khách (INF đi kèm ADT…), hành trình, phí ghế, voucher, báo giá hoàn vé và đổi chuyến khớp ví dụ trong HUONG_DAN_DOC_CODE §3.7, §3.9 |
| flight-service | [pricing.spec.ts](../apps/flight-service/src/pricing.spec.ts) | 6 | Giá theo gói × hệ số loại khách + thuế/phí |
| payment-service | [vnpay.spec.ts](../apps/payment-service/src/vnpay.spec.ts) | 14 | Định dạng ngày GMT+7, chuỗi ký chuẩn, ký và kiểm chữ ký HMAC-SHA512, URL thanh toán, xử lý IPN, request hoàn tiền, chia tiền hoàn cho nhiều giao dịch |
| notification-service | [mailer.spec.ts](../apps/notification-service/src/notifications/mailer.spec.ts) | 11 | Không gửi email thật tới domain dành cho test (`.test`, `example.com`…) |

Chạy riêng một service: `npm test -w @fb/auth-service`.

## 2. E2E API (Postman/Newman)

Collection [postman/flight-booking.postman_collection.json](../postman/flight-booking.postman_collection.json) đi hết luồng chính như người dùng thật, **qua API Gateway** (hoặc qua nginx với `E2E_BASE_URL=http://localhost:8080`). Mọi response còn được kiểm tra chung: đúng format lỗi `{statusCode, errorCode, message}` và có header `X-Correlation-Id`.

| Folder | Request | Kiểm tra |
|---|---|---|
| 0. Gateway | 4 | API public, 404 cho route lạ, `/internal` bị ẩn, Swagger gộp |
| 1. Tài khoản | 8 | Đăng ký, trùng email → 409, sai mật khẩu → 401, refresh rotation, token cũ → 401, hồ sơ, hành khách lưu sẵn |
| 2. Tìm chuyến | 3 | Tìm chuyến, chi tiết, sơ đồ ghế |
| 3. Đặt vé | 7 | Tạo booking, chọn ghế, mua hành lý, voucher sai/đúng, danh sách booking, báo giá đổi chuyến |
| 4. Thanh toán VNPay | 10 | Tạo URL (gọi lại dùng URL cũ); IPN có ký HMAC thật: sai chữ ký → 97, sai số tiền → 04, thành công → 00, gửi lại → 02 (idempotent); chờ saga đưa booking sang CONFIRMED |
| 5. Vé, tra cứu, check-in | 5 | Vé điện tử, tra cứu PNR sai họ → 404, lookupToken che dữ liệu, check-in sớm → 409 |
| 6. Bảo mật gateway | 5 | Không token / token giả → 401, giả header `x-user-id` → 401, khách giả `x-user-role: ADMIN` → 403 |
| 7. Hủy và hoàn tiền | 3 | Xem trước tiền hoàn, hủy, hủy lần 2 → 409 |
| 8. Admin | 11 | Đăng nhập admin và các API quản trị, báo cáo |
| 9. Rate limit | 1 | Đăng nhập dồn dập → 429 |

Collection được sinh từ [postman/build-collection.js](../postman/build-collection.js) (`npm run e2e:build`), nên sửa test ở file JS rồi sinh lại, không sửa tay file JSON. Có thể import collection + [environment](../postman/local.postman_environment.json) vào Postman để chạy từng request.

Lưu ý: đăng nhập bị giới hạn 5 lần/phút, nên hai lần chạy liền nhau cần cách nhau khoảng 1 phút.

## 3. Kịch bản nghiệp vụ đặc biệt

Các tình huống khó tái hiện bằng Postman, chạy bằng script trong [scripts/dev-tests](../scripts/dev-tests) (Git Bash, gọi thẳng vào service chạy local):

| Script | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `flow1.sh` | Booking khứ hồi, ghế EXIT, phí ghế, dịch vụ, voucher, xuất vé, đổi chuyến | Tiền khớp quy tắc PLAN §3.3; đổi chuyến mất ghế, check-in và vé cũ |
| `flow2.sh` | Check-in, tra cứu PNR, hủy và hoàn, voucher hết lượt, booking quá hạn | Job chuyển EXPIRED, voucher được trả lượt, flight nhả chỗ (qua event) |
| `flow3.sh` | Hãng delay rồi hủy chuyến | Booking cập nhật giờ, gửi email; hủy chuyến thì hoàn 100% |
| `flow4.sh`, `flow4b.sh`, `flow4c.sh` | VNPay giả lập: IPN 97/01/04/02/00; hoàn tiền FAILED rồi admin xử lý lại; trả tiền đổi chuyến | Payment và booking đổi trạng thái đúng qua saga |
| `flow5.sh` | Mọi thứ qua gateway: JWT, chống giả header, RBAC, rate limit | Tiền thân của bộ Postman ở mục 2 |

Ngoài ra khi phát triển flight-service đã chạy 20 request đồng thời tranh 3 chỗ cuối: đúng 3 thành công, không bán vượt (UPDATE có điều kiện).

## 4. Kiểm thử thủ công với dịch vụ thật

| Kịch bản | Kết quả đã ghi nhận |
|---|---|
| Thanh toán thật trên VNPay sandbox (thẻ NCB test) | VNPay gọi IPN qua ngrok, payment SUCCESS, booking CONFIRMED, xuất vé |
| Email thật qua Gmail SMTP | Nhận đủ 4 email: tạo booking, xác nhận (kèm QR), hủy, hoàn tiền |
| Tắt `flight-service` khi hệ thống đang chạy | Gateway trả 503 `SERVICE_UNAVAILABLE` (không treo); Grafana báo DOWN sau ~20s; alert ServiceDown FIRING sau ~90s; bật lại thì tự hồi phục |
