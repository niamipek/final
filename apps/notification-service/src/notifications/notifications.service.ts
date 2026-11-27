import { Injectable, Logger } from '@nestjs/common';
import { Counter } from 'prom-client';
import { conflict, EventEnvelope, Events, notFound, paging } from '@fb/common';
import { NotificationLog, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma.service';
import { TEMPLATES } from '../templates';
import { Mailer } from './mailer';

export const emailCounter = new Counter({
  name: 'emails_total',
  help: 'Email theo loại event và kết quả gửi (sent, failed, duplicate)',
  labelNames: ['type', 'status'],
});

const MAX_AUTO_ATTEMPTS = 3;

/** Danh sách cho admin: không trả payload (có thể chứa thông tin hành khách). */
const LIST_FIELDS = {
  id: true,
  eventId: true,
  eventType: true,
  bookingId: true,
  pnr: true,
  recipient: true,
  subject: true,
  status: true,
  transport: true,
  error: true,
  attempts: true,
  sentAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.NotificationLogSelect;

/** Không lưu OTP vào log (UC05). Email đặt lại mật khẩu vì vậy không gửi lại được; người dùng yêu cầu mã mới. */
function sanitize(type: string, data: any) {
  if (type === Events.AuthPasswordResetRequested) {
    const { otp: _otp, ...rest } = data;
    return rest;
  }
  return data;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(private readonly prisma: PrismaService, private readonly mailer: Mailer) {}

  /**
   * Nhận một event → ghi log (chống trùng theo dedupeKey) → gửi email.
   * Lỗi SMTP không ném ra (tránh retry cả event): log FAILED, job tự gửi lại tối đa 3 lần, sau đó admin gửi lại (N2).
   * Lỗi DB thì ném ra để RabbitMQ retry rồi đưa vào DLQ.
   */
  async handle(e: EventEnvelope) {
    const def = TEMPLATES[e.type];
    if (!def) return;
    const d = e.data as any;
    const bookingId: string | null = d.bookingId ?? null;
    const dedupeKey = def.oncePerBooking && bookingId ? `${e.type}:${bookingId}` : `${e.type}:${e.eventId}`;
    const rendered = def.render(d);

    let log: NotificationLog;
    try {
      log = await this.prisma.notificationLog.create({
        data: {
          dedupeKey,
          eventId: e.eventId,
          eventType: e.type,
          bookingId,
          pnr: d.pnr ?? null,
          recipient: def.recipient(d),
          subject: rendered.subject,
          payload: sanitize(e.type, d),
        },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code !== 'P2002') throw err;
      const existing = await this.prisma.notificationLog.findUniqueOrThrow({ where: { dedupeKey } });
      // Đã gửi, hoặc đang có tiến trình khác gửi: bỏ qua. FAILED thì để job/admin gửi lại.
      emailCounter.inc({ type: e.type, status: 'duplicate' });
      this.logger.log(`skip duplicate email ${dedupeKey} (${existing.status})`);
      return;
    }
    await this.deliver(log, rendered);
  }

  private async deliver(log: NotificationLog, rendered = TEMPLATES[log.eventType].render(log.payload)) {
    await this.prisma.notificationLog.update({ where: { id: log.id }, data: { status: 'PENDING', attempts: { increment: 1 } } });
    try {
      const r = await this.mailer.send(log.recipient, rendered, log.id);
      await this.prisma.notificationLog.update({
        where: { id: log.id },
        data: { status: 'SENT', transport: r.transport, messageId: r.messageId, error: null, sentAt: new Date() },
      });
      emailCounter.inc({ type: log.eventType, status: 'sent' });
      this.logger.log(`sent ${log.eventType} to ${log.recipient} via ${r.transport}`);
    } catch (err) {
      const msg = (err as Error).message?.slice(0, 500) ?? 'unknown error';
      await this.prisma.notificationLog.update({ where: { id: log.id }, data: { status: 'FAILED', error: msg } });
      emailCounter.inc({ type: log.eventType, status: 'failed' });
      this.logger.warn(`failed ${log.eventType} to ${log.recipient}: ${msg}`);
    }
  }

  /** Job: gửi lại email FAILED (tối đa 3 lần), và PENDING bị bỏ dở do service tắt giữa chừng. */
  async retryFailed() {
    const rows = await this.prisma.notificationLog.findMany({
      where: {
        eventType: { not: Events.AuthPasswordResetRequested },
        attempts: { lt: MAX_AUTO_ATTEMPTS },
        OR: [
          { status: 'FAILED', updatedAt: { lt: new Date(Date.now() - 2 * 60_000) } },
          { status: 'PENDING', updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
        ],
      },
      take: 20,
      orderBy: { createdAt: 'asc' },
    });
    for (const r of rows) await this.deliver(r);
  }

  // ================================================================= N1, N2 admin

  async list(q: { page?: number; limit?: number; status?: NotificationLog['status']; type?: string; email?: string; bookingId?: string; pnr?: string }) {
    const { page, limit, skip, take } = paging(q.page, q.limit);
    const where: Prisma.NotificationLogWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { eventType: q.type } : {}),
      ...(q.email ? { recipient: { contains: q.email.toLowerCase(), mode: 'insensitive' } } : {}),
      ...(q.bookingId ? { bookingId: q.bookingId } : {}),
      ...(q.pnr ? { pnr: q.pnr.toUpperCase() } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.notificationLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, select: LIST_FIELDS }),
      this.prisma.notificationLog.count({ where }),
    ]);
    return { data: rows, meta: { page, limit, total } };
  }

  async resend(id: string) {
    const log = await this.prisma.notificationLog.findUnique({ where: { id } });
    if (!log) throw notFound('NOTIFICATION_NOT_FOUND', 'Không tìm thấy email');
    if (log.status !== 'FAILED') throw conflict('NOTIFICATION_NOT_RESENDABLE', 'Chỉ gửi lại được email gửi lỗi (FAILED)');
    if (log.eventType === Events.AuthPasswordResetRequested) {
      throw conflict('NOTIFICATION_NOT_RESENDABLE', 'Email OTP không lưu mã nên không gửi lại được; người dùng cần yêu cầu mã mới');
    }
    await this.deliver(log);
    return this.prisma.notificationLog.findUniqueOrThrow({ where: { id }, select: LIST_FIELDS });
  }
}
