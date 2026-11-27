import { bootstrapService, envInt, loadDevEnv } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { AppModule } from './app.module';

bootstrapService(AppModule, {
  name: 'booking-service',
  port: envInt('PORT', 3003),
  title: 'booking-service',
  description:
    'Vòng đời booking (saga): tạo + giữ chỗ, PNR, chọn ghế, dịch vụ bổ trợ, voucher, xác nhận + số vé, hủy/hoàn, check-in, boarding pass, đổi chuyến. ' +
    'Endpoint Owner/Lookup nhận `X-Lookup-Token` từ B7.',
});
