# Script test thủ công khi dev (chạy bằng Git Bash)

Yêu cầu: hạ tầng dev đang chạy, flight-service (3002) và booking-service (3003) đang chạy local.

| Script | Kiểm tra |
|---|---|
| `flow1.sh` | Tạo booking khứ hồi, quy tắc ghế EXIT, phí ghế, dịch vụ, voucher, BI1, giả lập `payment.succeeded`, xuất vé, đổi chuyến |
| `flow2.sh` | Check-in, tra cứu PNR (lookup token, che dữ liệu), hủy và hoàn, voucher hết lượt, chuẩn bị booking quá hạn |
| `flow3.sh` | Admin delay rồi hủy chuyến (F14): booking cập nhật giờ, hủy và hoàn 100% |
| `pub.js` | `node pub.js <event-type> '<json data>'`: publish event giả lập lên RabbitMQ thay cho payment-service khi payment chưa có |

Các script ghi ID booking vào `$TEMP/last.env` để script sau dùng lại. Sẽ thay bằng Postman/Newman ở bước test chính thức.
