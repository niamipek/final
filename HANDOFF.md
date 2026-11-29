# Bàn giao tiến độ (2026-11-28)

> Hạn nộp khoảng 2026-12-04. Đặc tả gốc: docs/PLAN.md, docs/USE_CASES.md, docs/API_ENDPOINTS.md, docs/ARCHITECTURE.md.
> **Toàn bộ code chưa commit.** Commit không thêm dòng Co-Authored-By của Claude.

## Đã xong

### Hạ tầng và thư viện dùng chung
- Monorepo npm workspaces: `libs/common` (@fb/common) và `apps/*`, cùng `tsconfig.base.json`, `.env.example`, `.env` (secret ngẫu nhiên, đã gitignore) và `scripts/gen-keys.js` (cặp khóa RS256 đã sinh trong `keys/`).
- `docker-compose.yml` (full stack) và `docker-compose.dev.yml` (chỉ hạ tầng; cổng DB 5433–5437, redis 6380, rabbit 5673). Hạ tầng dev đang chạy.
- `libs/common` gồm:
  - error filter và AppException;
  - CoreModule với /health, /metrics, correlation-id;
  - RabbitService (retry 1s/2s/4s, DLQ);
  - outbox + OutboxRelay (SKIP LOCKED), claimEvent;
  - InternalHttpClient (timeout 3s, retry);
  - guard (AdminGuard, InternalKeyGuard, CurrentUser);
  - kiểu dữ liệu event;
  - `scheduleEvery` (job dùng setInterval, thay cho @nestjs/schedule).
- `scripts/run.js`: launcher chuẩn hóa ổ đĩa `e:` thành `E:`. Nếu không qua nó, trên Windows Node nạp trùng module, gây lỗi DI và làm `@Type` không chạy. Mọi app chạy bằng `npm start` hoặc `node ../../scripts/run.js dist/main.js`.

### Các service
- **auth-service**: xong A1–A15, đã test. Có seed admin từ ADMIN_EMAIL/ADMIN_PASSWORD trong .env.
- **flight-service**: xong F1–F20 và FI1–FI6, đã test.
  - Đã kiểm: seed demo (10 sân bay, 3 hãng, 21 ngày chuyến bay), tìm kiếm, giữ chỗ all-or-nothing, race 20 request tranh 3 chỗ (đúng 3 thành công), giữ ghế, auto-assign.
  - Consumer: booking.confirmed / expired / cancelled / changed.
  - Job: nhả hold quá hạn, đánh dấu DEPARTED.
- **booking-service**: code xong B1–B18 và BI1–BI2; consumer payment.* và flight.*; job hết hạn / hoàn tất / nhắc check-in; seed voucher GIAM10, GIAM50K, MOTLAN.
  - Đã test pass:
    - tạo booking khứ hồi;
    - ghế EXIT, phí ghế, dịch vụ bổ trợ, voucher;
    - BI1, xác nhận và xuất vé;
    - từ chối thanh toán trùng;
    - báo giá hoàn, đổi chuyến cùng BI2, check-in qua lookup token;
    - hủy, sau đó REFUNDED;
    - voucher hết lượt.
  - Đã chạy lại trên bản build mới (2026-11-27) và pass:
    - luồng 2;
    - job hết hạn (booking thành EXPIRED, voucher được trả lượt, flight nhả chỗ);
    - hãng delay (cập nhật giờ, phát `schedule_changed`);
    - hãng hủy chuyến (booking đã trả tiền hoàn 100% gồm phí ghế, booking chưa trả bị hủy với số hoàn 0; không đặt mới được trên chuyến đã hủy).
  - Script test nằm trong `scripts/dev-tests/` (xem README trong đó).
- **payment-service**: xong P1–P9 (2026-11-27), đã test bằng VNPay giả lập (`scripts/dev-tests/vnp.js` ký IPN bằng secret trong .env):
  - P1 tạo URL (số tiền lấy từ BI1/BI2), gọi lại trả URL cũ, tổng tiền đổi thì tạo URL mới và hủy URL cũ; khóa theo booking.
  - IPN: 97 sai chữ ký, 01 không thấy, 04 sai tiền, 02 trùng, 00 thành công; outbox payment.succeeded / failed.
  - Thanh toán trễ → booking từ chối → refund đúng giao dịch đó (đánh dấu `rejectedAt`).
  - Hoàn tiền chia cho nhiều giao dịch (vé + đổi chuyến), phát `payment.refunded` một lần khi đủ. Mode `api` gọi VNPay refund, `record` chỉ ghi nhận; lỗi → FAILED, admin P8 xử lý lại.
  - Thanh toán đổi chuyến (P1 với changeId) chạy end-to-end. P9 doanh thu theo ngày/tháng.
- **notification-service**: xong. Nghe 8 event booking.* và auth.password_reset_requested; template HTML có QR (ảnh inline cid); chống gửi trùng bằng `dedupe_key`; job gửi lại lỗi tối đa 3 lần; N1, N2. Chưa có SMTP thì lưu file .eml vào `%TEMP%/flight-booking-mail`. OTP không lưu vào log. Xem thử mọi email: `node scripts/dev-tests/preview-emails.js`.
- **api-gateway**: xong. Proxy theo API_ENDPOINTS §2, JWT RS256, xóa x-user-* / x-internal-key giả, RBAC /api/admin, rate limit (100/5/10 mỗi phút, có Retry-After), /internal bị chặn, Swagger gộp tại /docs (dropdown từng service). Test `scripts/dev-tests/flow5.sh` pass hết.
- **Chạy bằng Docker (2026-11-28)**: `docker compose --profile public up -d` lên đủ 17 container healthy: web :8080, gateway :3000, Prometheus :9090, Grafana :3100, ngrok (domain `sizzling-improving-vowel.ngrok-free.dev`, image ngrok 3.38.0 vì tài khoản yêu cầu agent ≥ 3.30). Build image bằng `docker build -f apps/<svc>/Dockerfile -t final-<svc> .` từng cái một (compose bake đòi quyền fs.read và COMPOSE_BAKE=false không còn tác dụng). Dữ liệu Docker Desktop đã chuyển sang `E:DockerDesktop`.
- **Jest**: 57 test pass (booking rules 19, flight pricing 6, VNPay 14, gateway routes 18). Chạy `npm test` ở thư mục gốc.
- Tài liệu cho nhóm: `docs/HUONG_DAN_DOC_CODE.md` (cách đọc code, quy tắc nghiệp vụ có ví dụ, 12 điểm tự quyết định **đã được nhóm duyệt** 2026-11-28 và đã đưa vào PLAN §3.3).
- **ERD**: `docs/ERD.md` sinh từ 5 Prisma schema bằng `npm run erd` (sơ đồ mermaid từng database, bảng dùng chung, tham chiếu giữa các service). Đã render thử, cả 7 sơ đồ hợp lệ.
- **Postman + Newman** (chạy trên Docker stack: 132/132 assert pass): `postman/flight-booking.postman_collection.json` 57 request, 10 thư mục (gateway, tài khoản, tìm chuyến, đặt vé, thanh toán VNPay giả lập, tra cứu/check-in, bảo mật, hủy/hoàn, admin, rate limit). Sửa kịch bản ở `postman/build-collection.js` rồi `npm run e2e:build`. Chạy: `npm run e2e` (`scripts/e2e.js` đọc tài khoản admin và VNPAY_HASH_SECRET từ .env, không ghi ra file). Đã kiểm: cú pháp 66 script, phần ký IPN cho ra đúng chữ ký của payment-service.

- **Tài khoản thật (2026-11-28)**, chỉ lưu trong .env: ngrok (authtoken + domain), Gmail SMTP (App Password "flight-booking"; tài khoản đã bật xác minh 2 bước), VNPay sandbox (TMN `7Y87QWFB`, domain sandbox mới `sandbox.vnpaytest.vn`). Đã thử end-to-end: booking NTXZPR thanh toán thẻ NCB test trên sandbox → VNPay gọi IPN qua ngrok (trễ khoảng 4 phút sau khi trả tiền) → CONFIRMED, xuất vé → 2 email gửi thật qua Gmail. Hủy booking đó: API refund của VNPay sandbox trả **HTTP 500 (trang HTML lỗi)**, querydr trả `99 Unexpected error` dù request đúng tài liệu, nên lỗi ở phía sandbox. Refund được đánh dấu FAILED đúng thiết kế; chuyển `VNPAY_REFUND_MODE=record` rồi admin P8 retry → PROCESSED, booking REFUNDED, thêm 2 email (cancelled, refunded).

## Còn phải làm
1. **FE React**: đã dựng đủ 17 màn trong `web/` (2026-11-29), build và chạy qua nginx :8080. Đã typecheck, build và kiểm tra HTTP mọi route; **chưa bấm thử từng màn trên trình duyệt**. Danh sách đường dẫn ở README mục "Giao diện web".
   - 2026-11-29: restyle theo skill `airline-booking-design` (brand "Final Airline", theme navy, token trong `web/src/tokens.css` và `web/tailwind.config.js`). `check_design.py` báo 0 ERROR / 0 WARN; typecheck và build pass. Luồng đặt vé theo thứ tự Chọn chuyến bay → Hành khách → Dịch vụ → Chọn chỗ → Thanh toán. Chưa kiểm tra bằng mắt trên trình duyệt (Chrome extension chưa kết nối). Seed backend vẫn giữ tên hãng thật (nhóm quyết định không đổi).
2. **Commit và push** (không thêm dòng Co-Authored-By).

## Ghi chú chạy local
- Bật hạ tầng dev (file dev chỉ là file ghi đè, phải đi kèm file gốc): `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d auth-db flight-db booking-db payment-db notification-db redis rabbitmq`.
- Mỗi app có `.env.dev` và `.env` (DATABASE_URL), đã gitignore. Migrate bằng `npx prisma migrate dev` trong thư mục app.
- booking có migration init, trong đó có `ticket_no_seq`.
- Script test: `scripts/dev-tests/` (flow1–5, pub.js giả lập event, vnp.js giả lập VNPay).
- Chạy đủ 6 service local: mỗi app `node ../../scripts/run.js dist/main.js` (gateway :3000).
- Khi test bằng curl trên Windows, gửi body tiếng Việt bằng `--data-binary @file`, không truyền qua tham số `-d`.
- Dừng service: kill đúng tiến trình node, vì dừng npm không tắt tiến trình node con.
