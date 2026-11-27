import { bootstrapService, envInt, loadDevEnv } from '@fb/common';
loadDevEnv(require('path').join(__dirname, '..'));

import { AppModule } from './app.module';

bootstrapService(AppModule, {
  name: 'auth-service',
  port: envInt('PORT', 3001),
  title: 'auth-service',
  description: 'Tài khoản, đăng nhập JWT (RS256), refresh token, hồ sơ, hành khách lưu sẵn, quản lý người dùng.',
});
