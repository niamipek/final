# Kiểm thử

Hệ thống được kiểm thử ở 6 mức, từ nhanh và hẹp đến chậm và rộng:

| Mức | Công cụ | Số lượng | Cần hệ thống đang chạy? | Lệnh |
|---|---|---|---|---|
| Unit test | Jest + ts-jest | 83 test / 6 service | Không (không cần DB, mock Prisma) | `npm test` |
| E2E API qua gateway | Postman + Newman | 59 request, 117 assertion / 10 folder | Có | `npm run e2e` |
| Kịch bản nghiệp vụ đặc biệt | Bash/Node trong `scripts/dev-tests` | 5 luồng | Có (chạy local) | `bash scripts/dev-tests/flowN.sh` |
| Kiểm thử thủ công tích hợp thật | Trình duyệt, VNPay sandbox, Gmail, Grafana | 3 kịch bản | Có (Docker + ngrok) | Xem mục 4 |
| Cô lập lỗi (tắt từng service) | `docker compose stop` + gọi API như UI | 3 tình huống | Có (Docker) | Xem mục 5 |
| Kiểm thử giao diện (thủ công) | Trình duyệt, FE tại :5173 hoặc :8080 | 54 bước / 6 nhóm | Có | Xem mục 6 |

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

## 5. Cô lập lỗi: tắt từng service (2026-11-30)

Mục đích: chứng minh một service chết thì chỉ chức năng phụ thuộc nó bị ảnh hưởng, phần còn lại vẫn chạy và tự hồi phục khi service sống lại. Cách làm: `docker compose stop <service>`, gọi qua gateway đúng các API mà FE gọi, rồi `docker compose start <service>`. Trước đó chạy một lượt khi mọi service còn sống để có số liệu đối chứng (mọi API 2xx).

| Service bị tắt | Chức năng lỗi | Chức năng vẫn chạy | Sau khi bật lại |
|---|---|---|---|
| notification-service (bất đồng bộ) | Không có. Tạo booking vẫn 201 | Toàn bộ | Event `booking.created` nằm chờ trong queue `notification.booking.created` (1 message, 0 consumer), bảng `notification_logs` đứng yên. Bật lại khoảng 6 giây thì message được xử lý, email gửi đi (SENT): **trễ nhưng không mất** |
| payment-service | Tạo URL VNPay, lịch sử giao dịch → 503 `SERVICE_UNAVAILABLE` (khoảng 4 giây) | Đăng nhập, hồ sơ, tìm chuyến, giữ chỗ, chuyến đi của tôi, chi tiết booking | Tạo URL VNPay thành công ngay |
| flight-service (đồng bộ) | Tìm chuyến, danh sách sân bay → 503 (khoảng 4 giây); giữ chỗ (booking gọi flight) → 503 sau khoảng 9,6 giây do thử lại | Đăng nhập, hồ sơ, chuyến đi của tôi, chi tiết booking, lịch sử giao dịch | Tìm chuyến và giữ chỗ chạy lại ngay. **Không có booking dở dang**: số dòng bảng `bookings` trước và sau đều là 36 |

Nhận xét:
- Nhánh **đồng bộ** (booking gọi flight để giữ chỗ) lỗi ngay khi phía được gọi chết, nhưng giao dịch không được ghi nên không để lại dữ liệu sai.
- Nhánh **bất đồng bộ** (event qua RabbitMQ) không làm người dùng thấy lỗi, công việc chỉ bị trễ lại cho tới khi consumer sống.

Từ lần chạy này FE được sửa thêm: lỗi 502/503/504 hiển thị bằng câu dễ hiểu ("Hệ thống chuyến bay đang bận hoặc tạm ngưng…") thay cho tên service nội bộ; trang chủ ghi "Chưa tải được giá" và có nút Thử lại khi không gọi được flight-service; bước Hành khách báo "Đang giữ chỗ…" trong lúc chờ.

## 6. Kiểm thử giao diện (thủ công)

Chạy trên http://localhost:5173 (`cd web && npm run dev`) hoặc http://localhost:8080 (Docker), đi theo thứ tự vì nhóm sau dùng dữ liệu của nhóm trước. Tài khoản admin lấy từ `ADMIN_EMAIL` / `ADMIN_PASSWORD` trong `.env`.

### A. Khách chưa đăng nhập

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| A1 | Mở `/` | Header "Final Airline"; ô tìm chuyến liền khối; bảng "Giá tốt theo chặng" có giá 5 chặng |
| A2 | Điểm đi = Điểm đến rồi bấm Tìm | Báo "Điểm đi và điểm đến phải khác nhau", không tìm |
| A3 | Bấm ⇄ | Điểm đi và điểm đến đổi chỗ |
| A4 | Ô Hành khách: tăng Em bé khi có 1 người lớn | Không vượt số người lớn; tổng tối đa 9 khách |
| A5 | Tìm SGN → HAN, 1 người lớn | Thanh bước ở bước 1; dải 7 ngày; danh sách chuyến |
| A6 | Bấm ngày khác trên dải ngày | Kết quả đổi theo ngày; ngày quá khứ bị khóa |
| A7 | Đổi sắp xếp, lọc hãng / giờ cất cánh / giá tối đa | Danh sách đổi đúng; URL giữ tham số lọc |
| A8 | Bấm ô giá một chuyến | Bảng so sánh gói: mỗi gói một cột, đủ hàng hành lý, đổi, hoàn, chọn chỗ |
| A9 | Chọn một gói | Cột được chọn nổi bật, nút "Đã chọn"; khung Tóm tắt cập nhật tổng tạm tính |
| A10 | Bấm Tiếp tục khi chưa đăng nhập | Chuyển sang `/login` |
| A11 | Mở `/abc` | Trang "Không tìm thấy trang" |

### B. Tài khoản

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| B1 | Đăng ký với mật khẩu chỉ có số | Báo lỗi mật khẩu phải có chữ và số |
| B2 | Đăng ký hợp lệ | Đăng nhập luôn, tên hiện trên header |
| B3 | Đăng nhập sai mật khẩu | Báo lỗi |
| B4 | Đăng nhập sai 6 lần trong 1 phút | Lần thứ 6 bị chặn (rate limit 5 lần/phút) |
| B5 | Quên mật khẩu → OTP → mật khẩu mới | Nhận OTP qua email; đăng nhập được bằng mật khẩu mới |
| B6 | `/profile`: sửa hồ sơ, đổi mật khẩu, thêm hành khách lưu sẵn | Lưu thành công, có thông báo |

### C. Đặt vé và thanh toán

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| C1 | Tìm khứ hồi, 2 người lớn + 1 em bé | Khối chuyến về chỉ hiện sau khi chọn chuyến đi |
| C2 | Chọn chuyến về cất cánh trước khi chuyến đi hạ cánh | Ô giá bị khóa |
| C3 | Chọn gói hai chiều → Tiếp tục | Bước 2 Hành khách có 3 khung theo loại khách |
| C4 | Em bé chọn người lớn đi kèm; người lớn chọn hành khách đã lưu | Thông tin tự điền |
| C5 | Bỏ trống giấy tờ của người lớn | Không cho gửi form |
| C6 | Điền đủ → Tiếp tục | Hiện "Đang giữ chỗ…"; sang bước 3 Dịch vụ, có đồng hồ giữ chỗ khoảng 15:00 |
| C7 | Thêm hành lý và suất ăn | Tổng tiền tăng đúng |
| C8 | Mã `GIAM10` | Áp mã, tổng giảm |
| C9 | Mã sai | Báo lỗi, tổng không đổi |
| C10 | Bước 4 Chọn chỗ | Sơ đồ có tiêu đề vùng ghế; ghế đã bán có dấu × |
| C11 | Chọn ghế cho từng khách | Ghế hiện số thứ tự khách; phí ghế cộng vào tóm tắt |
| C12 | Sang bước 5 Thanh toán | Bảng hành khách đúng ghế và dịch vụ |
| C13 | Chưa tick ô đồng ý | Nút Thanh toán bị khóa |
| C14 | Tick và Thanh toán | Chuyển sang VNPay sandbox |
| C15 | Trả bằng thẻ NCB test | Về trang kết quả "Thanh toán thành công", sau đó "Đã xác nhận" |
| C16 | Kiểm tra email | Có email xác nhận và vé điện tử kèm QR |
| C17 | Hủy giao dịch trên VNPay | Trang kết quả "không thành công", có nút Thanh toán lại |
| C18 | Không thanh toán quá 15 phút | Booking "Hết hạn", chỗ được nhả |

### D. Sau khi đặt

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| D1 | `/bookings` | Bảng có booking vừa trả tiền, trạng thái "Đã xác nhận" |
| D2 | Chi tiết → Vé điện tử | Vé có QR và số vé |
| D3 | Đăng xuất, `/lookup` bằng mã đặt chỗ + họ | Xem được, thông tin cá nhân bị che, không có nút đổi / hủy |
| D4 | Tra cứu sai họ | Báo không tìm thấy |
| D5 | Check-in (chuyến trong 24 giờ tới) | Có boarding pass kèm QR |
| D6 | Đổi chuyến | Báo giá chênh lệch + phí đổi; thanh toán xong giờ bay cập nhật |
| D7 | Hủy vé | Hiện số tiền hoàn; booking "Đã hủy" rồi "Đã hoàn tiền"; có email |

### E. Quản trị

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| E1 | Khách thường mở `/admin` | Bị chặn |
| E2 | Admin mở `/admin` | KPI, biểu đồ doanh thu, bảng theo tuyến, lấp đầy |
| E3 | Tạo chuyến, đặt giá; delay chuyến có khách | Chuyến mới tìm được; khách bị delay nhận email |
| E4 | Refund FAILED → Xử lý lại | Refund thành "Đã hoàn" |
| E5 | Khóa rồi mở tài khoản | Tài khoản bị khóa không đăng nhập được |
| E6 | Thêm voucher; xem nhật ký email | Voucher dùng được; nhật ký có email đã gửi |
| E7 | Hủy chuyến có khách | Booking đã trả tiền được hoàn 100%; không đặt mới được |

### F. Hiển thị

| ID | Bước | Kết quả mong đợi |
|---|---|---|
| F1 | Bề ngang 375px (F12 → Ctrl+Shift+M) | Không cuộn ngang; header thu thành "Menu" |
| F2 | Bảng gói giá trên mobile | Vuốt ngang được, cột nhãn đứng yên |
| F3 | Các bước đặt vé trên mobile | Tổng tiền thành thanh dính đáy, mở được chi tiết |
| F4 | Đi qua form bằng phím Tab | Viền focus thấy rõ |
| F5 | Toàn trang | Góc vuông hoặc bo tối đa 4px, không gradient, không icon trang trí |

