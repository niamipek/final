import { Module } from '@nestjs/common';
import { CoreModule } from '@fb/common';
import { DocsController } from './docs';

/** Nest chỉ phục vụ /health, /metrics, /docs. Mọi /api/** đi qua gatewayPipeline (main.ts) trước khi tới Nest. */
@Module({
  imports: [CoreModule.forRoot('api-gateway')],
  controllers: [DocsController],
})
export class AppModule {}
