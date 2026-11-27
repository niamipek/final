import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const CORRELATION_HEADER = 'x-correlation-id';

interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Mã truy vết của request (hoặc event) đang xử lý. */
export function correlationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

/** Chạy `fn` trong ngữ cảnh có correlation-id (dùng cho consumer và cron). */
export function runWithCorrelation<T>(id: string | undefined, fn: () => T): T {
  return storage.run({ correlationId: id || randomUUID() }, fn);
}

/** Đọc `x-correlation-id` từ Gateway (hoặc tự sinh), đặt vào ngữ cảnh và trả lại trong response. */
@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const id = (req.headers[CORRELATION_HEADER] as string) || randomUUID();
    req.headers[CORRELATION_HEADER] = id;
    res.setHeader(CORRELATION_HEADER, id);
    storage.run({ correlationId: id }, () => next());
  }
}
