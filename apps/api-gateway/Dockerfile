# Build từ thư mục gốc repo: docker build -f apps/api-gateway/Dockerfile .
FROM node:20.17-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY libs/common/package.json libs/common/
COPY apps/api-gateway/package.json apps/api-gateway/
COPY apps/auth-service/package.json apps/auth-service/
COPY apps/flight-service/package.json apps/flight-service/
COPY apps/booking-service/package.json apps/booking-service/
COPY apps/payment-service/package.json apps/payment-service/
COPY apps/notification-service/package.json apps/notification-service/
RUN npm ci --no-audit --no-fund --workspace @fb/common --workspace @fb/api-gateway --include-workspace-root
COPY libs/common libs/common
COPY apps/api-gateway apps/api-gateway
RUN npm run build -w @fb/common
RUN npm run build -w @fb/api-gateway

FROM node:20.17-alpine
RUN apk add --no-cache openssl wget
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo /repo
WORKDIR /repo/apps/api-gateway
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=10 CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/main.js"]
