# Build từ thư mục gốc repo: docker build -f web/Dockerfile .
# Có web/package.json (FE React + Vite) thì build ra dist; chưa có thì dùng trang tĩnh trong web/public.
FROM node:20.17-alpine AS build
WORKDIR /web
COPY web/ ./
RUN if [ -f package.json ]; then \
      (npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm run build; \
    else \
      mkdir -p dist && cp -r public/. dist/; \
    fi

FROM nginx:1.27-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=10 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
