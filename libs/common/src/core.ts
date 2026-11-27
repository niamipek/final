import {
  ConsoleLogger,
  Controller,
  DynamicModule,
  Get,
  INestApplication,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestMiddleware,
  Type,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiExcludeController } from '@nestjs/swagger';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';
import type { NextFunction, Request, Response } from 'express';
import { Histogram } from 'prom-client';
import { correlationId, CorrelationMiddleware } from './context';
import { HttpExceptionFilter } from './errors';

const httpDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Thời gian xử lý HTTP request',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

@Injectable()
class HttpMetricsMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    if (req.path === '/metrics' || req.path === '/health') return next();
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : 'unmatched';
      end({ method: req.method, route, status_code: String(res.statusCode) });
    });
    next();
  }
}

@ApiExcludeController()
@Controller()
class HealthController {
  @Get('health')
  health() {
    return { status: 'ok', service: process.env.SERVICE_NAME, time: new Date().toISOString() };
  }
}

/** Module nền của mọi service: /health, /metrics, correlation-id, metrics HTTP. */
@Module({})
export class CoreModule {
  static forRoot(serviceName: string): DynamicModule {
    process.env.SERVICE_NAME = serviceName;
    return {
      module: CoreModule,
      global: true,
      imports: [
        PrometheusModule.register({
          path: '/metrics',
          defaultLabels: { service: serviceName },
          defaultMetrics: { enabled: true },
        }),
      ],
      controllers: [HealthController],
    };
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(CorrelationMiddleware, HttpMetricsMiddleware).forRoutes('*');
  }
}

/** Logger in một dòng có kèm tên service và correlation-id, để lần theo một request qua nhiều service. */
export class ServiceLogger extends ConsoleLogger {
  protected formatMessage(logLevel: any, message: unknown, pidMessage: string, formattedLogLevel: string, contextMessage: string, timestampDiff: string): string {
    const cid = correlationId();
    const prefix = `[${process.env.SERVICE_NAME ?? 'app'}]${cid ? ` [cid=${cid}]` : ''}`;
    return super.formatMessage(logLevel, `${prefix} ${this.stringifyMessage(message, logLevel)}`, pidMessage, formattedLogLevel, contextMessage, timestampDiff);
  }
}

export interface BootstrapOptions {
  name: string;
  port: number;
  title: string;
  description?: string;
  /** false: không tạo Swagger (vd Gateway tự dựng trang tài liệu riêng). */
  swagger?: boolean;
  configure?: (app: INestApplication) => void | Promise<void>;
}

/** Khởi động một service: validation, format lỗi chung, Swagger `/docs`, lắng nghe cổng. */
export async function bootstrapService(module: Type<unknown>, opts: BootstrapOptions) {
  process.env.SERVICE_NAME = opts.name;
  const app = await NestFactory.create(module, { logger: new ServiceLogger(), bufferLogs: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }));
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  if (opts.configure) await opts.configure(app);

  if (opts.swagger !== false) {
    const config = new DocumentBuilder()
      .setTitle(opts.title)
      .setDescription(opts.description ?? '')
      .setVersion('1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Lookup-Token' }, 'lookup')
      .addServer('/')
      .build();
    const doc = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, doc, { jsonDocumentUrl: 'docs-json' });
  }

  await app.listen(opts.port, '0.0.0.0');
  new ServiceLogger(opts.name).log(`${opts.name} listening on :${opts.port}`);
  return app;
}
