import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: `npm run dev` (cổng 5173), /api và /docs được proxy sang API Gateway nên không cần CORS.
// Production: nginx (web/nginx.conf) phục vụ dist và proxy /api giống hệt.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': process.env.API_URL || 'http://localhost:3000',
      '/docs': process.env.API_URL || 'http://localhost:3000',
    },
  },
});
