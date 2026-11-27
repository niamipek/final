// node vnp.js <paymentUrl> <responseCode> [amountOverride] [badSig]
// Giả lập VNPay: in ra query string IPN/return đã ký từ một paymentUrl do P1 trả về (dev, không cần sandbox).
const path = require('path');
const root = path.resolve(__dirname, '../..');
const { loadDevEnv } = require(path.join(root, 'libs/common/dist'));
loadDevEnv(path.join(root, 'apps/payment-service'));
const { canonicalQuery, sign, vnpDate } = require(path.join(root, 'apps/payment-service/dist/vnpay'));

const [url, code = '00', amount, bad] = process.argv.slice(2);
const req = Object.fromEntries(new URL(url).searchParams);
const q = {
  vnp_Amount: amount ? Number(amount) * 100 : req.vnp_Amount,
  vnp_BankCode: 'NCB',
  vnp_BankTranNo: code === '00' ? `VNP${Date.now()}` : undefined,
  vnp_CardType: 'ATM',
  vnp_OrderInfo: req.vnp_OrderInfo,
  vnp_PayDate: vnpDate(new Date()),
  vnp_ResponseCode: code,
  vnp_TmnCode: req.vnp_TmnCode,
  vnp_TransactionNo: code === '00' ? String(14000000 + Math.floor(Math.random() * 999999)) : '0',
  vnp_TransactionStatus: code === '00' ? '00' : '02',
  vnp_TxnRef: req.vnp_TxnRef,
};
const secret = process.env.VNPAY_HASH_SECRET || '';
const hash = bad ? 'deadbeef' : sign(q, secret);
console.log(`${canonicalQuery(q)}&vnp_SecureHash=${hash}`);
