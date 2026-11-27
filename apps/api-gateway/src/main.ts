import { envInt, HttpExceptionFilter, loadDevEnv, ServiceLogger } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupDocs } from './docs';
import { gatewayPipeline } from './pipeline';

async function bootstrap() {
  process.env.SERVICE_NAME = 'api-gateway';
  // bodyParser: false: body được chuyển nguyên vẹn sang service phía sau (proxy dạng stream)
  const app = await NestFactory.create(AppModule, { logger: new ServiceLogger(), bodyParser: false });
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  if (process.env.CORS_ORIGINS) app.enableCors({ origin: process.env.CORS_ORIGINS.split(','), credentials: true });
  // Đăng ký trước khi Nest init nên chạy trước mọi route của Nest
  app.use(gatewayPipeline());
  setupDocs(app);
  const port = envInt('PORT', 3000);
  await app.listen(port, '0.0.0.0');
  new ServiceLogger('api-gateway').log(`api-gateway listening on :${port}`);
}
bootstrap();
