-- CreateEnum
CREATE TYPE "Cabin" AS ENUM ('ECONOMY', 'BUSINESS');

-- CreateEnum
CREATE TYPE "FlightStatus" AS ENUM ('SCHEDULED', 'DELAYED', 'CANCELLED', 'DEPARTED');

-- CreateEnum
CREATE TYPE "SeatType" AS ENUM ('STANDARD', 'FRONT', 'EXIT');

-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('AVAILABLE', 'HELD', 'SOLD');

-- CreateEnum
CREATE TYPE "HoldStatus" AS ENUM ('HELD', 'SOLD', 'RELEASED');

-- CreateEnum
CREATE TYPE "FreeSeatSelection" AS ENUM ('NONE', 'STANDARD', 'ALL');

-- CreateEnum
CREATE TYPE "AncillaryType" AS ENUM ('BAGGAGE', 'MEAL');

-- CreateTable
CREATE TABLE "airports" (
    "code" VARCHAR(3) NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "airports_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "airlines" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(2) NOT NULL,
    "ticket_prefix" VARCHAR(3) NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "airlines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aircrafts" (
    "id" TEXT NOT NULL,
    "registration" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "airline_id" TEXT NOT NULL,
    "seat_layout" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aircrafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flights" (
    "id" TEXT NOT NULL,
    "flight_no" TEXT NOT NULL,
    "airline_id" TEXT NOT NULL,
    "aircraft_id" TEXT NOT NULL,
    "origin_code" VARCHAR(3) NOT NULL,
    "destination_code" VARCHAR(3) NOT NULL,
    "depart_at" TIMESTAMP(3) NOT NULL,
    "arrive_at" TIMESTAMP(3) NOT NULL,
    "status" "FlightStatus" NOT NULL DEFAULT 'SCHEDULED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cabin_inventory" (
    "id" TEXT NOT NULL,
    "flight_id" TEXT NOT NULL,
    "cabin" "Cabin" NOT NULL,
    "total" INTEGER NOT NULL,
    "held" INTEGER NOT NULL DEFAULT 0,
    "sold" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cabin_inventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_holds" (
    "id" TEXT NOT NULL,
    "hold_ref" TEXT NOT NULL,
    "flight_id" TEXT NOT NULL,
    "cabin" "Cabin" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "HoldStatus" NOT NULL DEFAULT 'HELD',
    "hold_until" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fare_families" (
    "code" TEXT NOT NULL,
    "cabin" "Cabin" NOT NULL,
    "name" TEXT NOT NULL,
    "carry_on_kg" INTEGER NOT NULL,
    "checked_kg" INTEGER NOT NULL,
    "changeable" BOOLEAN NOT NULL,
    "change_fee" INTEGER NOT NULL,
    "refundable" BOOLEAN NOT NULL,
    "refund_fee_pct" INTEGER NOT NULL,
    "free_seat_selection" "FreeSeatSelection" NOT NULL,
    "standard_seat_fee" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fare_families_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "flight_fares" (
    "id" TEXT NOT NULL,
    "flight_id" TEXT NOT NULL,
    "fare_family_code" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "flight_fares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flight_seats" (
    "id" TEXT NOT NULL,
    "flight_id" TEXT NOT NULL,
    "seat_no" TEXT NOT NULL,
    "row" INTEGER NOT NULL,
    "cabin" "Cabin" NOT NULL,
    "seat_type" "SeatType" NOT NULL,
    "extra_fee" INTEGER NOT NULL DEFAULT 0,
    "status" "SeatStatus" NOT NULL DEFAULT 'AVAILABLE',
    "hold_ref" TEXT,
    "hold_expires_at" TIMESTAMP(3),

    CONSTRAINT "flight_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ancillary_catalog" (
    "code" TEXT NOT NULL,
    "type" "AncillaryType" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "weight_kg" INTEGER,
    "price" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ancillary_catalog_pkey" PRIMARY KEY ("code")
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
CREATE UNIQUE INDEX "airlines_code_key" ON "airlines"("code");

-- CreateIndex
CREATE UNIQUE INDEX "aircrafts_registration_key" ON "aircrafts"("registration");

-- CreateIndex
CREATE INDEX "flights_origin_code_destination_code_depart_at_idx" ON "flights"("origin_code", "destination_code", "depart_at");

-- CreateIndex
CREATE INDEX "flights_aircraft_id_depart_at_idx" ON "flights"("aircraft_id", "depart_at");

-- CreateIndex
CREATE UNIQUE INDEX "cabin_inventory_flight_id_cabin_key" ON "cabin_inventory"("flight_id", "cabin");

-- CreateIndex
CREATE INDEX "inventory_holds_status_hold_until_idx" ON "inventory_holds"("status", "hold_until");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_holds_hold_ref_flight_id_key" ON "inventory_holds"("hold_ref", "flight_id");

-- CreateIndex
CREATE UNIQUE INDEX "flight_fares_flight_id_fare_family_code_key" ON "flight_fares"("flight_id", "fare_family_code");

-- CreateIndex
CREATE INDEX "flight_seats_flight_id_hold_ref_idx" ON "flight_seats"("flight_id", "hold_ref");

-- CreateIndex
CREATE UNIQUE INDEX "flight_seats_flight_id_seat_no_key" ON "flight_seats"("flight_id", "seat_no");

-- CreateIndex
CREATE INDEX "outbox_published_at_created_at_idx" ON "outbox"("published_at", "created_at");

-- AddForeignKey
ALTER TABLE "aircrafts" ADD CONSTRAINT "aircrafts_airline_id_fkey" FOREIGN KEY ("airline_id") REFERENCES "airlines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flights" ADD CONSTRAINT "flights_airline_id_fkey" FOREIGN KEY ("airline_id") REFERENCES "airlines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flights" ADD CONSTRAINT "flights_aircraft_id_fkey" FOREIGN KEY ("aircraft_id") REFERENCES "aircrafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cabin_inventory" ADD CONSTRAINT "cabin_inventory_flight_id_fkey" FOREIGN KEY ("flight_id") REFERENCES "flights"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flight_fares" ADD CONSTRAINT "flight_fares_flight_id_fkey" FOREIGN KEY ("flight_id") REFERENCES "flights"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flight_fares" ADD CONSTRAINT "flight_fares_fare_family_code_fkey" FOREIGN KEY ("fare_family_code") REFERENCES "fare_families"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flight_seats" ADD CONSTRAINT "flight_seats_flight_id_fkey" FOREIGN KEY ("flight_id") REFERENCES "flights"("id") ON DELETE CASCADE ON UPDATE CASCADE;
