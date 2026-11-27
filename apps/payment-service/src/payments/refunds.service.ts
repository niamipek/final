import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { randomUUID } from 'crypto';
import { Counter } from 'prom-client';
import { conflict, enqueueEvent, Events, notFound, paging, PaymentRefundedData } from '@fb/common';
import { Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma.service';
import { allocateRefund, buildRefundRequest, verifyRefundResponse } from '../vnpay';
import { AdminRefundsQuery } from './payments.dto';
import { vnpayConfig } from './payments.service';

type Tx = Prisma.TransactionClient;

export const refundCounter = new Counter({
  name: 'refunds_total',
  help: 'Khoản hoàn tiền theo kết quả xử lý (processed, failed)',
  labelNames: ['status', 'mode'],
});

export interface RefundRequest {
  /** eventId của event yêu cầu hoàn: gom các refund cùng một yêu cầu */
  groupRef: string;
  bookingId: string;
  amount: number;
  reason: string;
  /** Hoàn đúng một giao dịch (booking.payment_rejected). Bỏ trống: chia cho các giao dịch đã trả của booking. */
  paymentId?: string;
}

/**
 * Hoàn tiền (UC18, UC19, UC25). Payment không tự tính số tiền hoàn: dùng số booking gửi trong event.
 * - Tạo dòng `refunds` trong transaction của consumer (cùng claimEvent), xử lý gọi VNPay SAU khi commit.
 * - Một yêu cầu có thể chia cho nhiều giao dịch (tiền vé + tiền đổi chuyến), vì VNPay chỉ hoàn trên từng giao dịch.
 * - `payment.refunded` phát MỘT lần khi mọi refund của yêu cầu đã PROCESSED, với tổng số tiền.
 * - VNPay lỗi → FAILED, admin xử lý lại (P8).
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger('Refunds');

  constructor(private readonly prisma: PrismaService) {}

  /** Gọi trong transaction của consumer. Trả về id các refund cần xử lý sau khi commit. */
  async request(tx: Tx, r: RefundRequest): Promise<string[]> {
    if (r.paymentId) {
      await tx.payment.updateMany({ where: { id: r.paymentId }, data: { rejectedAt: new Date(), rejectReason: r.reason } });
    }
    // Khoản bị booking từ chối đã có refund riêng, không phải tiền của booking nên không chia vào.
    // Mọi refund (kể cả FAILED, đang chờ admin xử lý lại) đều giữ phần tiền của giao dịch.
    const payments = await tx.payment.findMany({
      where: r.paymentId ? { id: r.paymentId } : { bookingId: r.bookingId, status: { in: ['SUCCESS', 'REFUNDED'] }, rejectedAt: null },
      include: { refunds: true },
      orderBy: { paidAt: 'desc' },
    });
    const candidates = payments
      .filter((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED')
      .map((p) => ({ id: p.id, remaining: p.amount - p.refunds.reduce((s, x) => s + x.amount, 0) }));
    const { allocations, uncovered } = allocateRefund(r.amount, candidates);

    const ids: string[] = [];
    for (const a of allocations) {
      const row = await tx.refund.create({ data: { paymentId: a.paymentId, bookingId: r.bookingId, groupRef: r.groupRef, amount: a.amount, reason: r.reason } });
      ids.push(row.id);
    }
    if (uncovered > 0) {
      await tx.refund.create({
        data: {
          bookingId: r.bookingId,
          groupRef: r.groupRef,
          amount: uncovered,
          reason: r.reason,
          status: 'FAILED',
          message: 'Không tìm thấy giao dịch thanh toán đủ để hoàn, cần xử lý thủ công',
        },
      });
      refundCounter.inc({ status: 'failed', mode: 'none' });
      this.logger.warn(`booking ${r.bookingId}: ${uncovered}đ không có giao dịch để hoàn`);
    }
    return ids;
  }

  /** Xử lý một refund PENDING (hoặc FAILED khi admin bấm thử lại). An toàn khi gọi trùng: chỉ một lần giành được PROCESSING. */
  async process(id: string, allowFailed = false): Promise<void> {
    const claimed = await this.prisma.refund.updateMany({
      where: { id, status: { in: allowFailed ? ['PENDING', 'FAILED'] : ['PENDING'] }, paymentId: { not: null } },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });
    if (!claimed.count) return;
    const r = await this.prisma.refund.findUniqueOrThrow({ where: { id }, include: { payment: true } });
    const p = r.payment!;
    const cfg = vnpayConfig();

    let ok = false;
    let code: string | null = null;
    let message: string;
    if (cfg.refundMode === 'RECORD') {
      ok = true;
      message = 'Ghi nhận đã hoàn (VNPAY_REFUND_MODE=record)';
    } else if (!p.vnpTransactionNo) {
      message = 'Giao dịch không có vnp_TransactionNo, không gọi được API hoàn tiền';
    } else {
      try {
        const partial = r.amount < p.amount || p.refundedAmount > 0;
        const body = buildRefundRequest({
          tmnCode: cfg.tmnCode,
          secret: cfg.secret,
          requestId: randomUUID().replace(/-/g, '').slice(0, 32),
          txnRef: p.txnRef,
          amount: r.amount,
          transactionType: partial ? '03' : '02',
          transactionNo: p.vnpTransactionNo,
          transactionDate: p.vnpCreateDate,
          createBy: 'payment-service',
          ipAddr: '127.0.0.1',
          orderInfo: `Hoan tien PNR ${p.pnr}`,
          now: new Date(),
        });
        const res = await axios.post(cfg.apiUrl, body, { timeout: 10_000 });
        code = String(res.data?.vnp_ResponseCode ?? '');
        const signed = verifyRefundResponse(res.data ?? {}, cfg.secret);
        ok = code === '00' && signed;
        message = `${res.data?.vnp_Message ?? ''}${code === '00' && !signed ? ' (chữ ký phản hồi không hợp lệ)' : ''}`.trim() || `VNPay ${code}`;
      } catch (e) {
        message = `Lỗi gọi VNPay: ${(e as Error).message}`;
      }
    }

    if (!ok) {
      await this.prisma.refund.update({ where: { id }, data: { status: 'FAILED', mode: cfg.refundMode, vnpResponseCode: code, message } });
      refundCounter.inc({ status: 'failed', mode: cfg.refundMode });
      this.logger.warn(`refund ${id} (${r.amount}đ, ${p.txnRef}) FAILED: ${message}`);
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      // Khóa theo yêu cầu: refund cuối cùng của nhóm thấy đủ PROCESSED và phát event đúng một lần.
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${r.groupRef}))) l`;
      await tx.refund.update({ where: { id }, data: { status: 'PROCESSED', mode: cfg.refundMode, vnpResponseCode: code, message, processedAt: new Date() } });
      const paid = await tx.payment.update({ where: { id: p.id }, data: { refundedAmount: { increment: r.amount } } });
      if (paid.refundedAmount >= paid.amount) await tx.payment.update({ where: { id: p.id }, data: { status: 'REFUNDED' } });

      const group = await tx.refund.findMany({ where: { groupRef: r.groupRef }, orderBy: { createdAt: 'asc' } });
      if (group.every((g) => g.status === 'PROCESSED')) {
        await enqueueEvent(tx, Events.PaymentRefunded, {
          bookingId: r.bookingId,
          paymentId: group[0].paymentId!,
          refundId: group[0].id,
          amount: group.reduce((s, g) => s + g.amount, 0),
          reason: r.reason,
        } satisfies PaymentRefundedData);
      }
    });
    refundCounter.inc({ status: 'processed', mode: cfg.refundMode });
    this.logger.log(`refund ${id} (${r.amount}đ, ${p.txnRef}) PROCESSED [${cfg.refundMode}]`);
  }

  processMany(ids: string[]) {
    for (const id of ids) this.process(id).catch((e) => this.logger.error(`refund ${id}: ${(e as Error).message}`));
  }

  /** Lưới an toàn: refund PENDING bị bỏ dở (service tắt giữa chừng) được xử lý lại. */
  async processStale() {
    const rows = await this.prisma.refund.findMany({ where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - 30_000) } }, take: 20 });
    for (const r of rows) await this.process(r.id).catch((e) => this.logger.error(`refund ${r.id}: ${(e as Error).message}`));
  }

  // ================================================================= P7, P8 · UC25 admin

  async list(q: AdminRefundsQuery) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: Prisma.RefundWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.bookingId ? { bookingId: q.bookingId } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.refund.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { payment: { select: { pnr: true, txnRef: true, amount: true, vnpTransactionNo: true } } },
      }),
      this.prisma.refund.count({ where }),
    ]);
    return { data: rows, meta: { page, limit, total } };
  }

  async retry(id: string) {
    const r = await this.prisma.refund.findUnique({ where: { id } });
    if (!r) throw notFound('REFUND_NOT_FOUND', 'Không tìm thấy khoản hoàn tiền');
    if (r.status !== 'FAILED') throw conflict('REFUND_NOT_RETRYABLE', 'Chỉ xử lý lại được khoản hoàn tiền FAILED');
    if (!r.paymentId) throw conflict('REFUND_NOT_RETRYABLE', 'Khoản hoàn không gắn với giao dịch nào, cần hoàn thủ công ngoài hệ thống');
    await this.process(id, true);
    return this.prisma.refund.findUniqueOrThrow({ where: { id } });
  }
}
