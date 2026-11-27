import { Controller, Get, INestApplication, Param } from '@nestjs/common';
import { ApiExcludeController, SwaggerModule } from '@nestjs/swagger';
import axios from 'axios';
import { notFound } from '@fb/common';
import { ServiceName, SERVICES, serviceUrl } from './routes';

/**
 * Swagger gộp tại /docs: một trang Swagger UI, dropdown chọn service.
 * Gateway lấy /docs-json của từng service rồi đổi server thành '/', nên "Try it out" đi qua Gateway
 * (có JWT, rate limit như thật). Không gộp thành một file vì tên schema giữa các service có thể trùng.
 */
@ApiExcludeController()
@Controller('docs/specs')
export class DocsController {
  @Get(':service.json')
  async spec(@Param('service') service: string) {
    if (!SERVICES.includes(service as ServiceName)) throw notFound('SERVICE_NOT_FOUND', 'Không có service này');
    const { data } = await axios.get(`${serviceUrl(service as ServiceName)}/docs-json`, { timeout: 5000 });
    return {
      ...data,
      servers: [{ url: '/', description: 'API Gateway' }],
      info: { ...data.info, description: `${data.info?.description ?? ''}\n\nGọi qua API Gateway: JWT ở nút Authorize (RS256), đường dẫn /api/admin/** cần role ADMIN.` },
    };
  }
}

export function setupDocs(app: INestApplication) {
  const placeholder = { openapi: '3.0.0', info: { title: 'Flight Booking API', version: '1.0' }, paths: {} };
  SwaggerModule.setup('docs', app, placeholder, {
    explorer: true,
    customSiteTitle: 'Flight Booking API',
    swaggerOptions: {
      urls: SERVICES.map((s) => ({ url: `/docs/specs/${s}.json`, name: s })),
      persistAuthorization: true,
    },
  });
}
