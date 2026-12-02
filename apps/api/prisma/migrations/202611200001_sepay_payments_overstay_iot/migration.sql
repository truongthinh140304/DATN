-- Upgrade for SePay online payments, electronic receipts, hourly pricing, overstay penalty, and ESP32-CAM snapshots.
CREATE TYPE "PaymentType" AS ENUM ('BOOKING', 'OVERSTAY_PENALTY');
CREATE TYPE "PaymentTransactionStatus" AS ENUM (
  'PENDING',
  'PAID',
  'EXPIRED',
  'CANCELLED',
  'UNDERPAID',
  'PAID_LATE_REFUND_REQUIRED'
);

-- 1. ParkingLot pricing & timing rules (car-only hourly parking).
ALTER TABLE "parking_lots"
  ADD COLUMN "hourly_rate" INTEGER NOT NULL DEFAULT 20000,
  ADD COLUMN "overstay_rate_per_hour" INTEGER NOT NULL DEFAULT 30000,
  ADD COLUMN "grace_period_minutes" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "early_check_in_minutes" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "payment_hold_minutes" INTEGER NOT NULL DEFAULT 10;

ALTER TABLE "parking_lots"
  ADD CONSTRAINT "parking_lots_hourly_rate_chk" CHECK ("hourly_rate" >= 1000),
  ADD CONSTRAINT "parking_lots_overstay_rate_chk" CHECK ("overstay_rate_per_hour" >= 1000),
  ADD CONSTRAINT "parking_lots_grace_period_chk" CHECK ("grace_period_minutes" >= 0 AND "grace_period_minutes" <= 120),
  ADD CONSTRAINT "parking_lots_early_check_in_chk" CHECK ("early_check_in_minutes" >= 0 AND "early_check_in_minutes" <= 120),
  ADD CONSTRAINT "parking_lots_payment_hold_chk" CHECK ("payment_hold_minutes" >= 1 AND "payment_hold_minutes" <= 60);

-- 2. Reservations: unpaid hold deadline + pricing snapshots.
ALTER TABLE "reservations"
  ALTER COLUMN "status" SET DEFAULT 'PENDING',
  ALTER COLUMN "payment_status" SET DEFAULT 'UNPAID',
  ADD COLUMN "duration_hours" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "hourly_rate_snapshot" INTEGER NOT NULL DEFAULT 20000,
  ADD COLUMN "total_amount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "payment_expires_at" TIMESTAMP(3);

CREATE INDEX "reservations_lot_status_window_idx"
  ON "reservations"("lot_id", "status", "starts_at", "expires_at");

-- 3. ParkingSession: overstay tracking & gate reference for auto-open after penalty payment.
ALTER TABLE "parking_sessions"
  ADD COLUMN "overstay_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "overstay_fee" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "overstay_paid_at" TIMESTAMP(3),
  ADD COLUMN "last_gate_id" TEXT;

-- 4. GateEvent: ESP32-CAM snapshot image URL & linked penalty payment.
ALTER TABLE "gate_events"
  ADD COLUMN "image_url" TEXT,
  ADD COLUMN "payment_id" UUID;

-- 5. Payments & Receipts table (SePay VietQR + Webhook idempotency).
CREATE TABLE "payments" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "payment_code" TEXT NOT NULL,
  "receipt_number" TEXT,
  "type" "PaymentType" NOT NULL,
  "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'PENDING',
  "user_id" UUID NOT NULL,
  "reservation_id" UUID,
  "session_id" UUID,
  "amount" INTEGER NOT NULL,
  "paid_amount" INTEGER,
  "currency" TEXT NOT NULL DEFAULT 'VND',
  "provider" TEXT NOT NULL DEFAULT 'SEPAY',
  "sepay_transaction_id" TEXT,
  "bank_gateway" TEXT,
  "bank_account_number" TEXT,
  "reference_code" TEXT,
  "transfer_content" TEXT,
  "qr_url" TEXT,
  "expires_at" TIMESTAMP(3),
  "paid_at" TIMESTAMP(3),
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payments_payment_code_key" ON "payments"("payment_code");
CREATE UNIQUE INDEX "payments_receipt_number_key" ON "payments"("receipt_number");
CREATE UNIQUE INDEX "payments_sepay_transaction_id_key" ON "payments"("sepay_transaction_id");
CREATE INDEX "payments_user_id_created_at_idx" ON "payments"("user_id", "created_at");
CREATE INDEX "payments_reservation_id_idx" ON "payments"("reservation_id");
CREATE INDEX "payments_session_id_idx" ON "payments"("session_id");
CREATE INDEX "payments_status_idx" ON "payments"("status");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_reservation_id_fkey"
  FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_session_id_fkey"
  FOREIGN KEY ("session_id") REFERENCES "parking_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
