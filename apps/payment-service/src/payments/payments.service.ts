import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Counter } from 'prom-client';
import { conflict, enqueueEvent, env, Events, notFound, paging, PaymentFailedData, PaymentSucceededData, RequestUser, vnDayRange } from '@fb/common';
import { Payment, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma.service';
import { BookingClient } from '../booking.client';
import { buildPaymentUrl, ipnReply, isPaid, parseVnpDate, responseMessage, verify, VnpParams, vnpDate } from '../vnpay';
import { AdminPaymentsQuery, CreatePaymentDto, PagingQuery } from './payments.dto';

export const paymentCounter = new Counter({
  name: 'payments_total',
  help: 'Giao dịch thanh toán theo kết quả (created, success, failed) và mục đích',
  labelNames: ['result', 'purpose'],
});

export const ipnCounter = new Counter({
  name: 'vnpay_ipn_total',
  help: 'IPN VNPay nhận được theo RspCode trả về',
  labelNames: ['code'],
});

/** Trạng thái payment còn nhận kết quả từ IPN (UC24 bước 3). */
const OPEN: Payment['status'][] = ['PENDING', 'CANCELLED', 'EXPIRED'];
/** Khoảng thời gian dùng lại URL thanh toán PENDING cũ (5 phút) */
const REUSE_URL_MS = 5 * 60_000;

export function vnpayConfig() {
  const publicBase = env('PUBLIC_BASE_URL', 'http://localhost:8080').replace(/\/$/, '');
  return {
    // Chưa có credential vẫn cho chạy (dev): URL bị VNPay từ chối nhưng IPN giả lập vẫn test được
    tmnCode: process.env.VNPAY_TMN_CODE ?? '',
    secret: process.env.VNPAY_HASH_SECRET ?? '',
    payUrl: env('VNPAY_PAYMENT_URL', 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html'),
    apiUrl: env('VNPAY_API_URL', 'https://sandbox.vnpaytest.vn/merchant_webapi/api/transaction'),
    returnUrl: env('VNPAY_RETURN_URL', `${publicBase}/payment/result`),
    refundMode: (env('VNPAY_REFUND_MODE', 'api').toLowerCase() === 'record' ? 'RECORD' : 'API') as 'API' | 'RECORD',
  };
}

@Injectable()
export class PaymentsService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Payments');

  constructor(private readonly prisma: PrismaService, private readonly bookings: BookingClient) {}

  onApplicationBootstrap() {
    const c = vnpayConfig();
    if (!c.tmnCode || !c.secret) this.logger.warn('VNPAY_TMN_CODE / VNPAY_HASH_SECRET chưa cấu hình: URL thanh toán sẽ bị VNPay từ chối');
    this.logger.log(`VNPay return URL ${c.returnUrl}, refund mode ${c.refundMode}`);
  }

  // ================================================================= P1 · UC23 tạo URL thanh toán

  async create(user: RequestUser, dto: CreatePaymentDto, ip: string) {
    // Không tin số tiền từ FE: lấy từ booking (BI1) hoặc yêu cầu đổi chuyến (BI2).
    const target = dto.changeId ? await this.bookings.change(dto.bookingId, dto.changeId) : await this.bookings.booking(dto.bookingId);
    if (target.userId !== user.id) throw notFound('BOOKING_NOT_FOUND', 'Không tìm thấy booking');
    if (!target.payable) {
      throw dto.changeId
        ? conflict('CHANGE_NOT_PAYABLE', 'Yêu cầu đổi chuyến không còn chờ thanh toán hoặc đã hết hạn')
        : conflict('BOOKING_NOT_PAYABLE', 'Booking không còn chờ thanh toán hoặc đã hết hạn');
    }
    const amount = 'totalAmount' in target ? target.totalAmount : target.amount;
    const purpose = dto.changeId ? 'CHANGE' : 'BOOKING';
    const expiresAt = new Date(target.expiresAt);
    const now = new Date();
    const cfg = vnpayConfig();

    return this.prisma.$transaction(async (tx) => {
      // Khóa theo booking: hai request tạo URL cùng lúc không sinh hai payment PENDING.
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${dto.bookingId}))) l`;
      const pending = await tx.payment.findMany({ where: { bookingId: dto.bookingId, changeId: dto.changeId ?? null, status: 'PENDING' } });
      // Dùng lại URL cũ chỉ khi cùng số tiền và vừa tạo trong REUSE_URL_MS (khách bấm thanh toán hai lần).
      // Quá thời gian đó thì tạo giao dịch mới: VNPay có thể đã khóa giao dịch cũ (nhập sai thẻ 3 lần, khách hủy...).
      const same = pending.find(
        (p) => p.amount === amount && p.expiresAt.getTime() === expiresAt.getTime() && now.getTime() - p.createdAt.getTime() < REUSE_URL_MS,
      );
      if (same) return this.urlView(same, true);
      // Tổng tiền đã đổi (chọn thêm ghế/dịch vụ) hoặc URL cũ đã quá hạn dùng lại: hủy URL cũ, tạo URL mới (UC23 ngoại lệ).
      // Payment CANCELLED vẫn nhận IPN thành công nếu khách lỡ trả bằng URL cũ (xem OPEN).
      if (pending.length) await tx.payment.updateMany({ where: { id: { in: pending.map((p) => p.id) }, status: 'PENDING' }, data: { status: 'CANCELLED' } });

      const txnRef = `${target.pnr}${now.getTime().toString(36).toUpperCase()}`;
      const payUrl = buildPaymentUrl({
        baseUrl: cfg.payUrl,
        tmnCode: cfg.tmnCode,
        secret: cfg.secret,
        amount,
        txnRef,
        orderInfo: `${purpose === 'CHANGE' ? 'Thanh toan doi chuyen' : 'Thanh toan dat ve'} PNR ${target.pnr}`,
        returnUrl: cfg.returnUrl,
        ipAddr: ip,
        createDate: now,
        expireDate: expiresAt,
        locale: dto.locale,
        bankCode: dto.bankCode,
      });
      const p = await tx.payment.create({
        data: {
          bookingId: dto.bookingId,
          changeId: dto.changeId ?? null,
          userId: user.id,
          pnr: target.pnr,
          purpose,
          amount,
          txnRef,
          vnpCreateDate: vnpDate(now),
          payUrl,
          expiresAt,
        },
      });
      paymentCounter.inc({ result: 'created', purpose });
      return this.urlView(p, false);
    });
  }

  private urlView(p: Payment, reused: boolean) {
    return { paymentId: p.id, paymentUrl: p.payUrl, txnRef: p.txnRef, purpose: p.purpose, amount: p.amount, expiresAt: p.expiresAt, reused };
  }

  // ================================================================= P2 · UC24 IPN

  /**
   * VNPay gọi server-to-server. Luôn trả HTTP 200 với RspCode theo chuẩn VNPay:
   * 97 sai chữ ký, 01 không thấy giao dịch, 04 sai số tiền, 02 đã xử lý (không phát lại event), 00 thành công.
   * Cập nhật payment và ghi event vào outbox trong cùng transaction.
   */
  async ipn(q: VnpParams) {
    const reply = await this.handleIpn(q).catch((e) => {
      this.logger.error(`IPN error: ${(e as Error).message}`);
      return ipnReply('99');
    });
    ipnCounter.inc({ code: reply.RspCode });
    this.logger.log(`IPN ${q.vnp_TxnRef} code=${q.vnp_ResponseCode} -> ${reply.RspCode}`);
    return reply;
  }

  private async handleIpn(q: VnpParams) {
    if (!verify(q, vnpayConfig().secret)) return ipnReply('97');
    const p = await this.prisma.payment.findUnique({ where: { txnRef: String(q.vnp_TxnRef ?? '') } });
    if (!p) return ipnReply('01');
    if (Number(q.vnp_Amount) !== p.amount * 100) return ipnReply('04');
    if (!OPEN.includes(p.status)) return ipnReply('02');

    const paid = isPaid(q);
    const paidAt = q.vnp_PayDate ? parseVnpDate(String(q.vnp_PayDate)) : new Date();
    const applied = await this.prisma.$transaction(async (tx) => {
      const won = await tx.payment.updateMany({
        where: { id: p.id, status: { in: OPEN } },
        data: {
          status: paid ? 'SUCCESS' : 'FAILED',
          vnpTransactionNo: q.vnp_TransactionNo ? String(q.vnp_TransactionNo) : null,
          vnpResponseCode: String(q.vnp_ResponseCode ?? ''),
          bankCode: q.vnp_BankCode ? String(q.vnp_BankCode) : null,
          cardType: q.vnp_CardType ? String(q.vnp_CardType) : null,
          vnpPayDate: q.vnp_PayDate ? String(q.vnp_PayDate) : null,
          paidAt: paid ? paidAt : null,
        },
      });
      if (!won.count) return false; // IPN trùng đến cùng lúc: bên kia đã xử lý
      if (paid) {
        await enqueueEvent(tx, Events.PaymentSucceeded, {
          bookingId: p.bookingId,
          paymentId: p.id,
          purpose: p.purpose,
          changeId: p.changeId,
          amount: p.amount,
          paidAt: paidAt.toISOString(),
        } satisfies PaymentSucceededData);
      } else {
        await enqueueEvent(tx, Events.PaymentFailed, {
          bookingId: p.bookingId,
          paymentId: p.id,
          reason: `${q.vnp_ResponseCode}: ${responseMessage(String(q.vnp_ResponseCode))}`,
        } satisfies PaymentFailedData);
      }
      return true;
    });
    if (!applied) return ipnReply('02');
    paymentCounter.inc({ result: paid ? 'success' : 'failed', purpose: p.purpose });
    return ipnReply('00');
  }

  // ================================================================= P3 · return URL

  /** Chỉ để FE hiển thị kết quả. Trạng thái chính thức luôn lấy từ IPN. */
  async returnResult(q: VnpParams) {
    const valid = verify(q, vnpayConfig().secret);
    const p = q.vnp_TxnRef ? await this.prisma.payment.findUnique({ where: { txnRef: String(q.vnp_TxnRef) } }) : null;
    const code = q.vnp_ResponseCode ? String(q.vnp_ResponseCode) : null;
    return {
      valid,
      success: valid && isPaid(q),
      responseCode: code,
      message: valid ? responseMessage(code) : 'Chữ ký không hợp lệ, không thể xác nhận kết quả',
      payment: p && valid ? this.view(p) : null,
    };
  }

  // ================================================================= P4, P5, P6 · UC26 lịch sử

  async mine(user: RequestUser, q: PagingQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: Prisma.PaymentWhereInput = { userId: user.id, status: { not: 'CANCELLED' } };
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { refunds: true } }),
      this.prisma.payment.count({ where }),
    ]);
    return { data: rows.map((p) => this.view(p)), meta: { page, limit, total } };
  }

  async forBooking(user: RequestUser, bookingId: string) {
    const rows = await this.prisma.payment.findMany({
      where: { bookingId, ...(user.role === 'ADMIN' ? {} : { userId: user.id }) },
      orderBy: { createdAt: 'desc' },
      include: { refunds: true },
    });
    return rows.map((p) => this.view(p));
  }

  async adminList(q: AdminPaymentsQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: Prisma.PaymentWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.bookingId ? { bookingId: q.bookingId } : {}),
      ...(q.pnr ? { pnr: q.pnr.toUpperCase() } : {}),
      ...(q.txnRef ? { txnRef: q.txnRef } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: vnDayRange(q.from)[0] } : {}), ...(q.to ? { lt: vnDayRange(q.to)[1] } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { refunds: true } }),
      this.prisma.payment.count({ where }),
    ]);
    return { data: rows.map((p) => ({ ...this.view(p), userId: p.userId })), meta: { page, limit, total } };
  }

  view(p: Payment & { refunds?: { id: string; amount: number; status: string; reason: string; processedAt: Date | null; createdAt: Date }[] }) {
    return {
      id: p.id,
      bookingId: p.bookingId,
      changeId: p.changeId,
      pnr: p.pnr,
      purpose: p.purpose,
      amount: p.amount,
      status: p.status,
      txnRef: p.txnRef,
      vnpTransactionNo: p.vnpTransactionNo,
      responseCode: p.vnpResponseCode,
      responseMessage: p.vnpResponseCode ? responseMessage(p.vnpResponseCode) : null,
      bankCode: p.bankCode,
      cardType: p.cardType,
      paidAt: p.paidAt,
      refundedAmount: p.refundedAmount,
      rejectReason: p.rejectReason,
      expiresAt: p.expiresAt,
      createdAt: p.createdAt,
      // Chỉ trả lại URL khi còn dùng được
      paymentUrl: p.status === 'PENDING' && p.expiresAt > new Date() ? p.payUrl : null,
      refunds: p.refunds?.map((r) => ({ id: r.id, amount: r.amount, status: r.status, reason: r.reason, processedAt: r.processedAt, createdAt: r.createdAt })),
    };
  }

  // ================================================================= job

  /** PENDING quá hạn mà không có IPN → EXPIRED (IPN đến muộn vẫn được nhận, xem OPEN). */
  async expireStale() {
    const r = await this.prisma.payment.updateMany({ where: { status: 'PENDING', expiresAt: { lt: new Date(Date.now() - 5 * 60_000) } }, data: { status: 'EXPIRED' } });
    if (r.count) this.logger.log(`expired ${r.count} pending payment(s)`);
  }
}
