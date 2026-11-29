# Hướng dẫn kiểm tra Prometheus và Grafana (cho người mới)

Hướng dẫn này dành cho người chưa đọc lý thuyết. Đọc mục 1 trong 2 phút, sau đó làm lần lượt các bước, mỗi bước chỉ cần trình duyệt.

Yêu cầu: hệ thống đang chạy (`docker compose up -d`, `docker compose ps` thấy các container healthy).

## 1. Hiểu trong 2 phút

Hình dung hệ thống là một nhà máy:

| Thành phần | Ví dụ đời thường | Trong hệ thống |
|---|---|---|
| **Metrics** | Đồng hồ điện, đồng hồ nước gắn ở mỗi máy | Mỗi service tự đếm: bao nhiêu request, bao nhiêu lỗi, mất bao lâu, bao nhiêu booking… và công bố ở địa chỉ `/metrics` |
| **Prometheus** | Người đi ghi số đồng hồ mỗi 15 giây và ghi vào sổ kèm giờ | Cứ 15 giây Prometheus tự gọi `/metrics` của 6 service (gọi là *scrape*, kiểu **pull**: Prometheus đi lấy, service không phải gửi) và lưu lại theo thời gian |
| **Grafana** | Bảng điều khiển có biểu đồ treo trong phòng giám đốc | Đọc dữ liệu trong Prometheus và vẽ thành dashboard. Grafana **không tự đo gì**, chỉ hiển thị |

Luồng dữ liệu:

```
Bạn bấm trên web → nginx → api-gateway → service ──(tự đếm)──► /metrics
                                                                  ▲ mỗi 15s
                                                             Prometheus (lưu)
                                                                  ▲ truy vấn
                                                             Grafana (vẽ biểu đồ)
```

Ba loại số đo bạn sẽ gặp:
- **Counter (bộ đếm):** chỉ tăng, ví dụ tổng số request từ lúc service bật. Tên thường kết thúc bằng `_total`.
- **Gauge (đồng hồ):** tăng giảm tùy lúc, ví dụ RAM đang dùng, số message đang chờ.
- **Histogram:** đếm theo khoảng thời gian phản hồi, dùng để tính **p95**: 95% request nhanh hơn con số này.

Vì counter chỉ tăng mãi, ta thường xem **tốc độ tăng**: `rate(x[1m])` nghĩa là "trung bình mỗi giây tăng bao nhiêu trong 1 phút gần nhất", tức request/giây.

## 2. Bước 1: xem số liệu thô mà service công bố

1. Mở http://localhost:3000/metrics (metrics của api-gateway). Đây là trang chữ dài, mỗi dòng là một con số.
2. Nhấn `Ctrl+F`, tìm `gateway_requests_total`. Bạn sẽ thấy các dòng như:
   ```
   gateway_requests_total{service="flight-service",status_code="200"} 20
   ```
   Đọc là: gateway đã chuyển **20** request tới **flight-service** và nhận về mã **200** (thành công).

**Thử tương tác:**
1. Mở tab mới, vào http://localhost:8080/api/airports (danh sách sân bay, đi qua nginx → gateway → flight-service).
2. Nhấn `F5` khoảng 10 lần.
3. Quay lại tab `/metrics`, `F5`, tìm lại dòng trên: con số tăng thêm khoảng 10.

Vậy là bạn đã thấy: **mỗi thao tác trên web làm bộ đếm trong service tăng lên.**

Các service khác có `/metrics` riêng nhưng không mở ra ngoài; Prometheus vào được vì nằm cùng mạng Docker.

## 3. Bước 2: Prometheus đang thu thập được không

### 3.1 Xem danh sách nơi Prometheus đi lấy số

1. Mở http://localhost:9090/targets.
2. Phải thấy 8 dòng, cột **State** đều là **UP** màu xanh: 6 service, `rabbitmq`, `prometheus`.
3. Cột **Last Scrape** cho biết lần lấy số gần nhất (luôn dưới 15 giây trước).

Một dòng **DOWN** nghĩa là Prometheus không gọi được service đó (service chết hoặc treo).

### 3.2 Tự truy vấn số liệu

Mở http://localhost:9090/graph (trang **Query**). Dán từng câu dưới đây vào ô truy vấn, bấm **Execute**:

| Gõ câu này | Xem ở tab | Ý nghĩa |
|---|---|---|
| `up` | Table | 1 = service sống, 0 = chết |
| `gateway_requests_total` | Table | Tổng request qua gateway, tách theo service và mã HTTP |
| `sum by (service) (rate(gateway_requests_total[1m]))` | Graph | Request/giây tới từng service, vẽ theo thời gian |
| `auth_logins_total` | Table | Số lần đăng nhập theo kết quả: `ok`, `invalid` (sai mật khẩu), `locked` |
| `booking_status_transitions_total` | Table | Số lần booking chuyển trạng thái (`to="CONFIRMED"`, `to="CANCELLED"`…) |
| `histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))` | Graph | Thời gian phản hồi p95 của từng service (đơn vị giây) |

**Thử tương tác với đăng nhập:**
1. Mở http://localhost:3000/docs, góc trên chọn **auth-service**.
2. Mở `POST /api/auth/login`, bấm **Try it out**, nhập một email bất kỳ với mật khẩu sai, bấm **Execute**: nhận lỗi 401.
3. Làm 2–3 lần (tối đa 5 lần/phút, quá thì bị chặn 429, cũng là một metric).
4. Chờ 15 giây, quay lại Prometheus chạy `auth_logins_total`: dòng `result="invalid"` tăng đúng số lần bạn nhập sai.

## 4. Bước 3: xem trên Grafana

### 4.1 Mở dashboard

1. Mở http://localhost:3100, đăng nhập user `admin`, mật khẩu là giá trị `GRAFANA_ADMIN_PASSWORD` trong file `.env` (phần sau dấu `=`).
2. Menu trái → **Dashboards** → thư mục **Flight Booking** → **Flight Booking · Tổng quan**.
3. Góc trên phải:
   - bấm chọn khoảng thời gian → **Last 15 minutes**;
   - bấm mũi tên cạnh nút refresh → chọn **10s** (tự làm mới mỗi 10 giây).

### 4.2 Đọc dashboard

| Nhóm | Panel | Nhìn vào đâu |
|---|---|---|
| Tình trạng hệ thống | Service | 6 ô xanh **UP**. Ô đỏ **DOWN** là service đó chết |
| | Request/giây qua Gateway | Lưu lượng hiện tại. Bằng 0 khi không ai dùng là bình thường |
| | Tỉ lệ lỗi 5xx | Nên là 0%. Lỗi 5xx là lỗi phía server |
| | Message trong DLQ | Nên là 0. Lớn hơn 0 là có event xử lý thất bại 4 lần liền |
| HTTP | Request/giây theo service đích | Mỗi đường một màu là một service |
| | Thời gian phản hồi p95 | Càng thấp càng tốt; dưới 1 giây là ổn |
| | Request bị Gateway chặn | 401 (chưa đăng nhập), 403 (không đủ quyền), 429 (quá nhanh) |
| Nghiệp vụ | Booking, thanh toán, IPN, hoàn tiền, email | Số sự kiện nghiệp vụ mỗi giờ |
| Giao tiếp giữa service | REST nội bộ, message trong queue | Service gọi nhau bao nhiêu, có lỗi không |
| Tài nguyên Node.js | RAM, event loop lag | Service có bị quá tải không |

Rê chuột lên biểu đồ để xem số chính xác tại từng thời điểm. Bấm vào tên trong chú thích để chỉ hiện một đường.

### 4.3 Thử tương tác và xem biểu đồ thay đổi

| Bạn làm | Chờ ~30 giây, panel thay đổi |
|---|---|
| Vào http://localhost:8080/api/airports, `F5` liên tục 30 lần | **Request/giây qua Gateway** tăng; đường **flight-service** trong "Request/giây theo service đích" nhô lên |
| Vào http://localhost:8080/api/bookings/me (chưa đăng nhập → 401) vài lần | **Request bị Gateway chặn**: xuất hiện `unauthorized` |
| Đăng nhập sai liên tục 6 lần trong Swagger | **Request bị Gateway chặn**: xuất hiện `rate_limited` |
| Chạy `npm run e2e` trong terminal (giả lập người dùng đặt vé, trả tiền, hủy vé) | Hầu hết panel đều có dữ liệu: booking chuyển trạng thái, thanh toán, IPN, email, REST nội bộ |

Khi FE React xong, mọi thao tác trên giao diện cũng đi qua `/api` → gateway, nên dashboard sẽ phản ánh đúng như trên.

### 4.4 Xem câu truy vấn đằng sau một panel

Rê chuột vào tiêu đề panel → bấm dấu `⋮` → **Edit** (hoặc phím `e`). Ô phía dưới là câu truy vấn PromQL. Đó chính là những câu bạn đã gõ ở mục 3.2: Grafana chỉ gửi câu này tới Prometheus rồi vẽ kết quả. Thoát bằng **Discard** / **Back to dashboard**, đừng bấm Save.

## 5. Bước 4: giám sát phát hiện sự cố

1. Mở sẵn 2 tab: dashboard Grafana và http://localhost:9090/alerts.
2. Trong terminal chạy: `docker stop final-flight-service-1`
3. Quan sát:

   | Thời gian | Hiện tượng |
   |---|---|
   | ~20 giây | Grafana: ô **flight-service** chuyển **DOWN** màu đỏ. Vào http://localhost:8080/api/airports thấy lỗi 503 tiếng Việt |
   | ~30 giây | Trang alerts: **ServiceDown** chuyển **Pending** (đang chờ đủ 1 phút cho chắc, tránh báo nhầm) |
   | ~90 giây | **ServiceDown** chuyển **Firing** (đang báo động) |

4. Bật lại: `docker start final-flight-service-1`. Khoảng 30 giây sau mọi thứ xanh trở lại, alert tự tắt.

Danh sách 9 alert xem ở http://localhost:9090/alerts hoặc file [infra/prometheus/alerts.yml](../infra/prometheus/alerts.yml).

## 6. Câu hỏi hay gặp khi bảo vệ

| Câu hỏi | Trả lời gợi ý |
|---|---|
| Metrics lấy từ đâu? | Mỗi service dùng thư viện `prom-client`, tự đếm và công bố ở `/metrics`. Code chung nằm trong `libs/common` (CoreModule), nên service nào cũng có. |
| Push hay pull? | Pull: Prometheus chủ động gọi `/metrics` mỗi 15 giây, cấu hình trong [infra/prometheus/prometheus.yml](../infra/prometheus/prometheus.yml). |
| Vì sao xem p95 mà không xem trung bình? | Trung bình che mất các request chậm. p95 = 1s nghĩa là 5% người dùng phải chờ hơn 1 giây. |
| `rate()` để làm gì? | Counter chỉ tăng mãi; `rate` đổi thành tốc độ (mỗi giây) để thấy lúc nào đông, lúc nào vắng. |
| Dashboard tạo bằng tay à? | Không. Dùng *provisioning*: datasource và dashboard JSON nằm trong [infra/grafana](../infra/grafana), Grafana tự nạp khi khởi động, xóa container chạy lại vẫn còn. |
| Ngoài HTTP còn đo gì? | Metric nghiệp vụ (booking, thanh toán, IPN, hoàn tiền, email, đăng nhập), giao tiếp giữa service (REST nội bộ, event RabbitMQ, DLQ) và tài nguyên (RAM, event loop). |
| Khi có sự cố thì sao? | Có 9 alert rule, ví dụ ServiceDown, HighErrorRate, HighLatencyP95, DeadLetterMessages, VnpayInvalidSignature. Demo được bằng cách tắt một service (mục 5). |
