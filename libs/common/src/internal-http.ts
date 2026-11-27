import { HttpStatus, Logger } from '@nestjs/common';
import axios, { AxiosError, AxiosInstance, Method } from 'axios';
import { Counter } from 'prom-client';
import { correlationId, CORRELATION_HEADER } from './context';
import { AppException } from './errors';
import { INTERNAL_KEY_HEADER } from './security';

const callCounter = new Counter({
  name: 'internal_calls_total',
  help: 'Lời gọi REST nội bộ theo service đích và kết quả',
  labelNames: ['target', 'result'],
});

/**
 * HTTP client cho REST nội bộ (`/internal/*`).
 * - Timeout 3 giây; retry tối đa 2 lần chỉ với lời gọi idempotent (GET, hoặc POST có `idempotent: true`).
 * - Gắn `X-Internal-Key` và `X-Correlation-Id`.
 * - Lỗi 4xx của service đích được trả nguyên mã lỗi; không kết nối được → 503 SERVICE_UNAVAILABLE.
 */
export class InternalHttpClient {
  private readonly http: AxiosInstance;
  private readonly logger: Logger;

  constructor(private readonly target: string, baseURL: string, private readonly timeoutMs = 3000) {
    this.http = axios.create({ baseURL, timeout: timeoutMs });
    this.logger = new Logger(`Internal:${target}`);
  }

  get<T>(url: string, params?: Record<string, unknown>) {
    return this.request<T>('GET', url, undefined, params, true);
  }

  post<T>(url: string, body?: unknown, opts: { idempotent?: boolean } = {}) {
    return this.request<T>('POST', url, body, undefined, !!opts.idempotent);
  }

  private async request<T>(method: Method, url: string, data: unknown, params: unknown, idempotent: boolean): Promise<T> {
    const attempts = idempotent ? 3 : 1;
    let lastError: unknown;
    for (let i = 1; i <= attempts; i++) {
      try {
        const res = await this.http.request<T>({
          method,
          url,
          data,
          params,
          headers: {
            [INTERNAL_KEY_HEADER]: process.env.INTERNAL_API_KEY ?? '',
            [CORRELATION_HEADER]: correlationId() ?? '',
          },
        });
        callCounter.inc({ target: this.target, result: 'ok' });
        return res.data;
      } catch (e) {
        const err = e as AxiosError<any>;
        if (err.response && err.response.status < 500) {
          callCounter.inc({ target: this.target, result: 'client_error' });
          const body = err.response.data ?? {};
          throw new AppException(err.response.status, body.errorCode ?? 'UPSTREAM_ERROR', body.message ?? err.message, body.details);
        }
        lastError = e;
        this.logger.warn(`${method} ${url} attempt ${i}/${attempts} failed: ${err.message}`);
        if (i < attempts) await new Promise((r) => setTimeout(r, 200 * i));
      }
    }
    callCounter.inc({ target: this.target, result: 'unavailable' });
    throw new AppException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'SERVICE_UNAVAILABLE',
      `${this.target} không phản hồi, vui lòng thử lại`,
      { reason: (lastError as Error)?.message },
    );
  }
}
