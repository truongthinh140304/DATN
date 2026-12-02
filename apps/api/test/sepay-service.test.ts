import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { env } from "../src/config/env.js";
import {
  buildSepayQrUrl,
  extractPaymentCode,
  processSepayWebhook,
  verifySepayWebhookAuth,
} from "../src/modules/payments/sepay.service.js";

function makePaymentMockTx() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: "lot-1",
        capacity: 5,
        is_active: true,
        hourly_rate: 20000,
        overstay_rate_per_hour: 30000,
        grace_period_minutes: 10,
        early_check_in_minutes: 10,
        payment_hold_minutes: 10,
      },
    ]),
    payment: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    reservation: {
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    parkingSession: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
    gateCommand: {
      create: vi.fn().mockResolvedValue({ id: "cmd-1" }),
    },
    gateEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "ev-1" }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: "audit-1" }),
    },
  };
}

describe("SePay payment & receipt service", () => {
  it("extracts payment code from webhook code or transfer content", () => {
    expect(
      extractPaymentCode({ id: 1, code: "SPB9A2K4M7", transferAmount: 40000 }),
    ).toBe("SPB9A2K4M7");
    expect(
      extractPaymentCode({
        id: 2,
        content: "MBVCB.123456.SPP7K3M9N2 chuyen tien phat",
        transferAmount: 30000,
      }),
    ).toBe("SPP7K3M9N2");
    expect(
      extractPaymentCode({
        id: 3,
        content: "chuyen tien an trua",
        transferAmount: 50000,
      }),
    ).toBeNull();
  });

  it("validates SePay Apikey authorization header and builds VietQR URL", () => {
    expect(verifySepayWebhookAuth(`Apikey ${env.SEPAY_WEBHOOK_API_KEY}`)).toBe(
      true,
    );
    expect(verifySepayWebhookAuth("Apikey wrong_key")).toBe(false);
    expect(verifySepayWebhookAuth(undefined)).toBe(false);

    const qr = buildSepayQrUrl({ amount: 40000, paymentCode: "SPB1234567" });
    expect(qr).toContain("amount=40000");
    expect(qr).toContain("des=SPB1234567");
  });

  it("confirms immediate booking reservation, shifts startsAt to paidAt, and issues receipt", async () => {
    const tx = makePaymentMockTx();
    const createdAt = new Date("2026-11-15T10:00:00.000Z");
    const paidAt = new Date("2026-11-15T10:06:00.000Z"); // paid 6 minutes after creating booking
    const reservation = {
      id: "res-1",
      lotId: "lot-1",
      status: "PENDING",
      isImmediate: true,
      durationHours: 2,
      startsAt: createdAt,
      expiresAt: new Date("2026-11-15T12:00:00.000Z"),
      vehicle: { plateNumber: "30A-12345", plateNormalized: "30A12345" },
      lot: { id: "lot-1", name: "Lot 1" },
    };
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-1",
        paymentCode: "SPB9A2K4M7",
        type: "BOOKING",
        status: "PENDING",
        userId: "user-1",
        amount: 40000,
        paidAmount: null,
        metadata: null,
        reservation,
        session: null,
      });
    tx.reservation.findUniqueOrThrow.mockResolvedValue(reservation);

    const result = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: 92704,
        gateway: "MBBank",
        accountNumber: "0123456789",
        code: "SPB9A2K4M7",
        content: "SPB9A2K4M7",
        transferType: "in",
        transferAmount: 40000,
        referenceCode: "FT24012345",
      },
      paidAt,
    );

    expect(result).toMatchObject({
      matched: true,
      duplicate: false,
      outcome: "booking_paid",
      paymentId: "pay-1",
      parkingMutated: true,
    });
    expect(result.receiptNumber).toMatch(/^BL-20261115-\d{6}$/);
    expect(tx.reservation.update).toHaveBeenCalledWith({
      where: { id: "res-1" },
      data: {
        status: "CONFIRMED",
        paymentStatus: "PAID",
        startsAt: paidAt,
        expiresAt: new Date("2026-11-15T12:06:00.000Z"),
      },
    });
  });

  it("handles cumulative UNDERPAID transfer -> top-up transfer -> PAID + receipt", async () => {
    const tx = makePaymentMockTx();
    const now = new Date("2026-11-15T10:02:00.000Z");
    const reservation = {
      id: "res-1",
      lotId: "lot-1",
      status: "PENDING",
      isImmediate: false,
      durationHours: 2,
      startsAt: new Date("2026-11-15T14:00:00.000Z"),
      expiresAt: new Date("2026-11-15T16:00:00.000Z"),
      vehicle: { plateNumber: "30A-12345", plateNormalized: "30A12345" },
      lot: { id: "lot-1", name: "Lot 1" },
    };

    // Transfer #1: 20,000 / 40,000 -> UNDERPAID, qrUrl updated for 20,000 shortfall
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-1",
        paymentCode: "SPB9A2K4M7",
        type: "BOOKING",
        status: "PENDING",
        userId: "user-1",
        amount: 40000,
        paidAmount: null,
        sepayTransactionId: null,
        metadata: null,
        reservation,
        session: null,
      });

    const firstResult = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: "tx-part-1",
        code: "SPB9A2K4M7",
        transferType: "in",
        transferAmount: 20000,
      },
      now,
    );

    expect(firstResult).toMatchObject({
      outcome: "underpaid",
      shortfall: 20000,
      totalReceived: 20000,
    });
    expect(tx.reservation.update).not.toHaveBeenCalled();
    expect(tx.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "UNDERPAID",
          paidAmount: 20000,
          qrUrl: expect.stringContaining("amount=20000"),
          metadata: expect.objectContaining({
            sepayTransactionIds: ["tx-part-1"],
            shortfall: 20000,
          }),
        }),
      }),
    );

    // Retry of tx-part-1 must be ignored idempotently via metadata.sepayTransactionIds!
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-1",
        paymentCode: "SPB9A2K4M7",
        type: "BOOKING",
        status: "UNDERPAID",
        userId: "user-1",
        amount: 40000,
        paidAmount: 20000,
        sepayTransactionId: "tx-part-1",
        metadata: { sepayTransactionIds: ["tx-part-1"] },
        reservation,
        session: null,
      });

    const duplicateRetry = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: "tx-part-1",
        code: "SPB9A2K4M7",
        transferType: "in",
        transferAmount: 20000,
      },
      now,
    );
    expect(duplicateRetry.duplicate).toBe(true);

    // Transfer #2: remaining 20,000 -> cumulative 40,000 >= 40,000 -> PAID + receipt!
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-1",
        paymentCode: "SPB9A2K4M7",
        type: "BOOKING",
        status: "UNDERPAID",
        userId: "user-1",
        amount: 40000,
        paidAmount: 20000,
        sepayTransactionId: "tx-part-1",
        metadata: { sepayTransactionIds: ["tx-part-1"] },
        reservation,
        session: null,
      });
    tx.reservation.findUniqueOrThrow.mockResolvedValue(reservation);

    const secondResult = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: "tx-part-2",
        code: "SPB9A2K4M7",
        transferType: "in",
        transferAmount: 20000,
      },
      now,
    );
    expect(secondResult).toMatchObject({
      outcome: "booking_paid",
      totalReceived: 40000,
    });
    expect(secondResult.receiptNumber).toMatch(/^BL-/);
    expect(tx.reservation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "CONFIRMED",
          paymentStatus: "PAID",
        }),
      }),
    );
  });

  it("auto-opens barrier when car is waiting at exit gate during overstay penalty payment", async () => {
    const tx = makePaymentMockTx();
    const now = new Date("2026-11-15T12:30:00.000Z");
    const session = {
      id: "sess-1",
      lotId: "lot-1",
      reservationId: "res-1",
      status: "ACTIVE",
      overstayFee: 30000,
      lastGateId: "main-gate-01",
      vehicle: { plateNumber: "30A-12345", plateNormalized: "30A12345" },
    };
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-pen-1",
        paymentCode: "SPP7K3M9N2",
        type: "OVERSTAY_PENALTY",
        status: "PENDING",
        userId: "user-1",
        sessionId: "sess-1",
        amount: 30000,
        paidAmount: null,
        metadata: null,
        reservation: null,
        session,
      });
    tx.parkingSession.findUnique.mockResolvedValue(session);
    // Simulate car blocked at gate 1 minute ago
    tx.gateEvent.findFirst.mockResolvedValue({
      id: "ev-block-1",
      gateId: "main-gate-01",
      reason: "overstay_payment_required",
      occurredAt: new Date("2026-11-15T12:29:00.000Z"),
    });

    const result = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: 92706,
        gateway: "MBBank",
        code: "SPP7K3M9N2",
        transferType: "in",
        transferAmount: 30000,
      },
      now,
    );

    expect(result).toMatchObject({
      matched: true,
      outcome: "penalty_paid_auto_open",
      gateMutated: true,
      parkingMutated: true,
    });
    expect(tx.gateCommand.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          gateId: "main-gate-01",
          command: "OPEN",
        }),
      }),
    );
    expect(tx.parkingSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "sess-1" },
        data: expect.objectContaining({ status: "COMPLETED" }),
      }),
    );
  });

  it("keeps session ACTIVE with exit grace when customer proactively pays overstay penalty while still parked inside", async () => {
    const tx = makePaymentMockTx();
    const now = new Date("2026-11-15T12:30:00.000Z");
    const session = {
      id: "sess-1",
      lotId: "lot-1",
      reservationId: "res-1",
      status: "ACTIVE",
      overstayFee: 30000,
      lastGateId: "main-gate-01",
      vehicle: { plateNumber: "30A-12345", plateNormalized: "30A12345" },
    };
    tx.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pay-pen-2",
        paymentCode: "SPP8K4M9N3",
        type: "OVERSTAY_PENALTY",
        status: "PENDING",
        userId: "user-1",
        sessionId: "sess-1",
        amount: 30000,
        paidAmount: null,
        metadata: { proactive: true },
        reservation: null,
        session,
      });
    tx.parkingSession.findUnique.mockResolvedValue(session);
    // No recent overstay block event at gate -> car is still parked inside!
    tx.gateEvent.findFirst.mockResolvedValue(null);

    const result = await processSepayWebhook(
      tx as unknown as Prisma.TransactionClient,
      {
        id: 92707,
        gateway: "MBBank",
        code: "SPP8K4M9N3",
        transferType: "in",
        transferAmount: 30000,
      },
      now,
    );

    expect(result).toMatchObject({
      matched: true,
      outcome: "penalty_paid_ready_to_exit",
      gateMutated: false,
      parkingMutated: true,
    });
    expect(tx.gateCommand.create).not.toHaveBeenCalled();
    expect(tx.parkingSession.update).toHaveBeenCalledWith({
      where: { id: "sess-1" },
      data: { overstayPaidAt: now, overstayFee: 30000 },
    });
  });
});
