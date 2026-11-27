import { Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { EventEnvelope, makeEvent } from './events';
import { RabbitService } from './rabbit';

/**
 * Bảng `outbox` (cùng cấu trúc ở mọi service có publish event):
 *   id TEXT PK, event_type TEXT, payload JSONB, created_at TIMESTAMPTZ, published_at TIMESTAMPTZ NULL, attempts INT
 *
 * Service ghi event vào outbox **trong cùng transaction** với thay đổi dữ liệu.
 * Relay chạy mỗi giây, lấy event chưa gửi bằng `FOR UPDATE SKIP LOCKED` (an toàn khi chạy nhiều instance),
 * publish sang RabbitMQ rồi đánh dấu đã gửi. Giao ít nhất một lần → consumer phải idempotent.
 */
export function outboxData(type: string, data: unknown) {
  const event = makeEvent(type, data);
  return { id: event.eventId, eventType: type, payload: event as any };
}

/** Ghi event vào outbox bằng Prisma transaction client `tx` (model `outbox`). */
export async function enqueueEvent(tx: any, type: string, data: unknown): Promise<EventEnvelope> {
  const row = outboxData(type, data);
  await tx.outbox.create({ data: row });
  return row.payload;
}

export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('OutboxRelay');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: any, private readonly rabbit: RabbitService, private readonly intervalMs = 1000) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.prisma.$transaction(async (tx: any) => {
        const rows: { id: string; payload: EventEnvelope }[] = await tx.$queryRawUnsafe(
          `SELECT id, payload FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
        );
        const sent: string[] = [];
        for (const row of rows) {
          try {
            await this.rabbit.publish(row.payload);
            sent.push(row.id);
          } catch (e) {
            await tx.$executeRawUnsafe(`UPDATE outbox SET attempts = attempts + 1 WHERE id = $1`, row.id);
            this.logger.warn(`publish ${row.id} failed: ${(e as Error).message}`);
            break;
          }
        }
        if (sent.length) {
          await tx.$executeRawUnsafe(`UPDATE outbox SET published_at = now() WHERE id = ANY($1::text[])`, sent);
        }
        return sent.length;
      }, { timeout: 15000 });
    } catch (e) {
      this.logger.warn(`relay error: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}

/**
 * Chống xử lý trùng event: ghi `eventId` vào bảng `processed_events` trong transaction của consumer.
 * Trả về false nếu event đã được xử lý trước đó.
 */
export async function claimEvent(tx: any, eventId: string): Promise<boolean> {
  const n: number = await tx.$executeRawUnsafe(
    `INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING`,
    eventId,
  );
  return n > 0;
}
