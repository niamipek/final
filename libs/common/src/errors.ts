import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { correlationId } from './context';

/** Lỗi nghiệp vụ có mã lỗi ổn định cho FE (vd `SEAT_UNAVAILABLE`). */
export class AppException extends HttpException {
  constructor(
    status: number,
    public readonly errorCode: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ errorCode, message, details }, status);
  }
}

export const badRequest = (code: string, msg: string, details?: unknown) =>
  new AppException(HttpStatus.BAD_REQUEST, code, msg, details);
export const notFound = (code: string, msg: string) => new AppException(HttpStatus.NOT_FOUND, code, msg);
export const conflict = (code: string, msg: string, details?: unknown) =>
  new AppException(HttpStatus.CONFLICT, code, msg, details);
export const forbidden = (code: string, msg: string) => new AppException(HttpStatus.FORBIDDEN, code, msg);
export const unauthorized = (code: string, msg: string) => new AppException(HttpStatus.UNAUTHORIZED, code, msg);

const DEFAULT_CODES: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

/** Format lỗi chung của mọi service (API_ENDPOINTS.md §1). */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode = 'INTERNAL_ERROR';
    let message = 'Lỗi hệ thống';
    let details: unknown;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      errorCode = exception.errorCode;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      errorCode = DEFAULT_CODES[status] ?? 'HTTP_ERROR';
      const body = exception.getResponse() as any;
      if (typeof body === 'object' && body) {
        if (body.errorCode) errorCode = body.errorCode;
        if (Array.isArray(body.message)) {
          message = 'Dữ liệu không hợp lệ';
          details = body.message;
        } else {
          message = body.message ?? exception.message;
          details = body.details;
        }
      } else {
        message = String(body);
      }
    } else {
      this.logger.error((exception as Error)?.stack ?? String(exception));
    }

    if (status >= 500) this.logger.error(`${req.method} ${req.url} -> ${status} ${errorCode}: ${message}`);

    res.status(status).json({
      statusCode: status,
      errorCode,
      message,
      ...(details !== undefined ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: req.originalUrl ?? req.url,
      correlationId: correlationId(),
    });
  }
}
