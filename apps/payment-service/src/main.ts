import { bootstrapService, envInt, loadDevEnv } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { AppModule } from './app.module';

bootstrapService(AppModule, {
  name: 'payment-service',
  port: envInt('PORT', 3004),
  title: 'payment-service',
  description:
    'Thanh toán VNPay sandbox (tạo URL, IPN, return URL), lịch sử giao dịch, hoàn tiền theo yêu cầu của booking-service (VNPay refund API hoặc chế độ record), báo cáo doanh thu.',
});
