// node preview-emails.js [out.html] — render mọi template email từ dữ liệu mẫu ra một file HTML để xem (QR nhúng data URI).
// Cần build notification-service trước (dùng dist/templates).
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '../..');
const QRCode = require(path.join(root, 'node_modules/qrcode'));
const { TEMPLATES } = require(path.join(root, 'apps/notification-service/dist/templates'));

const contact = { email: 'an@example.com', phone: '0912345678', name: 'Nguyễn Văn An' };
const seg = (direction, flightNo, origin, destination, depart, hours = 2) => ({
  segmentId: `seg-${direction}`, flightId: `f-${flightNo}`, direction, flightNo, airlineName: 'Vietnam Airlines', origin, destination,
  departAt: depart, arriveAt: new Date(Date.parse(depart) + hours * 3600e3).toISOString(), cabin: 'ECONOMY',
  fareFamilyCode: 'ECO_STANDARD', fareFamilyName: 'Phổ thông Tiêu chuẩn', carryOnKg: 7, checkedKg: 20,
});
const out = seg('OUT', 'VN210', 'HAN', 'SGN', '2026-12-10T01:00:00Z');
const inb = seg('IN', 'VN211', 'SGN', 'HAN', '2026-12-15T09:00:00Z');
const pax = (id, type, fullName, tickets, seats) => ({
  passengerId: id, type, fullName,
  segments: [out, inb].map((s, i) => ({ segmentId: s.segmentId, flightId: s.flightId, ticketNo: tickets[i], seatNo: seats[i], extraBaggageKg: i === 0 && type === 'ADT' ? 20 : 0, meals: i === 0 && type === 'ADT' ? ['Suất ăn: Phở bò'] : [] })),
});
const base = { bookingId: 'b-demo', pnr: 'K7XQ2M', contact };
const samples = {
  'booking.created': { ...base, expiresAt: '2026-11-27T13:15:00Z', totalAmount: 4290000, segments: [out, inb] },
  'booking.confirmed': {
    ...base, holdRef: 'b-demo', totalAmount: 4290000, segments: [out, inb], seats: [],
    passengers: [pax('p1', 'ADT', 'Nguyễn Văn An', ['738-1000000001', '738-1000000002'], ['12A', null]), pax('p2', 'INF', 'Nguyễn Gia Bảo', ['738-1000000003', '738-1000000004'], [null, null])],
  },
  'booking.cancelled': { ...base, holdRef: 'b-demo', reason: 'FLIGHT_CANCELLED', refundAmount: 4290000, wasConfirmed: true, flightNos: ['VN210', 'VN211'] },
  'booking.refunded': { ...base, amount: 4290000 },
  'booking.schedule_changed': { ...base, flightId: 'f-VN210', flightNo: 'VN210', oldDepartAt: '2026-12-10T01:00:00Z', newDepartAt: '2026-12-10T03:30:00Z' },
  'booking.checked_in': {
    ...base,
    boardingPasses: [
      { passengerName: 'Nguyễn Văn An', flightNo: 'VN210', origin: 'HAN', destination: 'SGN', departAt: out.departAt, boardingAt: '2026-12-10T00:20:00Z', seatNo: '12A', boardingPassNo: 'K7XQ2M101', gate: 'B7' },
      { passengerName: 'Nguyễn Gia Bảo (INF)', flightNo: 'VN210', origin: 'HAN', destination: 'SGN', departAt: out.departAt, boardingAt: '2026-12-10T00:20:00Z', seatNo: null, boardingPassNo: 'K7XQ2M102', gate: 'B7' },
    ],
  },
  'booking.checkin_opened': { ...base, segment: out },
  'booking.changed': { ...base, holdRef: 'b-demo', oldFlightId: 'f-old', newHoldRef: 'c-1', segment: out },
  'auth.password_reset_requested': { email: 'an@example.com', fullName: 'Nguyễn Văn An', otp: '482913', expiresAt: '2026-11-27T13:10:00Z' },
};

(async () => {
  const parts = [];
  for (const [type, data] of Object.entries(samples)) {
    const r = TEMPLATES[type].render(data);
    let html = r.html;
    for (const q of r.qrs) html = html.split(`cid:${q.cid}`).join(await QRCode.toDataURL(q.text, { width: 192, margin: 1 }));
    const body = html.replace(/^[\s\S]*<body[^>]*>/, '').replace(/<\/body>[\s\S]*$/, '');
    parts.push(`<section><h2 style="font:600 14px monospace;margin:32px 12px 4px">${type} — ${r.subject.replace(/</g, '&lt;')}</h2>${body}</section>`);
  }
  const file = process.argv[2] || path.join(__dirname, 'email-preview.html');
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Email preview</title><body style="margin:0;background:#e5e7eb">${parts.join('')}</body>`);
  console.log('wrote', file);
})();
