import { bootstrapService, envInt, loadDevEnv } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { AppModule } from './app.module';

bootstrapService(AppModule, {
  name: 'flight-service',
  port: envInt('PORT', 3002),
  title: 'flight-service',
  description: 'Sân bay, hãng, máy bay, chuyến bay; gói giá + fare rule; bảng giá theo loại khách; tồn chỗ, sơ đồ ghế; tìm kiếm.',
});
