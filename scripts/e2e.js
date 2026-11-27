#!/usr/bin/env node
// Chạy bộ test Postman bằng Newman: npm run e2e
// Đọc tài khoản admin và VNPAY_HASH_SECRET từ .env (giống cách các service nạp) rồi truyền thẳng cho Newman,
// không ghi ra file và không in ra màn hình. Đổi địa chỉ gateway: E2E_BASE_URL=http://localhost:8080 npm run e2e
const path = require('path');
const newman = require('newman');

const root = path.resolve(__dirname, '..');
const { loadDevEnv } = require(path.join(root, 'libs/common/dist'));
loadDevEnv(path.join(root, 'apps/payment-service'));

const missing = ['ADMIN_EMAIL', 'ADMIN_PASSWORD'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Thiếu ${missing.join(', ')} trong .env`);
  process.exit(1);
}

newman.run(
  {
    collection: path.join(root, 'postman/flight-booking.postman_collection.json'),
    environment: path.join(root, 'postman/local.postman_environment.json'),
    envVar: [
      { key: 'baseUrl', value: process.env.E2E_BASE_URL || 'http://localhost:3000' },
      { key: 'adminEmail', value: process.env.ADMIN_EMAIL },
      { key: 'adminPassword', value: process.env.ADMIN_PASSWORD },
      { key: 'vnpHashSecret', value: process.env.VNPAY_HASH_SECRET || '' },
    ],
    reporters: ['cli'],
    reporter: { cli: { noSummary: false } },
    timeoutRequest: 15000,
  },
  (err, summary) => {
    if (err) {
      console.error(err.message);
      process.exit(1);
    }
    process.exit(summary.run.failures.length ? 1 : 0);
  },
);
