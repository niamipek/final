-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaxType" AS ENUM ('ADT', 'CHD', 'INF');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('OUT', 'IN');

-- CreateEnum
CREATE TYPE "ChangeStatus" AS ENUM ('PENDING_PAYMENT', 'COMPLETED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VoucherType" AS ENUM ('PERCENT', 'AMOUNT');

-- CreateTable
CREATE TABLE "bookings" (
    "id" TEXT NOT NULL,
    "pnr" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "contact_email" TEXT NOT NULL,
    "contact_phone" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "fare_amount" INTEGER NOT NULL,
    "seat_amount" INTEGER NOT NULL DEFAULT 0,
    "ancillary_amount" INTEGER NOT NULL DEFAULT 0,
    "discount_amount" INTEGER NOT NULL DEFAULT 0,
    "total_amount" INTEGER NOT NULL,
    "paid_amount" INTEGER NOT NULL DEFAULT 0,
    "voucher_code" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "payment_id" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "refund_amount" INTEGER,
    "refunded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_segments" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "direction" "Direction" NOT NULL,
    "flight_id" TEXT NOT NULL,
    "flight_no" TEXT NOT NULL,
    "airline_code" TEXT NOT NULL,
    "airline_name" TEXT NOT NULL,
    "ticket_prefix" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "depart_at" TIMESTAMP(3) NOT NULL,
    "arrive_at" TIMESTAMP(3) NOT NULL,
    "flight_status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "cabin" TEXT NOT NULL,
    "fare_family_code" TEXT NOT NULL,
    "fare_rule" JSONB NOT NULL,
    "base_price" INTEGER NOT NULL,
    "pax_fares" JSONB NOT NULL,
    "checkin_reminder_sent" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "passengers" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "type" "PaxType" NOT NULL,
    "full_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "dob" DATE NOT NULL,
    "gender" "Gender" NOT NULL,
    "id_number" TEXT,
    "accompanying_adult_id" TEXT,

    CONSTRAINT "passengers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "passenger_segments" (
    "id" TEXT NOT NULL,
    "passenger_id" TEXT NOT NULL,
    "segment_id" TEXT NOT NULL,
    "fare" INTEGER NOT NULL,
    "tax" INTEGER NOT NULL,
    "seat_no" TEXT,
    "seat_type" TEXT,
    "seat_fee" INTEGER NOT NULL DEFAULT 0,
    "ticket_no" TEXT,
    "checked_in_at" TIMESTAMP(3),
    "boarding_pass_no" TEXT,

    CONSTRAINT "passenger_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_ancillaries" (
    "id" TEXT NOT NULL,
    "passenger_segment_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "weight_kg" INTEGER,
    "price" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_ancillaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_changes" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "segment_id" TEXT NOT NULL,
    "old_flight_id" TEXT NOT NULL,
    "new_flight_id" TEXT NOT NULL,
    "new_snapshot" JSONB NOT NULL,
    "fare_diff" INTEGER NOT NULL,
    "change_fee" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "ChangeStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "payment_id" TEXT,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vouchers" (
    "code" TEXT NOT NULL,
    "description" TEXT,
    "type" "VoucherType" NOT NULL,
    "value" INTEGER NOT NULL,
    "max_discount" INTEGER,
    "min_amount" INTEGER NOT NULL DEFAULT 0,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "valid_to" TIMESTAMP(3) NOT NULL,
    "usage_limit" INTEGER NOT NULL,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vouchers_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "event_id" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bookings_pnr_key" ON "bookings"("pnr");

-- CreateIndex
CREATE INDEX "bookings_user_id_created_at_idx" ON "bookings"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "bookings_status_expires_at_idx" ON "bookings"("status", "expires_at");

-- CreateIndex
CREATE INDEX "booking_segments_flight_id_idx" ON "booking_segments"("flight_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_segments_booking_id_direction_key" ON "booking_segments"("booking_id", "direction");

-- CreateIndex
CREATE INDEX "passengers_last_name_idx" ON "passengers"("last_name");

-- CreateIndex
CREATE UNIQUE INDEX "passengers_booking_id_idx_key" ON "passengers"("booking_id", "idx");

-- CreateIndex
CREATE UNIQUE INDEX "passenger_segments_ticket_no_key" ON "passenger_segments"("ticket_no");

-- CreateIndex
CREATE UNIQUE INDEX "passenger_segments_boarding_pass_no_key" ON "passenger_segments"("boarding_pass_no");

-- CreateIndex
CREATE UNIQUE INDEX "passenger_segments_passenger_id_segment_id_key" ON "passenger_segments"("passenger_id", "segment_id");

-- CreateIndex
CREATE INDEX "booking_changes_status_expires_at_idx" ON "booking_changes"("status", "expires_at");

-- CreateIndex
CREATE INDEX "outbox_published_at_created_at_idx" ON "outbox"("published_at", "created_at");

-- AddForeignKey
ALTER TABLE "booking_segments" ADD CONSTRAINT "booking_segments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passengers" ADD CONSTRAINT "passengers_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passenger_segments" ADD CONSTRAINT "passenger_segments_passenger_id_fkey" FOREIGN KEY ("passenger_id") REFERENCES "passengers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passenger_segments" ADD CONSTRAINT "passenger_segments_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "booking_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_ancillaries" ADD CONSTRAINT "booking_ancillaries_passenger_segment_id_fkey" FOREIGN KEY ("passenger_segment_id") REFERENCES "passenger_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_changes" ADD CONSTRAINT "booking_changes_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Số vé: 10 chữ số sau mã hãng (738-XXXXXXXXXX), lấy từ sequence nên không bao giờ trùng (UC20).
CREATE SEQUENCE "ticket_no_seq" START WITH 1000000000 MINVALUE 1000000000 MAXVALUE 9999999999;
