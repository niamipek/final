/**
 * Template email HTML cho từng event. Hàm thuần: nhận payload event, trả về {subject, html, qrs}.
 * QR được gửi dạng ảnh đính kèm inline (cid:...), vì Gmail chặn ảnh data URI.
 * Bảng (table) + style inline để hiển thị ổn trên Gmail/Outlook.
 */
import {
  BoardingPass,
  BookingCancelledData,
  BookingChangedData,
  BookingCheckedInData,
  BookingCheckinOpenedData,
  BookingConfirmedData,
  BookingCreatedData,
  BookingRefundedData,
  BookingScheduleChangedData,
  Events,
  formatVnd,
  formatVnDateTime,
  PasswordResetRequestedData,
  SegmentSummary,
} from '@fb/common';

export interface QrSpec {
  cid: string;
  text: string;
}

export interface Rendered {
  subject: string;
  html: string;
  qrs: QrSpec[];
}

const BRAND = 'Flight Booking';
const C = { primary: '#0b5ed7', muted: '#6b7280', border: '#e5e7eb', bg: '#f3f4f6', ok: '#15803d', warn: '#b45309', bad: '#b91c1c' };

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const base = () => (process.env.PUBLIC_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const bookingLink = (id: string) => `${base()}/bookings/${encodeURIComponent(id)}`;

function layout(title: string, body: string, cta?: { label: string; href: string }) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:10px;overflow:hidden;border:1px solid ${C.border}">
<tr><td style="background:${C.primary};color:#fff;padding:18px 24px;font-size:18px;font-weight:600">✈ ${BRAND}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 16px;font-size:20px">${esc(title)}</h1>
${body}
${cta ? `<p style="margin:24px 0 0"><a href="${esc(cta.href)}" style="display:inline-block;background:${C.primary};color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${esc(cta.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${C.border};color:${C.muted};font-size:12px">Email tự động từ hệ thống đặt vé (đồ án môn học). Vui lòng không trả lời email này.</td></tr>
</table></td></tr></table></body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 12px;line-height:1.5">${html}</p>`;
const pnrBox = (pnr: string) =>
  `<p style="margin:0 0 16px">Mã đặt chỗ (PNR): <span style="font-size:22px;font-weight:700;letter-spacing:3px;color:${C.primary}">${esc(pnr)}</span></p>`;
const hello = (name?: string) => p(`Xin chào ${esc(name || 'Quý khách')},`);

function kv(rows: [string, string][]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px">${rows
    .map(([k, v]) => `<tr><td style="padding:6px 0;color:${C.muted};width:40%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`)
    .join('')}</table>`;
}

function segmentCard(s: SegmentSummary, label?: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.border};border-radius:8px;margin:0 0 12px">
<tr><td style="padding:12px 14px">
<div style="color:${C.muted};font-size:12px;text-transform:uppercase">${esc(label ?? (s.direction === 'IN' ? 'Chiều về' : 'Chiều đi'))} · ${esc(s.airlineName)} ${esc(s.flightNo)}</div>
<div style="font-size:18px;font-weight:700;margin:4px 0">${esc(s.origin)} → ${esc(s.destination)}</div>
<div>Khởi hành <b>${esc(formatVnDateTime(s.departAt))}</b> · Đến ${esc(formatVnDateTime(s.arriveAt))}</div>
<div style="color:${C.muted};font-size:13px;margin-top:4px">${esc(s.cabin === 'BUSINESS' ? 'Thương gia' : 'Phổ thông')} · ${esc(s.fareFamilyName)} · Xách tay ${s.carryOnKg}kg · Ký gửi ${s.checkedKg}kg</div>
</td></tr></table>`;
}

const sortSeg = (s: SegmentSummary[]) => [...s].sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'OUT' ? -1 : 1));
const PAX = { ADT: 'Người lớn', CHD: 'Trẻ em', INF: 'Em bé' } as const;

// ---------------------------------------------------------------- từng loại email

function created(d: BookingCreatedData): Rendered {
  return {
    subject: `[${d.pnr}] Giữ chỗ thành công, vui lòng thanh toán trước ${formatVnDateTime(d.expiresAt)}`,
    qrs: [],
    html: layout(
      'Giữ chỗ thành công',
      hello(d.contact.name) +
        p('Chúng tôi đã giữ chỗ cho chuyến bay của bạn. Booking sẽ tự hủy nếu chưa thanh toán trước hạn dưới đây.') +
        pnrBox(d.pnr) +
        sortSeg(d.segments).map((s) => segmentCard(s)).join('') +
        kv([
          ['Tổng tiền', esc(formatVnd(d.totalAmount))],
          ['Hạn thanh toán', `<span style="color:${C.warn}">${esc(formatVnDateTime(d.expiresAt))}</span>`],
        ]),
      { label: 'Thanh toán ngay', href: bookingLink(d.bookingId) },
    ),
  };
}

function confirmed(d: BookingConfirmedData): Rendered {
  const segs = sortSeg(d.segments);
  const qrs: QrSpec[] = [];
  const rows = d.passengers
    .map((px) => {
      const cells = segs
        .map((s) => {
          const ps = px.segments.find((x) => x.segmentId === s.segmentId);
          if (!ps?.ticketNo) return '';
          const cid = `t${qrs.length}@fb`;
          qrs.push({ cid, text: `PNR:${d.pnr};TKT:${ps.ticketNo};PAX:${px.fullName};FLT:${s.flightNo}` });
          const extras = [ps.seatNo ? `Ghế ${ps.seatNo}` : 'Ghế: gán khi check-in', ps.extraBaggageKg ? `+${ps.extraBaggageKg}kg hành lý` : '', ...(ps.meals ?? [])]
            .filter(Boolean)
            .map(esc)
            .join(' · ');
          return `<tr><td style="padding:10px 0;border-top:1px solid ${C.border};vertical-align:top">
<div style="font-size:12px;color:${C.muted}">${esc(s.flightNo)} ${esc(s.origin)}→${esc(s.destination)}</div>
<div>Số vé <b>${esc(ps.ticketNo)}</b></div><div style="font-size:13px;color:${C.muted}">${extras}</div></td>
<td style="padding:10px 0;border-top:1px solid ${C.border};text-align:right;width:110px"><img src="cid:${cid}" width="96" height="96" alt="QR ${esc(ps.ticketNo)}"></td></tr>`;
        })
        .join('');
      return `<tr><td colspan="2" style="padding:14px 0 4px;font-weight:700">${esc(px.fullName)} <span style="font-weight:400;color:${C.muted}">(${PAX[px.type]})</span></td></tr>${cells}`;
    })
    .join('');
  return {
    subject: `[${d.pnr}] Xác nhận đặt vé và vé điện tử`,
    qrs,
    html: layout(
      'Đặt vé thành công',
      hello(d.contact.name) +
        p(`Thanh toán <b>${esc(formatVnd(d.totalAmount))}</b> đã được ghi nhận. Dưới đây là vé điện tử của bạn.`) +
        pnrBox(d.pnr) +
        segs.map((s) => segmentCard(s)).join('') +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px">${rows}</table>` +
        p(`<span style="color:${C.muted};font-size:13px">Check-in online mở 24 giờ và đóng 1 giờ trước giờ khởi hành. Mang theo giấy tờ tùy thân khớp với tên trên vé.</span>`),
      { label: 'Xem booking', href: bookingLink(d.bookingId) },
    ),
  };
}

const CANCEL_REASON: Record<string, string> = {
  CUSTOMER: 'theo yêu cầu của bạn',
  FLIGHT_CANCELLED: 'do hãng hủy chuyến bay',
  SELL_FAILED: 'do không thể xác nhận chỗ trên chuyến bay',
  ADMIN: 'bởi quản trị viên',
};

function cancelled(d: BookingCancelledData): Rendered {
  const refund =
    d.refundAmount > 0
      ? p(`Số tiền <b style="color:${C.ok}">${esc(formatVnd(d.refundAmount))}</b> sẽ được hoàn về phương thức thanh toán ban đầu. Chúng tôi sẽ gửi email khi hoàn tiền xong.`)
      : d.wasConfirmed
        ? p('Theo điều kiện giá vé, booking này không được hoàn tiền.')
        : '';
  return {
    subject: `[${d.pnr}] Booking đã bị hủy`,
    qrs: [],
    html: layout(
      'Booking đã bị hủy',
      hello(d.contact.name) +
        p(`Booking <b>${esc(d.pnr)}</b> (chuyến ${d.flightNos.map(esc).join(', ')}) đã được hủy ${esc(CANCEL_REASON[d.reason] ?? '')}.`) +
        (d.reason === 'FLIGHT_CANCELLED' ? p('Chúng tôi rất tiếc vì sự bất tiện này. Toàn bộ số tiền bạn đã thanh toán sẽ được hoàn lại.') : '') +
        refund,
      { label: 'Xem booking', href: bookingLink(d.bookingId) },
    ),
  };
}

function refunded(d: BookingRefundedData): Rendered {
  return {
    subject: `[${d.pnr}] Đã hoàn tiền ${formatVnd(d.amount)}`,
    qrs: [],
    html: layout(
      'Hoàn tiền thành công',
      hello(d.contact.name) +
        p(`Chúng tôi đã hoàn <b style="color:${C.ok}">${esc(formatVnd(d.amount))}</b> cho booking <b>${esc(d.pnr)}</b>.`) +
        p(`<span style="color:${C.muted};font-size:13px">Thời gian tiền về tài khoản tùy ngân hàng, thường từ 1 đến 7 ngày làm việc.</span>`),
    ),
  };
}

function scheduleChanged(d: BookingScheduleChangedData): Rendered {
  return {
    subject: `[${d.pnr}] Chuyến bay ${d.flightNo} thay đổi giờ khởi hành`,
    qrs: [],
    html: layout(
      'Thay đổi giờ bay',
      hello(d.contact.name) +
        p(`Chuyến bay <b>${esc(d.flightNo)}</b> trong booking <b>${esc(d.pnr)}</b> đã thay đổi giờ khởi hành.`) +
        kv([
          ['Giờ cũ', `<s style="color:${C.muted}">${esc(formatVnDateTime(d.oldDepartAt))}</s>`],
          ['Giờ mới', `<span style="color:${C.warn}">${esc(formatVnDateTime(d.newDepartAt))}</span>`],
        ]) +
        p('Vé của bạn vẫn giữ nguyên. Vui lòng có mặt tại sân bay theo giờ mới.'),
      { label: 'Xem booking', href: bookingLink(d.bookingId) },
    ),
  };
}

function boardingCard(b: BoardingPass, cid: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px dashed ${C.primary};border-radius:8px;margin:0 0 12px">
<tr><td style="padding:12px 14px;vertical-align:top">
<div style="font-size:12px;color:${C.muted}">THẺ LÊN MÁY BAY · ${esc(b.flightNo)}</div>
<div style="font-size:16px;font-weight:700;margin:4px 0">${esc(b.passengerName)}</div>
<div>${esc(b.origin)} → ${esc(b.destination)} · Khởi hành ${esc(formatVnDateTime(b.departAt))}</div>
<div style="margin-top:6px">Ghế <b>${esc(b.seatNo ?? 'Ngồi cùng người lớn')}</b> · Cửa <b>${esc(b.gate)}</b> · Lên máy bay <b>${esc(formatVnDateTime(b.boardingAt))}</b></div>
<div style="font-size:12px;color:${C.muted};margin-top:4px">Số thẻ ${esc(b.boardingPassNo)}</div>
</td><td style="padding:12px;width:110px;text-align:right"><img src="cid:${cid}" width="96" height="96" alt="QR"></td></tr></table>`;
}

function checkedIn(d: BookingCheckedInData): Rendered {
  const qrs = d.boardingPasses.map((b, i) => ({ cid: `bp${i}@fb`, text: `BP:${b.boardingPassNo};PNR:${d.pnr};FLT:${b.flightNo};SEAT:${b.seatNo ?? '-'}` }));
  return {
    subject: `[${d.pnr}] Check-in thành công, thẻ lên máy bay`,
    qrs,
    html: layout(
      'Check-in thành công',
      hello(d.contact.name) +
        p('Bạn đã check-in online. Xuất trình thẻ lên máy bay (bản in hoặc trên điện thoại) cùng giấy tờ tùy thân tại cửa ra máy bay.') +
        d.boardingPasses.map((b, i) => boardingCard(b, qrs[i].cid)).join(''),
    ),
  };
}

function checkinOpened(d: BookingCheckinOpenedData): Rendered {
  return {
    subject: `[${d.pnr}] Đã mở check-in online chuyến ${d.segment.flightNo}`,
    qrs: [],
    html: layout(
      'Check-in online đã mở',
      hello(d.contact.name) +
        p('Bạn có thể check-in online cho chuyến bay sắp tới. Check-in đóng 1 giờ trước giờ khởi hành.') +
        pnrBox(d.pnr) +
        segmentCard(d.segment),
      { label: 'Check-in ngay', href: bookingLink(d.bookingId) },
    ),
  };
}

function changed(d: BookingChangedData): Rendered {
  return {
    subject: `[${d.pnr}] Đổi chuyến bay thành công`,
    qrs: [],
    html: layout(
      'Đổi chuyến thành công',
      hello(d.contact.name) +
        p(`Booking <b>${esc(d.pnr)}</b> đã được chuyển sang chuyến bay mới. Số vé của chặng này đã được cấp lại; ghế đã chọn trước đó không còn áp dụng.`) +
        segmentCard(d.segment, 'Chuyến bay mới'),
      { label: 'Xem vé mới', href: bookingLink(d.bookingId) },
    ),
  };
}

function passwordReset(d: PasswordResetRequestedData): Rendered {
  return {
    subject: 'Mã xác nhận đặt lại mật khẩu',
    qrs: [],
    html: layout(
      'Đặt lại mật khẩu',
      hello(d.fullName) +
        p('Mã xác nhận của bạn là:') +
        `<p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:6px;color:${C.primary}">${esc(d.otp)}</p>` +
        p(`Mã có hiệu lực đến <b>${esc(formatVnDateTime(d.expiresAt))}</b>. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.`),
    ),
  };
}

// ---------------------------------------------------------------- đăng ký

export interface TemplateDef {
  render: (d: any) => Rendered;
  recipient: (d: any) => string;
  /** true: mỗi booking chỉ gửi một lần (chống trùng theo bookingId + loại email) */
  oncePerBooking: boolean;
}

const toContact = (d: { contact: { email: string } }) => d.contact.email;

export const TEMPLATES: Record<string, TemplateDef> = {
  [Events.BookingCreated]: { render: created, recipient: toContact, oncePerBooking: true },
  [Events.BookingConfirmed]: { render: confirmed, recipient: toContact, oncePerBooking: true },
  [Events.BookingCancelled]: { render: cancelled, recipient: toContact, oncePerBooking: true },
  [Events.BookingRefunded]: { render: refunded, recipient: toContact, oncePerBooking: false },
  [Events.BookingScheduleChanged]: { render: scheduleChanged, recipient: toContact, oncePerBooking: false },
  [Events.BookingCheckedIn]: { render: checkedIn, recipient: toContact, oncePerBooking: false },
  [Events.BookingCheckinOpened]: { render: checkinOpened, recipient: toContact, oncePerBooking: false },
  [Events.BookingChanged]: { render: changed, recipient: toContact, oncePerBooking: false },
  [Events.AuthPasswordResetRequested]: { render: passwordReset, recipient: (d: PasswordResetRequestedData) => d.email, oncePerBooking: false },
};
