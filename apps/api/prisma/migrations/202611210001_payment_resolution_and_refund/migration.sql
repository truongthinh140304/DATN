-- Add REFUNDED status, admin resolution audit fields on Payment, and isImmediate flag on Reservation.
ALTER TYPE "PaymentTransactionStatus" ADD VALUE IF NOT EXISTS 'REFUNDED';

ALTER TABLE "reservations"
  ADD COLUMN "is_immediate" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "payments"
  ADD COLUMN "resolved_at" TIMESTAMP(3),
  ADD COLUMN "resolved_by" UUID,
  ADD COLUMN "resolve_note" TEXT;
