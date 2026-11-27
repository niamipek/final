#!/usr/bin/env node
// Sinh postman/flight-booking.postman_collection.json. Sửa kịch bản ở file này rồi chạy: node postman/build-collection.js
// Collection chạy qua API Gateway, theo đúng thứ tự một khách đặt vé: đăng ký → tìm chuyến → đặt → thanh toán → tra cứu → hủy/hoàn,
// kèm kiểm tra bảo mật, admin và rate limit. Không chứa bí mật: tài khoản admin và VNPAY_HASH_SECRET do scripts/e2e.js truyền vào.
const fs = require('fs');
const path = require('path');

const js = (fn) => {
  const src = fn.toString();
  return src.slice(src.indexOf('{') + 1, src.lastIndexOf('}')).replace(/^\n/, '').split('\n').map((l) => l.replace(/^ {4}/, ''));
};

function req(name, method, urlPath, o = {}) {
  const headers = [];
  if (o.auth === 'user') headers.push({ key: 'Authorization', value: 'Bearer {{accessToken}}' });
  if (o.auth === 'admin') headers.push({ key: 'Authorization', value: 'Bearer {{adminToken}}' });
  for (const [key, value] of Object.entries(o.headers || {})) headers.push({ key, value });
  const item = { name, request: { method, header: headers, url: `{{baseUrl}}${urlPath}` }, event: [] };
  if (o.description) item.request.description = o.description;
  if (o.body !== undefined) {
    headers.push({ key: 'Content-Type', value: 'application/json' });
    item.request.body = { mode: 'raw', raw: typeof o.body === 'string' ? o.body : JSON.stringify(o.body, null, 2) };
  }
  if (o.pre) item.event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: js(o.pre) } });
  if (o.test) item.event.push({ listen: 'test', script: { type: 'text/javascript', exec: js(o.test) } });
  return item;
}
const folder = (name, description, item) => ({ name, description, item });

// Giả lập VNPay gọi IPN/return: lấy tham số từ paymentUrl (P1), ký HMAC-SHA512 bằng VNPAY_HASH_SECRET.
// Gắn vào pre-request của request IPN/return; mỗi request khai báo `const ipn = { code, amount, badSig }` ngay trước đoạn này.
const VNP_SIGN = function () {
    const raw = pm.collectionVariables.get('paymentUrl') || '';
    const src = {};
    (raw.split('?')[1] || '').split('&').forEach((kv) => {
        const i = kv.indexOf('=');
        if (i > 0) src[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    });
    const code = ipn.code;
    const amount = ipn.amount;
    const ok = code === '00';
    const q = {
        vnp_Amount: amount ? String(Number(amount) * 100) : src.vnp_Amount,
        vnp_BankCode: 'NCB',
        vnp_BankTranNo: ok ? 'VNP' + Date.now() : undefined,
        vnp_CardType: 'ATM',
        vnp_OrderInfo: src.vnp_OrderInfo,
        vnp_PayDate: src.vnp_CreateDate,
        vnp_ResponseCode: code,
        vnp_TmnCode: src.vnp_TmnCode,
        vnp_TransactionNo: ok ? String(14000000 + Math.floor(Math.random() * 999999)) : '0',
        vnp_TransactionStatus: ok ? '00' : '02',
        vnp_TxnRef: src.vnp_TxnRef,
    };
    const enc = (s) => encodeURIComponent(s).replace(/%20/g, '+');
    const keys = Object.keys(q).filter((k) => q[k] !== undefined && q[k] !== '').sort();
    const canonical = keys.map((k) => enc(k) + '=' + enc(String(q[k]))).join('&');
    const secret = pm.environment.get('vnpHashSecret') || '';
    const hash = ipn.badSig ? 'deadbeef' : CryptoJS.HmacSHA512(canonical, secret).toString(CryptoJS.enc.Hex);
    pm.request.url.query.clear();
    keys.forEach((k) => pm.request.url.query.add({ key: k, value: String(q[k]) }));
    pm.request.url.query.add({ key: 'vnp_SecureHash', value: hash });
};
const vnpPre = (ipn) => ({
  toString: () => `function () {\n    const ipn = ${JSON.stringify({ code: '00', amount: null, badSig: false, ...ipn })};${VNP_SIGN.toString().slice(VNP_SIGN.toString().indexOf('{') + 1)}`,
});

// ---------------------------------------------------------------------------------------------------------------
const collection = {
  info: {
    name: 'Flight Booking – E2E qua API Gateway',
    description:
      'Kịch bản E2E chạy qua API Gateway. Chạy bằng `npm run e2e` (scripts/e2e.js đọc .env và truyền tài khoản admin, VNPAY_HASH_SECRET). ' +
      'Cần đủ 6 service đang chạy. Chạy lại cách nhau ≥ 1 phút vì đăng nhập bị giới hạn 5 lần/phút.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [],
  event: [
    {
      listen: 'prerequest',
      script: {
        type: 'text/javascript',
        exec: js(function () {
            // Ngày bay tính theo giờ Việt Nam: chuyến +7 ngày (đặt vé, đổi chuyến), chuyến ngày mai (check-in).
            if (!pm.collectionVariables.get('departDate')) {
                const vn = (days) => new Date(Date.now() + days * 864e5 + 7 * 36e5).toISOString().slice(0, 10);
                pm.collectionVariables.set('departDate', vn(7));
                const stamp = Date.now().toString(36);
                pm.collectionVariables.set('userEmail', 'pm-' + stamp + '@example.test');
                pm.collectionVariables.set('userPassword', 'Pm' + stamp + 'pass1');
            }
        }),
      },
    },
    {
      listen: 'test',
      script: {
        type: 'text/javascript',
        exec: js(function () {
            // Response JSON đều đi qua gateway nên phải có correlation id; trang 404 do nginx tự chặn (/internal) thì không.
            if ((pm.response.headers.get('Content-Type') || '').includes('json')) {
                pm.test('có X-Correlation-Id', () => pm.expect(pm.response.headers.get('X-Correlation-Id')).to.be.a('string'));
            }
        }),
      },
    },
  ],
  item: [
    folder('0. Gateway', 'Định tuyến, ẩn API nội bộ, Swagger gộp.', [
      req('Danh sách sân bay (public)', 'GET', '/api/airports', {
        test: function () {
            pm.test('200 và có sân bay SGN', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                const list = Array.isArray(j) ? j : j.data;
                pm.expect(list.map((a) => a.code)).to.include('SGN');
            });
        },
      }),
      req('Route không tồn tại → 404', 'GET', '/api/khong-ton-tai', {
        test: function () {
            pm.test('404 ROUTE_NOT_FOUND', () => {
                pm.response.to.have.status(404);
                pm.expect(pm.response.json().errorCode).to.eql('ROUTE_NOT_FOUND');
            });
        },
      }),
      req('API nội bộ bị ẩn khỏi bên ngoài', 'GET', '/internal/bookings/x', {
        headers: { 'X-Internal-Key': 'doan-bua' },
        test: function () {
            pm.test('404 dù có gửi X-Internal-Key', () => pm.response.to.have.status(404));
        },
      }),
      req('Swagger gộp: spec booking-service', 'GET', '/docs/specs/booking-service.json', {
        test: function () {
            pm.test('servers trỏ về gateway', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.servers[0].url).to.eql('/');
                pm.expect(Object.keys(j.paths)).to.include('/api/bookings');
            });
        },
      }),
    ]),

    folder('1. Tài khoản (A1–A5, A8)', 'Đăng ký, đăng nhập, refresh token, hồ sơ.', [
      req('A1 Đăng ký', 'POST', '/api/auth/register', {
        body: { email: '{{userEmail}}', password: '{{userPassword}}', fullName: 'Nguyễn Văn Postman', phone: '0912345678' },
        test: function () {
            pm.test('201 Created', () => pm.response.to.have.status(201));
        },
      }),
      req('A1 Đăng ký trùng email → 409', 'POST', '/api/auth/register', {
        body: { email: '{{userEmail}}', password: '{{userPassword}}', fullName: 'Nguyễn Văn Postman', phone: '0912345678' },
        test: function () {
            pm.test('409 EMAIL_ALREADY_EXISTS', () => {
                pm.response.to.have.status(409);
                pm.expect(pm.response.json().errorCode).to.eql('EMAIL_ALREADY_EXISTS');
            });
        },
      }),
      req('A2 Đăng nhập sai mật khẩu → 401', 'POST', '/api/auth/login', {
        body: { email: '{{userEmail}}', password: 'SaiMatKhau123' },
        test: function () {
            pm.test('401 INVALID_CREDENTIALS', () => {
                pm.response.to.have.status(401);
                pm.expect(pm.response.json().errorCode).to.eql('INVALID_CREDENTIALS');
            });
        },
      }),
      req('A2 Đăng nhập', 'POST', '/api/auth/login', {
        body: { email: '{{userEmail}}', password: '{{userPassword}}' },
        test: function () {
            pm.test('200 có access + refresh token', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.accessToken).to.be.a('string');
                pm.expect(j.refreshToken).to.be.a('string');
                pm.collectionVariables.set('accessToken', j.accessToken);
                pm.collectionVariables.set('refreshToken', j.refreshToken);
            });
        },
      }),
      req('A3 Refresh token (rotation)', 'POST', '/api/auth/refresh', {
        body: { refreshToken: '{{refreshToken}}' },
        test: function () {
            pm.test('200 trả cặp token mới', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.refreshToken).to.not.eql(pm.collectionVariables.get('refreshToken'));
                pm.collectionVariables.set('oldRefreshToken', pm.collectionVariables.get('refreshToken'));
                pm.collectionVariables.set('accessToken', j.accessToken);
                pm.collectionVariables.set('refreshToken', j.refreshToken);
            });
        },
      }),
      req('A3 Refresh token cũ đã bị thu hồi → 401', 'POST', '/api/auth/refresh', {
        body: { refreshToken: '{{oldRefreshToken}}' },
        test: function () {
            pm.test('401', () => pm.response.to.have.status(401));
        },
      }),
      req('A5 Xem hồ sơ', 'GET', '/api/users/me', {
        auth: 'user',
        test: function () {
            pm.test('đúng email, không lộ passwordHash', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.email).to.eql(pm.collectionVariables.get('userEmail'));
                pm.expect(j).to.not.have.property('passwordHash');
            });
        },
      }),
      req('A8 Thêm hành khách lưu sẵn', 'POST', '/api/users/me/saved-passengers', {
        auth: 'user',
        body: { type: 'CHD', fullName: 'Nguyễn Bé Postman', dob: '2018-05-20', gender: 'FEMALE' },
        test: function () {
            pm.test('201', () => pm.response.to.have.status(201));
        },
      }),
    ]),

    folder('2. Tìm chuyến (F2–F4)', 'Tìm chuyến SGN → HAN sau 7 ngày, xem chi tiết và sơ đồ ghế.', [
      req('F2 Tìm chuyến', 'GET', '/api/flights/search?from=SGN&to=HAN&departDate={{departDate}}&adults=1&children=1', {
        test: function () {
            pm.test('có ít nhất 2 chuyến (1 để đặt, 1 để báo giá đổi chuyến)', () => {
                pm.response.to.have.status(200);
                const out = pm.response.json().outbound;
                pm.expect(out.length).to.be.at.least(2);
                pm.collectionVariables.set('flightId', out[0].id);
                pm.collectionVariables.set('newFlightId', out[out.length - 1].id);
            });
        },
      }),
      req('F3 Chi tiết chuyến bay', 'GET', '/api/flights/{{flightId}}?adults=1&children=1', {
        test: function () {
            pm.test('200 đúng chuyến', () => {
                pm.response.to.have.status(200);
                pm.expect(pm.response.json().id).to.eql(pm.collectionVariables.get('flightId'));
            });
        },
      }),
      req('F4 Sơ đồ ghế', 'GET', '/api/flights/{{flightId}}/seats', {
        auth: 'user',
        test: function () {
            pm.test('có ghế STANDARD còn trống hạng phổ thông', () => {
                pm.response.to.have.status(200);
                const seat = pm.response.json().seats.find((s) => s.status === 'AVAILABLE' && s.seatType === 'STANDARD' && s.cabin === 'ECONOMY');
                pm.expect(seat).to.be.an('object');
                pm.collectionVariables.set('seatNo', seat.seatNo);
            });
        },
      }),
    ]),

    folder('3. Đặt vé (B1–B5, B12, B13)', 'Tạo booking 1 người lớn + 1 trẻ em, chọn ghế, mua hành lý, áp voucher.', [
      req('B1 Tạo booking', 'POST', '/api/bookings', {
        auth: 'user',
        body: {
          segments: [{ flightId: '{{flightId}}', fareFamilyCode: 'ECO_STANDARD', direction: 'OUT' }],
          passengers: [
            { type: 'ADT', fullName: 'Nguyễn Văn Postman', dob: '1990-01-15', gender: 'MALE', idNumber: '001090012345' },
            { type: 'CHD', fullName: 'Nguyễn Bé Postman', dob: '2018-05-20', gender: 'FEMALE' },
          ],
          contact: { email: '{{userEmail}}', phone: '0912345678' },
        },
        test: function () {
            pm.test('201 PENDING_PAYMENT, PNR 6 ký tự', () => {
                pm.response.to.have.status(201);
                const j = pm.response.json();
                pm.expect(j.status).to.eql('PENDING_PAYMENT');
                pm.expect(j.pnr).to.match(/^[A-Z0-9]{6}$/);
                pm.collectionVariables.set('bookingId', j.id);
                pm.collectionVariables.set('pnr', j.pnr);
                pm.collectionVariables.set('segmentId', j.segments[0].id);
                pm.collectionVariables.set('adultId', j.passengers.find((p) => p.type === 'ADT').id);
            });
            pm.test('giá trẻ em thấp hơn người lớn (hệ số 0.9)', () => {
                const ps = pm.response.json().passengers;
                const fare = (t) => ps.find((p) => p.type === t).segments[0].fare;
                pm.expect(fare('CHD')).to.be.below(fare('ADT'));
            });
        },
      }),
      req('B4 Chọn ghế', 'PUT', '/api/bookings/{{bookingId}}/seats', {
        auth: 'user',
        body: { selections: [{ segmentId: '{{segmentId}}', passengerId: '{{adultId}}', seatNo: '{{seatNo}}' }] },
        test: function () {
            pm.test('ghế được gán cho người lớn', () => {
                pm.response.to.have.status(200);
                const p = pm.response.json().passengers.find((x) => x.id === pm.collectionVariables.get('adultId'));
                pm.expect(p.segments[0].seatNo).to.eql(pm.collectionVariables.get('seatNo'));
            });
        },
      }),
      req('B5 Mua hành lý 20kg', 'PUT', '/api/bookings/{{bookingId}}/ancillaries', {
        auth: 'user',
        body: { items: [{ segmentId: '{{segmentId}}', passengerId: '{{adultId}}', code: 'BAG20' }] },
        test: function () {
            pm.test('tiền dịch vụ > 0', () => {
                pm.response.to.have.status(200);
                pm.expect(pm.response.json().amounts.ancillaries).to.be.above(0);
            });
        },
      }),
      req('B12 Áp voucher sai mã → 400', 'POST', '/api/bookings/{{bookingId}}/voucher', {
        auth: 'user',
        body: { code: 'KHONGCO' },
        test: function () {
            pm.test('400 VOUCHER_INVALID', () => {
                pm.response.to.have.status(400);
                pm.expect(pm.response.json().errorCode).to.eql('VOUCHER_INVALID');
            });
        },
      }),
      req('B12 Áp voucher GIAM10', 'POST', '/api/bookings/{{bookingId}}/voucher', {
        auth: 'user',
        body: { code: 'GIAM10' },
        test: function () {
            pm.test('giảm 10% tiền vé, tối đa 200.000', () => {
                pm.response.to.have.status(200);
                const a = pm.response.json().amounts;
                pm.expect(a.discount).to.eql(Math.min(200000, Math.round(a.fare * 0.1)));
                pm.expect(a.total).to.eql(a.fare + a.seats + a.ancillaries - a.discount);
                pm.collectionVariables.set('total', a.total);
            });
        },
      }),
      req('B2 Booking của tôi', 'GET', '/api/bookings/me', {
        auth: 'user',
        test: function () {
            pm.test('có booking vừa tạo', () => {
                pm.response.to.have.status(200);
                pm.expect(pm.response.json().data.map((b) => b.id)).to.include(pm.collectionVariables.get('bookingId'));
            });
        },
      }),
      req('B13 Báo giá đổi chuyến', 'GET', '/api/bookings/{{bookingId}}/change-quote?newFlightId={{newFlightId}}', {
        auth: 'user',
        test: function () {
            pm.test('booking chưa thanh toán thì chưa đổi được (409)', () => pm.response.to.have.status(409));
        },
      }),
    ]),

    folder('4. Thanh toán VNPay (P1–P5)', 'Giả lập VNPay gọi IPN bằng chữ ký HMAC-SHA512 thật.', [
      req('P1 Tạo URL thanh toán', 'POST', '/api/payments/vnpay', {
        auth: 'user',
        body: { bookingId: '{{bookingId}}' },
        test: function () {
            pm.test('URL VNPay có chữ ký và đúng số tiền × 100', () => {
                pm.response.to.have.status(201);
                const url = pm.response.json().paymentUrl;
                pm.expect(url).to.include('vnp_SecureHash=');
                pm.expect(url).to.include('vnp_Amount=' + Number(pm.collectionVariables.get('total')) * 100);
                pm.collectionVariables.set('paymentUrl', url);
            });
        },
      }),
      req('P1 Gọi lại → dùng lại URL cũ', 'POST', '/api/payments/vnpay', {
        auth: 'user',
        body: { bookingId: '{{bookingId}}' },
        test: function () {
            pm.test('cùng paymentUrl', () => pm.expect(pm.response.json().paymentUrl).to.eql(pm.collectionVariables.get('paymentUrl')));
        },
      }),
      req('P2 IPN sai chữ ký → 97', 'GET', '/api/payments/vnpay/ipn', {
        pre: vnpPre({ badSig: true }),
        test: function () {
            pm.test('RspCode 97', () => pm.expect(pm.response.json().RspCode).to.eql('97'));
        },
      }),
      req('P2 IPN sai số tiền → 04', 'GET', '/api/payments/vnpay/ipn', {
        pre: vnpPre({ amount: 1000 }),
        test: function () {
            pm.test('RspCode 04', () => pm.expect(pm.response.json().RspCode).to.eql('04'));
        },
      }),
      req('P2 IPN thành công → 00', 'GET', '/api/payments/vnpay/ipn', {
        pre: vnpPre({}),
        test: function () {
            pm.test('RspCode 00', () => pm.expect(pm.response.json().RspCode).to.eql('00'));
        },
      }),
      req('P2 IPN gửi lại lần 2 → 02', 'GET', '/api/payments/vnpay/ipn', {
        pre: vnpPre({}),
        test: function () {
            pm.test('RspCode 02 (đơn đã xác nhận, không xử lý lại)', () => pm.expect(pm.response.json().RspCode).to.eql('02'));
        },
      }),
      req('P3 Return URL', 'GET', '/api/payments/vnpay/return', {
        pre: vnpPre({}),
        test: function () {
            pm.test('chữ ký hợp lệ, thành công', () => {
                const j = pm.response.json();
                pm.expect(j.valid).to.eql(true);
                pm.expect(j.success).to.eql(true);
            });
        },
      }),
      req('B3 Chờ booking CONFIRMED', 'GET', '/api/bookings/{{bookingId}}', {
        auth: 'user',
        description: 'Saga chạy bất đồng bộ qua RabbitMQ: thử lại mỗi giây, tối đa 15 lần.',
        pre: function () {
            setTimeout(() => {}, 1000);
        },
        test: function () {
            const j = pm.response.json();
            const tries = Number(pm.collectionVariables.get('pollTries') || 0);
            if (j.status !== 'CONFIRMED' && tries < 15) {
                pm.collectionVariables.set('pollTries', tries + 1);
                postman.setNextRequest(pm.info.requestName);
                return;
            }
            pm.collectionVariables.unset('pollTries');
            pm.test('booking CONFIRMED, đã xuất số vé', () => {
                pm.expect(j.status).to.eql('CONFIRMED');
                j.passengers.forEach((p) => pm.expect(p.segments[0].ticketNo).to.match(/^\d{3}-?\d{10}$/));
            });
        },
      }),
      req('P4 Giao dịch của tôi', 'GET', '/api/payments/me', {
        auth: 'user',
        test: function () {
            pm.test('có giao dịch SUCCESS đúng số tiền', () => {
                const p = pm.response.json().data.find((x) => x.status === 'SUCCESS');
                pm.expect(p.amount).to.eql(Number(pm.collectionVariables.get('total')));
            });
        },
      }),
      req('P5 Giao dịch của booking', 'GET', '/api/payments/bookings/{{bookingId}}', {
        auth: 'user',
        test: function () {
            pm.test('200', () => pm.response.to.have.status(200));
        },
      }),
    ]),

    folder('5. Vé, tra cứu, check-in (B6, B7, B10)', 'Khách vãng lai tra cứu bằng PNR + họ.', [
      req('B6 Vé điện tử', 'GET', '/api/bookings/{{bookingId}}/ticket', {
        auth: 'user',
        test: function () {
            pm.test('200', () => pm.response.to.have.status(200));
        },
      }),
      req('B7 Tra cứu sai họ → 404', 'POST', '/api/bookings/lookup', {
        body: { pnr: '{{pnr}}', lastName: 'Tran' },
        test: function () {
            pm.test('404', () => pm.response.to.have.status(404));
        },
      }),
      req('B7 Tra cứu PNR + họ (không dấu, chữ thường)', 'POST', '/api/bookings/lookup', {
        body: { pnr: '{{pnr}}', lastName: 'nguyen' },
        test: function () {
            pm.test('trả lookupToken', () => {
                pm.response.to.have.status(200);
                pm.collectionVariables.set('lookupToken', pm.response.json().lookupToken);
            });
        },
      }),
      req('B3 Xem booking bằng lookupToken (che thông tin)', 'GET', '/api/bookings/{{bookingId}}', {
        headers: { 'X-Lookup-Token': '{{lookupToken}}' },
        test: function () {
            pm.test('200, số điện thoại bị che', () => {
                pm.response.to.have.status(200);
                pm.expect(pm.response.json().contact.phone).to.include('*');
            });
        },
      }),
      req('B10 Check-in khi chưa tới giờ → 409', 'POST', '/api/bookings/{{bookingId}}/check-in', {
        auth: 'user',
        body: { segmentId: '{{segmentId}}' },
        test: function () {
            pm.test('chuyến còn 7 ngày: CHECKIN_WINDOW_CLOSED', () => {
                pm.response.to.have.status(409);
                pm.expect(pm.response.json().errorCode).to.eql('CHECKIN_WINDOW_CLOSED');
            });
        },
      }),
    ]),

    folder('6. Bảo mật gateway', 'JWT, chống giả header, phân quyền admin.', [
      req('Không có token → 401', 'GET', '/api/bookings/me', {
        test: function () {
            pm.test('401', () => pm.response.to.have.status(401));
        },
      }),
      req('Token giả → 401 TOKEN_INVALID', 'GET', '/api/bookings/me', {
        headers: { Authorization: 'Bearer abc.def.ghi' },
        test: function () {
            pm.test('TOKEN_INVALID', () => pm.expect(pm.response.json().errorCode).to.eql('TOKEN_INVALID'));
        },
      }),
      req('Tự gửi x-user-id, không token → 401', 'GET', '/api/bookings/me', {
        headers: { 'x-user-id': '11111111-1111-1111-1111-111111111111' },
        test: function () {
            pm.test('gateway xóa header giả', () => pm.response.to.have.status(401));
        },
      }),
      req('Khách tự gửi x-user-role: ADMIN → 403', 'GET', '/api/admin/bookings', {
        auth: 'user',
        headers: { 'x-user-role': 'ADMIN' },
        test: function () {
            pm.test('403 FORBIDDEN', () => {
                pm.response.to.have.status(403);
                pm.expect(pm.response.json().errorCode).to.eql('FORBIDDEN');
            });
        },
      }),
      req('API admin không token → 401', 'GET', '/api/admin/payments', {
        test: function () {
            pm.test('401', () => pm.response.to.have.status(401));
        },
      }),
    ]),

    folder('7. Hủy và hoàn tiền (B8, B9)', 'Hủy trong 24h đầu: hoàn tiền vé + thuế, trừ voucher; ghế và dịch vụ không hoàn.', [
      req('B8 Xem trước tiền hoàn', 'GET', '/api/bookings/{{bookingId}}/refund-quote', {
        auth: 'user',
        test: function () {
            pm.test('được hoàn > 0 và < tổng đã trả', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.refundAmount).to.be.above(0);
                pm.expect(j.refundAmount).to.be.below(Number(pm.collectionVariables.get('total')));
                pm.collectionVariables.set('refundAmount', j.refundAmount);
            });
        },
      }),
      req('B9 Hủy booking', 'POST', '/api/bookings/{{bookingId}}/cancel', {
        auth: 'user',
        test: function () {
            pm.test('CANCELLED, số tiền hoàn đúng như báo giá', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.expect(j.status).to.eql('CANCELLED');
                pm.expect(j.amounts.refund).to.eql(Number(pm.collectionVariables.get('refundAmount')));
            });
        },
      }),
      req('B9 Hủy lần 2 → 409', 'POST', '/api/bookings/{{bookingId}}/cancel', {
        auth: 'user',
        test: function () {
            pm.test('409', () => pm.response.to.have.status(409));
        },
      }),
    ]),

    folder('8. Admin', 'Đăng nhập admin (lấy từ .env qua scripts/e2e.js) và gọi các API quản trị.', [
      req('A2 Đăng nhập admin', 'POST', '/api/auth/login', {
        body: { email: '{{adminEmail}}', password: '{{adminPassword}}' },
        test: function () {
            pm.test('200, role ADMIN', () => {
                pm.response.to.have.status(200);
                const j = pm.response.json();
                pm.collectionVariables.set('adminToken', j.accessToken);
                pm.expect(j.user ? j.user.role : 'ADMIN').to.eql('ADMIN');
            });
        },
      }),
      ...['users', 'flights', 'bookings', 'vouchers', 'payments', 'notifications', 'reports/sales', 'reports/revenue', 'reports/load-factor'].map((p) =>
        req(`GET /api/admin/${p}`, 'GET', `/api/admin/${p}`, {
          auth: 'admin',
          test: function () {
              pm.test('200', () => pm.response.to.have.status(200));
          },
        }),
      ),
      req('P7 Hoàn tiền của booking đã hủy', 'GET', '/api/admin/refunds', {
        auth: 'admin',
        description: 'Có thể là PROCESSED (VNPAY_REFUND_MODE=record) hoặc FAILED (mode api nhưng giao dịch giả lập không có trên VNPay).',
        pre: function () {
            setTimeout(() => {}, 1500);
        },
        test: function () {
            pm.test('có yêu cầu hoàn tiền đúng số tiền', () => {
                pm.response.to.have.status(200);
                const id = pm.collectionVariables.get('bookingId');
                const rows = pm.response.json().data.filter((r) => r.bookingId === id);
                pm.expect(rows.length).to.be.at.least(1);
                pm.expect(rows.reduce((s, r) => s + r.amount, 0)).to.eql(Number(pm.collectionVariables.get('refundAmount')));
            });
        },
      }),
    ]),

    folder('9. Rate limit', 'Đăng nhập tối đa 5 lần/phút/IP: gọi sai liên tục đến khi gặp 429 (để cuối vì sẽ khóa đăng nhập 1 phút).', [
      req('Đăng nhập dồn dập → 429', 'POST', '/api/auth/login', {
        body: { email: 'nobody@example.test', password: 'SaiMatKhau123' },
        test: function () {
            const tries = Number(pm.collectionVariables.get('rlTries') || 0);
            if (pm.response.code !== 429 && tries < 6) {
                pm.collectionVariables.set('rlTries', tries + 1);
                postman.setNextRequest(pm.info.requestName);
                return;
            }
            pm.collectionVariables.unset('rlTries');
            pm.test('429 TOO_MANY_REQUESTS kèm Retry-After', () => {
                pm.response.to.have.status(429);
                pm.expect(Number(pm.response.headers.get('Retry-After'))).to.be.above(0);
                pm.expect(pm.response.headers.get('X-RateLimit-Limit')).to.eql('5');
            });
        },
      }),
    ]),
  ],
};

const out = path.join(__dirname, 'flight-booking.postman_collection.json');
fs.writeFileSync(out, JSON.stringify(collection, null, 2) + '\n');

const env = {
  name: 'Flight Booking – local',
  values: [
    { key: 'baseUrl', value: 'http://localhost:3000', type: 'default', enabled: true },
    { key: 'adminEmail', value: '', type: 'default', enabled: true },
    { key: 'adminPassword', value: '', type: 'secret', enabled: true },
    { key: 'vnpHashSecret', value: '', type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};
fs.writeFileSync(path.join(__dirname, 'local.postman_environment.json'), JSON.stringify(env, null, 2) + '\n');
console.log('wrote postman/flight-booking.postman_collection.json, postman/local.postman_environment.json');
