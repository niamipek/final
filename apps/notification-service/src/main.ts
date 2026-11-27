import { bootstrapService, envInt, loadDevEnv } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { AppModule } from './app.module';

bootstrapService(AppModule, {
  name: 'notification-service',
  port: envInt('PORT', 3005),
  title: 'notification-service',
  description: 'Nghe event booking.* và auth.password_reset_requested, gửi email HTML (kèm QR) qua Gmail SMTP, lưu nhật ký chống gửi trùng.',
});
