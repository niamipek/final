# Build từ thư mục gốc repo: docker build -f apps/booking-service/Dockerfile .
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
RUN npm ci --no-audit --no-fund --workspace @fb/common --workspace @fb/booking-service --include-workspace-root
COPY libs/common libs/common
COPY apps/booking-service apps/booking-service
RUN npm run build -w @fb/common
RUN npm run prisma:generate -w @fb/booking-service
RUN npm run build -w @fb/booking-service

FROM node:20.17-alpine
RUN apk add --no-cache openssl wget
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo /repo
WORKDIR /repo/apps/booking-service
EXPOSE 3003
HEALTHCHECK --interval=10s --timeout=3s --retries=10 CMD wget -qO- http://127.0.0.1:3003/health || exit 1
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
