import { createHmac } from 'crypto';
import {
  allocateRefund,
  buildPaymentUrl,
  buildRefundRequest,
  canonicalQuery,
  clientIp,
  isPaid,
  parseVnpDate,
  sign,
  toAscii,
  verify,
  verifyRefundResponse,
  vnpDate,
} from './vnpay';

const SECRET = 'TESTSECRETKEY0123456789';

describe('vnpDate: yyyyMMddHHmmss theo GMT+7', () => {
  it('đổi UTC sang giờ Việt Nam và ngược lại', () => {
    const d = new Date('2026-11-27T17:30:05Z');
    expect(vnpDate(d)).toBe('20261128003005');
    expect(parseVnpDate('20261128003005').toISOString()).toBe('2026-11-27T17:30:05.000Z');
  });
});

describe('canonicalQuery', () => {
  it('sắp xếp key, bỏ tham số rỗng và vnp_SecureHash, khoảng trắng thành +', () => {
    expect(canonicalQuery({ vnp_b: 'x y', vnp_a: 1, vnp_c: '', vnp_SecureHash: 'h', vnp_d: undefined })).toBe('vnp_a=1&vnp_b=x+y');
  });
  it('encode ký tự đặc biệt giống urlencode của PHP', () => {
    expect(canonicalQuery({ vnp_ReturnUrl: 'https://a.b/c?d=1&e=2' })).toBe('vnp_ReturnUrl=https%3A%2F%2Fa.b%2Fc%3Fd%3D1%26e%3D2');
  });
});

describe('ký và kiểm tra chữ ký', () => {
  const q = { vnp_Amount: '227000000', vnp_ResponseCode: '00', vnp_TxnRef: 'K7XQ2MABC', vnp_OrderInfo: 'Thanh toan dat ve PNR K7XQ2M' };

  it('chữ ký là HMAC-SHA512 hex của chuỗi canonical', () => {
    const expected = createHmac('sha512', SECRET).update(canonicalQuery(q)).digest('hex');
    expect(sign(q, SECRET)).toBe(expected);
  });

  it('verify đúng chữ ký (không phân biệt hoa thường), sai khi sửa tham số hoặc sai secret', () => {
    const signed = { ...q, vnp_SecureHash: sign(q, SECRET).toUpperCase(), vnp_SecureHashType: 'HmacSHA512' };
    expect(verify(signed, SECRET)).toBe(true);
    expect(verify({ ...signed, vnp_Amount: '100' }, SECRET)).toBe(false);
    expect(verify(signed, 'OTHER')).toBe(false);
    expect(verify(q, SECRET)).toBe(false);
  });
});

describe('buildPaymentUrl', () => {
  const url = buildPaymentUrl({
    baseUrl: 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html',
    tmnCode: 'TMN01',
    secret: SECRET,
    amount: 2_270_000,
    txnRef: 'K7XQ2MABC',
    orderInfo: 'Thanh toán đặt vé PNR K7XQ2M',
    returnUrl: 'https://demo.ngrok-free.app/payment/result',
    ipAddr: '1.2.3.4',
    createDate: new Date('2026-11-27T05:00:00Z'),
    expireDate: new Date('2026-11-27T05:15:00Z'),
  });
  const params = Object.fromEntries(new URL(url).searchParams);

  it('số tiền × 100, thời gian GMT+7, OrderInfo không dấu, version 2.1.0', () => {
    expect(params.vnp_Amount).toBe('227000000');
    expect(params.vnp_CreateDate).toBe('20261127120000');
    expect(params.vnp_ExpireDate).toBe('20261127121500');
    expect(params.vnp_OrderInfo).toBe('Thanh toan dat ve PNR K7XQ2M');
    expect(params.vnp_Version).toBe('2.1.0');
    expect(params.vnp_Command).toBe('pay');
  });

  it('URL tạo ra tự kiểm tra được chữ ký', () => {
    expect(verify(params, SECRET)).toBe(true);
  });
});

describe('IPN helpers', () => {
  it('isPaid cần cả ResponseCode và TransactionStatus là 00', () => {
    expect(isPaid({ vnp_ResponseCode: '00', vnp_TransactionStatus: '00' })).toBe(true);
    expect(isPaid({ vnp_ResponseCode: '00', vnp_TransactionStatus: '02' })).toBe(false);
    expect(isPaid({ vnp_ResponseCode: '24' })).toBe(false);
  });
  it('toAscii bỏ dấu tiếng Việt và ký tự đặc biệt', () => {
    expect(toAscii('Hoàn tiền: Đặng Thùy Linh #1')).toBe('Hoan tien Dang Thuy Linh 1');
  });
  it('clientIp lấy IP đầu của X-Forwarded-For, chuẩn hóa IPv6 loopback', () => {
    expect(clientIp('1.1.1.1, 10.0.0.2', '10.0.0.3')).toBe('1.1.1.1');
    expect(clientIp(undefined, '::ffff:172.18.0.5')).toBe('172.18.0.5');
    expect(clientIp(undefined, '::1')).toBe('127.0.0.1');
  });
});

describe('refund API', () => {
  it('chữ ký request là HMAC các trường nối bằng | đúng thứ tự VNPay', () => {
    const now = new Date('2026-11-27T05:00:00Z');
    const body = buildRefundRequest({
      tmnCode: 'TMN01',
      secret: SECRET,
      requestId: 'req1',
      txnRef: 'K7XQ2MABC',
      amount: 2_190_000,
      transactionType: '03',
      transactionNo: '14000001',
      transactionDate: '20261127100000',
      createBy: 'payment-service',
      ipAddr: '127.0.0.1',
      orderInfo: 'Hoàn tiền PNR K7XQ2M',
      now,
    });
    const data = 'req1|2.1.0|refund|TMN01|03|K7XQ2MABC|219000000|14000001|20261127100000|payment-service|20261127120000|127.0.0.1|Hoan tien PNR K7XQ2M';
    expect(body.vnp_SecureHash).toBe(createHmac('sha512', SECRET).update(data).digest('hex'));
  });

  it('kiểm tra chữ ký phản hồi', () => {
    const r: Record<string, string> = {
      vnp_ResponseId: 'r1', vnp_Command: 'refund', vnp_ResponseCode: '00', vnp_Message: 'Refund success', vnp_TmnCode: 'TMN01',
      vnp_TxnRef: 'K7XQ2MABC', vnp_Amount: '219000000', vnp_BankCode: 'NCB', vnp_PayDate: '20261127120500', vnp_TransactionNo: '14000002',
      vnp_TransactionType: '03', vnp_TransactionStatus: '05', vnp_OrderInfo: 'Hoan tien PNR K7XQ2M',
    };
    const data = Object.values(r).join('|');
    expect(verifyRefundResponse({ ...r, vnp_SecureHash: createHmac('sha512', SECRET).update(data).digest('hex') }, SECRET)).toBe(true);
    expect(verifyRefundResponse({ ...r, vnp_Amount: '1', vnp_SecureHash: createHmac('sha512', SECRET).update(data).digest('hex') }, SECRET)).toBe(false);
  });
});

describe('allocateRefund: chia tiền hoàn cho nhiều giao dịch', () => {
  it('hoàn tiền vé + tiền đổi chuyến qua 2 giao dịch', () => {
    expect(allocateRefund(2_000_000, [{ id: 'change', remaining: 650_000 }, { id: 'booking', remaining: 1_770_000 }])).toEqual({
      allocations: [{ paymentId: 'change', amount: 650_000 }, { paymentId: 'booking', amount: 1_350_000 }],
      uncovered: 0,
    });
  });
  it('báo phần không có giao dịch để hoàn', () => {
    expect(allocateRefund(500_000, [{ id: 'a', remaining: 200_000 }, { id: 'b', remaining: 0 }])).toEqual({ allocations: [{ paymentId: 'a', amount: 200_000 }], uncovered: 300_000 });
  });
});
