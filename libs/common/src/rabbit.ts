import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import * as amqp from 'amqplib';
import { Counter } from 'prom-client';
import { runWithCorrelation } from './context';
import { DEAD_LETTER_EXCHANGE, EventEnvelope, EXCHANGE } from './events';

type Handler = (event: EventEnvelope) => Promise<void>;

const MAX_RETRIES = 3;

const consumedCounter = new Counter({
  name: 'events_consumed_total',
  help: 'Số event đã xử lý theo kết quả',
  labelNames: ['event', 'result'],
});
const publishedCounter = new Counter({
  name: 'events_published_total',
  help: 'Số event đã publish',
  labelNames: ['event'],
});

/**
 * Client RabbitMQ dùng chung.
 * - Exchange topic `flight-booking.events`, routing key = tên event.
 * - Mỗi consumer có queue riêng `<service>.<event>`, gắn DLQ `<queue>.dlq`.
 * - Xử lý lỗi: retry 3 lần có delay (1s, 2s, 4s), sau đó chuyển vào DLQ.
 * - Tự kết nối lại khi RabbitMQ khởi động chậm hoặc mất kết nối.
 */
@Injectable()
export class RabbitService implements OnApplicationShutdown {
  private readonly logger = new Logger('RabbitMQ');
  private conn?: amqp.ChannelModel;
  private channel?: amqp.ConfirmChannel;
  private connecting?: Promise<void>;
  private readonly subscriptions: { type: string; handler: Handler }[] = [];
  private closing = false;

  constructor(private readonly serviceName: string, private readonly url: string) {}

  private async connect(): Promise<void> {
    if (this.channel) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          const conn = await amqp.connect(this.url);
          const ch = await conn.createConfirmChannel();
          await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
          await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
          await ch.prefetch(10);
          conn.on('close', () => this.onClose());
          conn.on('error', (e) => this.logger.warn(`connection error: ${e.message}`));
          this.conn = conn;
          this.channel = ch;
          this.logger.log('connected');
          for (const s of this.subscriptions) await this.consume(s.type, s.handler);
          return;
        } catch (e) {
          const wait = Math.min(1000 * attempt, 10000);
          this.logger.warn(`connect failed (${(e as Error).message}), retry in ${wait}ms`);
          await new Promise((r) => setTimeout(r, wait));
        }
      }
    })().finally(() => (this.connecting = undefined));
    return this.connecting;
  }

  private onClose() {
    this.channel = undefined;
    this.conn = undefined;
    if (this.closing) return;
    this.logger.warn('connection closed, reconnecting');
    void this.connect();
  }

  async publish(event: EventEnvelope): Promise<void> {
    await this.connect();
    const ch = this.channel!;
    ch.publish(EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      messageId: event.eventId,
      contentType: 'application/json',
      headers: { 'x-correlation-id': event.correlationId },
    });
    await ch.waitForConfirms();
    publishedCounter.inc({ event: event.type });
  }

  /** Đăng ký nghe một loại event. Gọi trong `onModuleInit` của consumer. */
  async subscribe(type: string, handler: Handler): Promise<void> {
    this.subscriptions.push({ type, handler });
    if (this.channel) await this.consume(type, handler);
    else void this.connect();
  }

  private async consume(type: string, handler: Handler) {
    const ch = this.channel!;
    const queue = `${this.serviceName}.${type}`;
    const dlq = `${queue}.dlq`;
    await ch.assertQueue(dlq, { durable: true });
    await ch.bindQueue(dlq, DEAD_LETTER_EXCHANGE, queue);
    await ch.assertQueue(queue, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE, 'x-dead-letter-routing-key': queue },
    });
    await ch.bindQueue(queue, EXCHANGE, type);

    await ch.consume(queue, async (msg) => {
      if (!msg) return;
      let event: EventEnvelope;
      try {
        event = JSON.parse(msg.content.toString());
      } catch {
        ch.nack(msg, false, false);
        return;
      }
      const retries = Number(msg.properties.headers?.['x-retry'] ?? 0);
      try {
        await runWithCorrelation(event.correlationId, () => handler(event));
        ch.ack(msg);
        consumedCounter.inc({ event: type, result: 'ok' });
      } catch (e) {
        if (retries < MAX_RETRIES) {
          const delay = 1000 * 2 ** retries;
          this.logger.warn(`${queue} ${event.eventId} failed (${(e as Error).message}), retry ${retries + 1} in ${delay}ms`);
          ch.ack(msg);
          consumedCounter.inc({ event: type, result: 'retry' });
          setTimeout(() => {
            this.channel?.sendToQueue(queue, msg.content, {
              ...msg.properties,
              headers: { ...(msg.properties.headers ?? {}), 'x-retry': retries + 1 },
            });
          }, delay);
        } else {
          this.logger.error(`${queue} ${event.eventId} failed after ${MAX_RETRIES} retries -> DLQ: ${(e as Error).message}`);
          ch.nack(msg, false, false);
          consumedCounter.inc({ event: type, result: 'dead_letter' });
        }
      }
    });
    this.logger.log(`consuming ${queue}`);
  }

  async onApplicationShutdown() {
    this.closing = true;
    await this.channel?.close().catch(() => undefined);
    await this.conn?.close().catch(() => undefined);
  }
}
