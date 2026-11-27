import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import nodemailer, { Transporter } from 'nodemailer';
import QRCode from 'qrcode';
import { Rendered } from '../templates';

export interface SendResult {
  transport: 'smtp' | 'file';
  messageId: string;
}

/**
 * Gửi email qua Gmail SMTP (App Password). Chưa cấu hình SMTP_USER/SMTP_PASS (dev) thì ghi file .eml
 * vào MAIL_OUTBOX_DIR để mở xem bằng trình đọc mail, không gửi đi đâu.
 * Địa chỉ thuộc domain dành riêng cho test (RFC 2606/6761: .test, .example, .invalid, .localhost, example.com/net/org)
 * luôn ghi file, kể cả khi có SMTP: tránh gửi thật tới địa chỉ không tồn tại khi chạy test (Gmail trả thư lỗi về hộp thư).
 */
export function isReservedTestAddress(to: string): boolean {
  const domain = to.trim().toLowerCase().split('@').pop() || '';
  return /\.(test|example|invalid|localhost)$/.test(domain) || /(^|\.)example\.(com|net|org)$/.test(domain);
}

@Injectable()
export class Mailer implements OnModuleInit {
  private readonly logger = new Logger('Mailer');
  private smtp?: Transporter;
  private file!: Transporter;
  private readonly from = process.env.MAIL_FROM || 'Flight Booking <no-reply@example.com>';
  readonly outboxDir = process.env.MAIL_OUTBOX_DIR || join(tmpdir(), 'flight-booking-mail');

  onModuleInit() {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
    if (SMTP_USER && SMTP_PASS) {
      const port = Number(SMTP_PORT || 465);
      this.smtp = nodemailer.createTransport({
        host: SMTP_HOST || 'smtp.gmail.com',
        port,
        secure: port === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
      this.logger.log(`SMTP ${SMTP_HOST}:${port} as ${SMTP_USER}`);
    } else {
      mkdirSync(this.outboxDir, { recursive: true });
      this.logger.warn(`SMTP_USER/SMTP_PASS chưa cấu hình: email được lưu thành file .eml tại ${this.outboxDir}`);
    }
    this.file = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  }

  async send(to: string, r: Rendered, logId: string): Promise<SendResult> {
    const attachments = await Promise.all(
      r.qrs.map(async (q) => ({
        filename: `${q.cid.split('@')[0]}.png`,
        content: await QRCode.toBuffer(q.text, { width: 192, margin: 1 }),
        cid: q.cid,
      })),
    );
    const mail = { from: this.from, to, subject: r.subject, html: r.html, attachments, headers: { 'X-Notification-Id': logId } };
    if (this.smtp && !isReservedTestAddress(to)) {
      const info = await this.smtp.sendMail(mail);
      return { transport: 'smtp', messageId: info.messageId };
    }
    mkdirSync(this.outboxDir, { recursive: true });
    const info = await this.file.sendMail(mail);
    const path = join(this.outboxDir, `${new Date().toISOString().replace(/[:.]/g, '-')}_${logId}.eml`);
    writeFileSync(path, info.message as Buffer);
    return { transport: 'file', messageId: path };
  }
}
