/**
 * Ký và kiểm tra chữ ký VNPay (API 2.1.0), viết thành hàm thuần để unit test.
 * Tài liệu: https://sandbox.vnpaytest.vn/apis/docs/thanh-toan-pay/pay.html
 *
 * Chuỗi ký của URL thanh toán / IPN / return:
 *   1. bỏ vnp_SecureHash, vnp_SecureHashType và tham số rỗng;
 *   2. sắp xếp key theo thứ tự chữ cái;
 *   3. key=value nối bằng `&`, value được encodeURIComponent và khoảng trắng thành `+`
 *      (giống `urlencode` của PHP, VNPay ký theo cách này);
 *   4. HMAC-SHA512 với hash secret, dạng hex.
 */
import { createHmac, timingSafeEqual } from 'crypto';

export type VnpParams = Record<string, string | number | undefined | null>;

const VN_OFFSET_MS = 7 * 3600_000;

/** yyyyMMddHHmmss theo giờ Việt Nam (VNPay yêu cầu GMT+7). */
export function vnpDate(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/** Ngược lại của vnpDate. */
export function parseVnpDate(s: string): Date {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) throw new Error(`Invalid VNPay date ${s}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - VN_OFFSET_MS);
}

const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');

/** Chuỗi query đã sắp xếp, dùng cho cả chuỗi ký và URL. */
export function canonicalQuery(params: VnpParams): string {
  return Object.keys(params)
    .filter((k) => k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType')
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${enc(k)}=${enc(String(params[k]))}`)
    .join('&');
}

export const hmac512 = (secret: string, data: string) => createHmac('sha512', secret).update(data, 'utf8').digest('hex');

export function sign(params: VnpParams, secret: string): string {
  return hmac512(secret, canonicalQuery(params));
}

/** Kiểm tra vnp_SecureHash của IPN / return URL. So sánh thời gian hằng để tránh timing attack. */
export function verify(query: VnpParams, secret: string): boolean {
  const given = String(query.vnp_SecureHash ?? '').toLowerCase();
  if (!given) return false;
  const expected = sign(query, secret);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface PayUrlInput {
  baseUrl: string;
  tmnCode: string;
  secret: string;
  amount: number;
  txnRef: string;
  orderInfo: string;
  returnUrl: string;
  ipAddr: string;
  createDate: Date;
  expireDate: Date;
  locale?: 'vn' | 'en';
  bankCode?: string;
}

export function buildPaymentUrl(i: PayUrlInput): string {
  const params: VnpParams = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: i.tmnCode,
    vnp_Amount: i.amount * 100,
    vnp_CurrCode: 'VND',
    vnp_TxnRef: i.txnRef,
    vnp_OrderInfo: toAscii(i.orderInfo),
    vnp_OrderType: 'other',
    vnp_Locale: i.locale ?? 'vn',
    vnp_ReturnUrl: i.returnUrl,
    vnp_IpAddr: i.ipAddr,
    vnp_CreateDate: vnpDate(i.createDate),
    vnp_ExpireDate: vnpDate(i.expireDate),
    vnp_BankCode: i.bankCode,
  };
  const query = canonicalQuery(params);
  return `${i.baseUrl}?${query}&vnp_SecureHash=${hmac512(i.secret, query)}`;
}

/** VNPay yêu cầu vnp_OrderInfo không dấu, không ký tự đặc biệt. */
export function toAscii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** IP client cho vnp_IpAddr: VNPay chỉ nhận IPv4/IPv6 dạng chữ, bỏ tiền tố `::ffff:`. */
export function clientIp(forwardedFor: string | string[] | undefined, remote?: string): string {
  const first = (Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor)?.split(',')[0]?.trim();
  const ip = (first || remote || '127.0.0.1').replace(/^::ffff:/, '');
  return ip === '::1' ? '127.0.0.1' : ip;
}

// ------------------------------------------------------------------ IPN

export type IpnCode = '00' | '01' | '02' | '04' | '97' | '99';

export const IPN_MESSAGES: Record<IpnCode, string> = {
  '00': 'Confirm Success',
  '01': 'Order not found',
  '02': 'Order already confirmed',
  '04': 'Invalid amount',
  '97': 'Invalid signature',
  '99': 'Unknown error',
};

export const ipnReply = (code: IpnCode) => ({ RspCode: code, Message: IPN_MESSAGES[code] });

/** Giao dịch thành công khi cả vnp_ResponseCode và vnp_TransactionStatus đều là 00. */
export function isPaid(q: VnpParams): boolean {
  return String(q.vnp_ResponseCode) === '00' && (q.vnp_TransactionStatus === undefined || String(q.vnp_TransactionStatus) === '00');
}

/** Thông báo cho người dùng theo vnp_ResponseCode (bảng mã của VNPay). */
export const RESPONSE_MESSAGES: Record<string, string> = {
  '00': 'Giao dịch thành công',
  '07': 'Trừ tiền thành công, giao dịch bị nghi ngờ (liên quan tới lừa đảo, giao dịch bất thường)',
  '09': 'Thẻ/Tài khoản chưa đăng ký dịch vụ InternetBanking',
  '10': 'Xác thực thông tin thẻ/tài khoản không đúng quá 3 lần',
  '11': 'Đã hết hạn chờ thanh toán',
  '12': 'Thẻ/Tài khoản bị khóa',
  '13': 'Nhập sai mật khẩu xác thực giao dịch (OTP)',
  '24': 'Khách hàng hủy giao dịch',
  '51': 'Tài khoản không đủ số dư',
  '65': 'Tài khoản đã vượt quá hạn mức giao dịch trong ngày',
  '75': 'Ngân hàng thanh toán đang bảo trì',
  '79': 'Nhập sai mật khẩu thanh toán quá số lần quy định',
  '99': 'Lỗi không xác định',
};

export const responseMessage = (code?: string | null) => (code ? RESPONSE_MESSAGES[code] ?? `Mã lỗi VNPay ${code}` : 'Chưa có kết quả');

// ------------------------------------------------------------------ refund API

export interface RefundRequestInput {
  tmnCode: string;
  secret: string;
  requestId: string;
  txnRef: string;
  amount: number;
  /** 02: hoàn toàn phần, 03: hoàn một phần */
  transactionType: '02' | '03';
  transactionNo: string;
  /** vnp_CreateDate của giao dịch thanh toán gốc */
  transactionDate: string;
  createBy: string;
  ipAddr: string;
  orderInfo: string;
  now: Date;
}

/**
 * Body JSON của API hoàn tiền (vnp_Command=refund). Chữ ký là HMAC-SHA512 của các trường nối bằng `|`
 * theo đúng thứ tự VNPay quy định.
 */
export function buildRefundRequest(i: RefundRequestInput) {
  const body = {
    vnp_RequestId: i.requestId,
    vnp_Version: '2.1.0',
    vnp_Command: 'refund',
    vnp_TmnCode: i.tmnCode,
    vnp_TransactionType: i.transactionType,
    vnp_TxnRef: i.txnRef,
    vnp_Amount: i.amount * 100,
    vnp_TransactionNo: i.transactionNo,
    vnp_TransactionDate: i.transactionDate,
    vnp_CreateBy: i.createBy,
    vnp_CreateDate: vnpDate(i.now),
    vnp_IpAddr: i.ipAddr,
    vnp_OrderInfo: toAscii(i.orderInfo),
  };
  const data = [
    body.vnp_RequestId,
    body.vnp_Version,
    body.vnp_Command,
    body.vnp_TmnCode,
    body.vnp_TransactionType,
    body.vnp_TxnRef,
    body.vnp_Amount,
    body.vnp_TransactionNo,
    body.vnp_TransactionDate,
    body.vnp_CreateBy,
    body.vnp_CreateDate,
    body.vnp_IpAddr,
    body.vnp_OrderInfo,
  ].join('|');
  return { ...body, vnp_SecureHash: hmac512(i.secret, data) };
}

/** Kiểm tra chữ ký phản hồi của API hoàn tiền. */
export function verifyRefundResponse(r: Record<string, unknown>, secret: string): boolean {
  const s = (k: string) => (r[k] === undefined || r[k] === null ? '' : String(r[k]));
  const data = [
    'vnp_ResponseId',
    'vnp_Command',
    'vnp_ResponseCode',
    'vnp_Message',
    'vnp_TmnCode',
    'vnp_TxnRef',
    'vnp_Amount',
    'vnp_BankCode',
    'vnp_PayDate',
    'vnp_TransactionNo',
    'vnp_TransactionType',
    'vnp_TransactionStatus',
    'vnp_OrderInfo',
  ]
    .map(s)
    .join('|');
  return s('vnp_SecureHash').toLowerCase() === hmac512(secret, data);
}

/** Chia số tiền cần hoàn cho các giao dịch đã thanh toán (giao dịch mới nhất trước), không vượt phần còn lại của mỗi giao dịch. */
export function allocateRefund(amount: number, payments: { id: string; remaining: number }[]): { allocations: { paymentId: string; amount: number }[]; uncovered: number } {
  let left = amount;
  const allocations: { paymentId: string; amount: number }[] = [];
  for (const p of payments) {
    if (left <= 0) break;
    const take = Math.min(left, p.remaining);
    if (take > 0) {
      allocations.push({ paymentId: p.id, amount: take });
      left -= take;
    }
  }
  return { allocations, uncovered: left };
}
