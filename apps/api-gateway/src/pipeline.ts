import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import jwt, { JwtPayload, TokenExpiredError } from 'jsonwebtoken';
import { Counter, Histogram } from 'prom-client';
import { CORRELATION_HEADER, INTERNAL_KEY_HEADER, runWithCorrelation, USER_ID_HEADER, USER_ROLE_HEADER } from '@fb/common';
import { FixedWindowLimiter, isAdminPath, rateRulesFor, resolveRoute, ServiceName, SERVICES, serviceUrl } from './routes';

const proxied = new Counter({
  name: 'gateway_requests_total',
  help: 'Request đi qua Gateway theo service đích và mã trạng thái',
  labelNames: ['service', 'status_code'],
});
const proxyDuration = new Histogram({
  name: 'gateway_request_duration_seconds',
  help: 'Thời gian từ khi Gateway nhận request đến khi trả response, theo service đích',
  labelNames: ['service'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});
const rejected = new Counter({
  name: 'gateway_rejected_total',
  help: 'Request bị Gateway chặn (unauthorized, forbidden, rate_limited, not_found, upstream_error)',
  labelNames: ['reason'],
});

const logger = new Logger('Gateway');

function sendError(req: Request, res: Response, status: number, errorCode: string, message: string, reason: string) {
  rejected.inc({ reason });
  if (res.headersSent) return;
  res.status(status).json({
    statusCode: status,
    errorCode,
    message,
    timestamp: new Date().toISOString(),
    path: req.originalUrl,
    correlationId: req.headers[CORRELATION_HEADER],
  });
}

function publicKey(): string {
  const file = process.env.JWT_PUBLIC_KEY_FILE;
  if (!file) throw new Error('Thiếu biến môi trường JWT_PUBLIC_KEY_FILE');
  return readFileSync(resolve(process.cwd(), file), 'utf8');
}

/**
 * IP thật của client để rate limit. Header X-Forwarded-For do client tự gửi thì không tin được,
 * nên chỉ lấy IP do proxy của mình thêm vào: bỏ qua TRUST_PROXY_HOPS proxy tính từ cuối danh sách
 * (Docker: ngrok → web(nginx) → gateway là 2 hop; chạy local trực tiếp là 0).
 */
export function clientIp(req: Request, hops = Number(process.env.TRUST_PROXY_HOPS ?? 0)): string {
  const chain = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  chain.push((req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
  return chain[Math.max(0, chain.length - 1 - hops)] || 'unknown';
}

export function gatewayPipeline(): RequestHandler {
  const key = publicKey();
  const limiter = new FixedWindowLimiter();
  setInterval(() => limiter.sweep(), 60_000).unref();

  const proxies = Object.fromEntries(
    SERVICES.map((s) => [
      s,
      createProxyMiddleware<Request, Response>({
        target: serviceUrl(s),
        changeOrigin: true,
        xfwd: true,
        proxyTimeout: 30_000,
        timeout: 30_000,
        on: {
          error: (err, req, res) => {
            logger.warn(`${s} unreachable: ${(err as Error).message}`);
            sendError(req as Request, res as Response, 503, 'SERVICE_UNAVAILABLE', `${s} tạm thời không phản hồi`, 'upstream_error');
          },
        },
      }),
    ]),
  ) as unknown as Record<ServiceName, (req: Request, res: Response, next: NextFunction) => unknown>;

  return (req: Request, res: Response, next: NextFunction) => {
    const path = req.path;
    if (!path.startsWith('/api/') && !path.startsWith('/internal')) return next(); // /health, /metrics, /docs do Nest xử lý

    // 1. correlation-id: nhận từ client hoặc tự sinh, chuyển tiếp cho service phía sau
    const cid = (req.headers[CORRELATION_HEADER] as string) || randomUUID();
    req.headers[CORRELATION_HEADER] = cid;
    res.setHeader(CORRELATION_HEADER, cid);

    runWithCorrelation(cid, () => {
      // 2. xóa header nội bộ client tự gửi (chống giả danh user/admin hoặc gọi /internal)
      delete req.headers[USER_ID_HEADER];
      delete req.headers[USER_ROLE_HEADER];
      delete req.headers[INTERNAL_KEY_HEADER];

      // 3. định tuyến
      const service = path.startsWith('/internal') ? null : resolveRoute(path);
      if (!service) return sendError(req, res, 404, 'ROUTE_NOT_FOUND', `Không có API ${req.method} ${path}`, 'not_found');

      // 4. rate limit theo IP
      const ip = clientIp(req);
      for (const rule of rateRulesFor(req.method, path)) {
        const r = limiter.hit(ip, rule);
        if (rule.name !== 'default' || !res.getHeader('X-RateLimit-Limit')) {
          res.setHeader('X-RateLimit-Limit', r.limit);
          res.setHeader('X-RateLimit-Remaining', r.remaining);
          res.setHeader('X-RateLimit-Reset', Math.ceil(r.resetAt / 1000));
        }
        if (!r.allowed) {
          res.setHeader('Retry-After', Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000)));
          logger.warn(`rate limited ${rule.name} ${ip} ${req.method} ${path}`);
          return sendError(req, res, 429, 'TOO_MANY_REQUESTS', 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút', 'rate_limited');
        }
      }

      // 5. xác thực JWT (RS256, public key của auth-service)
      const auth = req.headers.authorization;
      let user: { id: string; role: string } | undefined;
      if (auth) {
        const m = auth.match(/^Bearer\s+(.+)$/i);
        if (!m) return sendError(req, res, 401, 'TOKEN_INVALID', 'Header Authorization phải có dạng Bearer <token>', 'unauthorized');
        try {
          const p = jwt.verify(m[1], key, { algorithms: ['RS256'], issuer: 'flight-booking-auth' }) as JwtPayload;
          if (!p.sub) throw new Error('missing sub');
          user = { id: String(p.sub), role: String(p.role ?? 'CUSTOMER') };
        } catch (e) {
          return e instanceof TokenExpiredError
            ? sendError(req, res, 401, 'TOKEN_EXPIRED', 'Phiên đăng nhập đã hết hạn', 'unauthorized')
            : sendError(req, res, 401, 'TOKEN_INVALID', 'Token không hợp lệ', 'unauthorized');
        }
        // Service phía sau chỉ tin x-user-*, không cần đọc lại token
        delete req.headers.authorization;
        req.headers[USER_ID_HEADER] = user.id;
        req.headers[USER_ROLE_HEADER] = user.role;
      }

      // 6. phân quyền: /api/admin/** chỉ cho ADMIN
      if (isAdminPath(path)) {
        if (!user) return sendError(req, res, 401, 'UNAUTHORIZED', 'Cần đăng nhập', 'unauthorized');
        if (user.role !== 'ADMIN') return sendError(req, res, 403, 'FORBIDDEN', 'Chỉ dành cho quản trị viên', 'forbidden');
      }

      // 7. chuyển tiếp
      const end = proxyDuration.startTimer({ service });
      res.on('finish', () => {
        end();
        proxied.inc({ service, status_code: String(res.statusCode) });
      });
      return proxies[service](req, res, next);
    });
  };
}
