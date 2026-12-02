import type { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizePlate,
  plausiblePlate,
} from "../src/modules/gate/plate-utils.js";
import {
  clearHardwareStatusesForTests,
  computeOverstayBreakdown,
  listHardwareStatuses,
  processGateScan,
  updateHardwareStatus,
  type GateScanConfig,
} from "../src/modules/gate/gate.service.js";
import { computePeakOverlap } from "../src/modules/parking/parking.service.js";

const baseConfig: GateScanConfig = {
  reentryCooldownSeconds: 15,
  minOcrConfidence: 0.65,
  minPlateSamples: 2,
};

function makeMockTx() {
  let eventCounter = 0;
  let paymentCounter = 0;
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: "lot-1",
        capacity: 10,
        is_active: true,
        hourly_rate: 20000,
        overstay_rate_per_hour: 30000,
        grace_period_minutes: 10,
        early_check_in_minutes: 10,
        payment_hold_minutes: 10,
      },
    ]),
    reservation: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    vehicle: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    parkingSession: {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      update: vi.fn().mockResolvedValue({ id: "session-1" }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({ id: "session-1" }),
    },
    payment: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi
        .fn()
        .mockImplementation(
          async ({ data }: { data: Record<string, unknown> }) => ({
            id: "pay-existing",
            paymentCode: "SPPOLD1234",
            ...data,
          }),
        ),
      create: vi
        .fn()
        .mockImplementation(
          async ({ data }: { data: Record<string, unknown> }) => ({
            id: `pay-${++paymentCounter}`,
            ...data,
          }),
        ),
    },
    gateCommand: {
      create: vi.fn().mockResolvedValue({ id: "cmd-1" }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: "audit-1" }),
    },
    gateEvent: {
      create: vi.fn().mockImplementation(async () => ({
        id: `event-${++eventCounter}`,
      })),
    },
  };
  return tx;
}

afterEach(() => {
  clearHardwareStatusesForTests();
});

describe("plate utilities & sweep-line availability", () => {
  it("normalizes dashes, dots, spaces, and case", () => {
    expect(normalizePlate(" 30a-123.45 ")).toBe("30A12345");
    expect(normalizePlate("51F\u2013678.90")).toBe("51F67890");
  });

  it("validates Vietnamese plate patterns", () => {
    expect(plausiblePlate("30A12345")).toBe(true);
    expect(plausiblePlate("51AB12345")).toBe(true);
    expect(plausiblePlate("29C1234")).toBe(true);
    expect(plausiblePlate("ABCD1234")).toBe(false);
    expect(plausiblePlate("INVALID")).toBe(false);
    expect(plausiblePlate("12")).toBe(false);
  });

  it("computes peak concurrent overlap accurately for back-to-back slots", () => {
    const h = (hour: number) => Date.UTC(2026, 10, 10, hour, 0, 0);
    const peak = computePeakOverlap(
      [
        { startMs: h(8), endMs: h(10) },
        { startMs: h(10), endMs: h(12) },
      ],
      h(9),
      h(11),
    );
    expect(peak).toBe(1);

    const peak2 = computePeakOverlap(
      [
        { startMs: h(8), endMs: h(10) },
        { startMs: h(10), endMs: h(12) },
        { startMs: h(9) + 1800_000, endMs: h(10) + 1800_000 },
      ],
      h(9),
      h(11),
    );
    expect(peak2).toBe(2);
  });

  it("computes proactive overstay breakdown and honors post-payment exit grace", () => {
    const expiresAt = new Date("2026-11-15T12:00:00.000Z");
    const overdue = computeOverstayBreakdown({
      now: new Date("2026-11-15T12:25:00.000Z"),
      plannedExpiresAt: expiresAt,
      gracePeriodMinutes: 10,
      overstayRatePerHour: 30000,
      alreadyPaidPenalty: 0,
    });
    expect(overdue).toMatchObject({
      isOverstay: true,
      overstayMinutes: 25,
      remainingPenalty: 30000,
      billableHours: 1,
    });

    const afterPrepay = computeOverstayBreakdown({
      now: new Date("2026-11-15T12:30:00.000Z"),
      plannedExpiresAt: expiresAt,
      gracePeriodMinutes: 10,
      overstayRatePerHour: 30000,
      alreadyPaidPenalty: 30000,
      overstayPaidAt: new Date("2026-11-15T12:26:00.000Z"),
    });
    expect(afterPrepay.isOverstay).toBe(false);
    expect(afterPrepay.remainingPenalty).toBe(0);
  });
});

describe("gate hardware paired heartbeat separation", () => {
  it("tracks CAMERA and BARRIER heartbeats independently for the same gateId", () => {
    updateHardwareStatus({
      gateId: "main-gate-01",
      role: "CAMERA",
      cameraConnected: true,
      arduinoPort: "192.168.1.50",
    });
    updateHardwareStatus({
      gateId: "main-gate-01",
      role: "BARRIER",
      esp32Connected: true,
      arduinoPort: "192.168.1.51",
    });

    const [status] = listHardwareStatuses();
    expect(status.barrierMode).toBe("PAIRED");
    expect(status.cameraConnected).toBe(true);
    expect(status.cameraIp).toBe("192.168.1.50");
    expect(status.barrierConnected).toBe(true);
    expect(status.barrierIp).toBe("192.168.1.51");
  });
});

describe("gate barrier scan decision engine", () => {
  it("denies invalid plate format without opening barrier", async () => {
    const tx = makeMockTx();
    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "BAD-PLATE",
        ocrConfidence: 0.99,
        plateSamples: 3,
      },
      baseConfig,
    );
    expect(outcome).toMatchObject({
      direction: "UNKNOWN",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "invalid_plate_format",
      businessMutated: false,
    });
  });

  it("denies weak OCR confidence or too few frames", async () => {
    const tx = makeMockTx();
    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.45,
        plateSamples: 1,
      },
      baseConfig,
    );
    expect(outcome).toMatchObject({
      direction: "UNKNOWN",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "weak_ocr_evidence",
      businessMutated: false,
    });
  });

  it("denies unregistered plate at gate entry", async () => {
    const tx = makeMockTx();
    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.92,
        plateSamples: 3,
      },
      baseConfig,
    );
    expect(outcome).toMatchObject({
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "vehicle_not_registered",
      plateNormalized: "30A12345",
    });
  });

  it("allows entry and enqueues remote GateCommand OPEN in 2-board ESP32 mode (localServo: false)", async () => {
    const tx = makeMockTx();
    const now = new Date("2026-11-15T09:53:00.000Z");
    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    tx.reservation.findMany.mockResolvedValue([
      {
        id: "res-1",
        lotId: "lot-1",
        status: "CONFIRMED",
        paymentStatus: "PAID",
        startsAt: new Date("2026-11-15T10:00:00.000Z"),
        expiresAt: new Date("2026-11-15T12:00:00.000Z"),
        lot: { earlyCheckInMinutes: 10 },
        payments: [{ id: "pay-1" }],
      },
    ]);

    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        lotId: "lot-1",
        plateRaw: "30a-123.45",
        ocrConfidence: 0.94,
        plateSamples: 2,
        localServo: false,
        imageUrl: "test.jpg",
        timestamp: now,
      },
      baseConfig,
    );

    expect(outcome).toMatchObject({
      direction: "ENTRY",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: "valid_reservation_entry",
      plateNormalized: "30A12345",
      commandEnqueued: true,
      businessMutated: true,
    });
    expect(tx.gateCommand.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          gateId: "main-gate-01",
          command: "OPEN",
          durationMs: 5000,
        }),
      }),
    );
  });

  it("blocks unpaid reservations with payment_required", async () => {
    const tx = makeMockTx();
    const now = new Date("2026-11-15T10:00:00.000Z");
    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    tx.reservation.findMany.mockResolvedValue([
      {
        id: "res-1",
        lotId: "lot-1",
        status: "PENDING",
        paymentStatus: "UNPAID",
        startsAt: new Date("2026-11-15T09:30:00.000Z"),
        expiresAt: new Date("2026-11-15T12:00:00.000Z"),
        lot: { earlyCheckInMinutes: 10 },
        payments: [{ id: "pay-unpaid" }],
      },
    ]);

    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.94,
        plateSamples: 2,
        timestamp: now,
      },
      baseConfig,
    );

    expect(outcome).toMatchObject({
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "payment_required",
      paymentId: "pay-unpaid",
      businessMutated: false,
    });
    expect(tx.parkingSession.create).not.toHaveBeenCalled();
  });

  it("applies reentry cooldown and allows on-time exit within grace period", async () => {
    const tx = makeMockTx();
    const checkedInAt = new Date("2026-11-15T10:00:00.000Z");
    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    tx.parkingSession.findFirst.mockResolvedValue({
      id: "session-1",
      lotId: "lot-1",
      reservationId: "res-1",
      checkedInAt,
      overstayPaidAt: null,
      lot: {
        id: "lot-1",
        name: "Lot A",
        gracePeriodMinutes: 10,
        overstayRatePerHour: 30000,
      },
      reservation: {
        id: "res-1",
        expiresAt: new Date("2026-11-15T12:00:00.000Z"),
      },
      payments: [],
    });

    const tooSoon = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.91,
        plateSamples: 3,
        timestamp: new Date(checkedInAt.getTime() + 5_000),
      },
      baseConfig,
    );
    expect(tooSoon).toMatchObject({
      direction: "EXIT",
      decision: "COOLDOWN",
      barrierAction: "STAY_CLOSED",
      reason: "reentry_cooldown",
      businessMutated: false,
    });

    const exitingWithinGrace = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.91,
        plateSamples: 3,
        timestamp: new Date("2026-11-15T12:05:00.000Z"),
      },
      baseConfig,
    );
    expect(exitingWithinGrace).toMatchObject({
      direction: "EXIT",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: "active_session_exit",
      sessionId: "session-1",
      businessMutated: true,
    });
  });

  it("blocks overstaying exit, creates SePay penalty payment, and reuses it on duplicate scans", async () => {
    const tx = makeMockTx();
    const checkedInAt = new Date("2026-11-15T10:00:00.000Z");
    const expiresAt = new Date("2026-11-15T12:00:00.000Z");

    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    tx.parkingSession.findFirst.mockResolvedValue({
      id: "session-1",
      lotId: "lot-1",
      reservationId: "res-1",
      checkedInAt,
      overstayPaidAt: null,
      lot: {
        id: "lot-1",
        name: "Lot A",
        gracePeriodMinutes: 10,
        overstayRatePerHour: 30000,
      },
      reservation: { id: "res-1", expiresAt },
      payments: [],
    });

    const blocked = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.95,
        plateSamples: 2,
        timestamp: new Date("2026-11-15T12:25:00.000Z"),
      },
      baseConfig,
    );

    expect(blocked).toMatchObject({
      direction: "EXIT",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "overstay_payment_required",
      overstayMinutes: 25,
      overstayFee: 30000,
      businessMutated: true,
    });
    expect(blocked.paymentCode).toMatch(/^SPP/);
    expect(tx.payment.create).toHaveBeenCalledTimes(1);

    tx.parkingSession.findFirst.mockResolvedValue({
      id: "session-1",
      lotId: "lot-1",
      reservationId: "res-1",
      checkedInAt,
      overstayPaidAt: null,
      lot: {
        id: "lot-1",
        name: "Lot A",
        gracePeriodMinutes: 10,
        overstayRatePerHour: 30000,
      },
      reservation: { id: "res-1", expiresAt },
      payments: [
        {
          id: "pay-1",
          paymentCode: blocked.paymentCode,
          status: "PENDING",
          amount: 30000,
          qrUrl: blocked.qrUrl,
        },
      ],
    });

    const blockedAgain = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.95,
        plateSamples: 2,
        timestamp: new Date("2026-11-15T12:26:00.000Z"),
      },
      baseConfig,
    );
    expect(blockedAgain.paymentId).toBe("pay-1");
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });

  it("allows EXIT within 5-minute grace window after overstay penalty COMPLETED session (prevents trapping car inside)", async () => {
    const tx = makeMockTx();
    const now = new Date("2026-11-15T12:28:00.000Z");
    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    // First findFirst (ACTIVE session) returns null; second findFirst (recently COMPLETED with overstayPaidAt <= 5m) matches!
    tx.parkingSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "session-completed-1",
        lotId: "lot-1",
        reservationId: "res-1",
        status: "COMPLETED",
        overstayPaidAt: new Date("2026-11-15T12:26:00.000Z"),
      });

    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        lotId: "lot-1",
        plateRaw: "30A-12345",
        ocrConfidence: 0.95,
        plateSamples: 2,
        localServo: false,
        timestamp: now,
      },
      baseConfig,
    );

    expect(outcome).toMatchObject({
      direction: "EXIT",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: "overstay_paid_exit_grace",
      sessionId: "session-completed-1",
      commandEnqueued: true,
    });
    expect(tx.gateCommand.create).toHaveBeenCalledTimes(1);
  });

  it("allows EXIT and completes session when customer proactively paid overstay penalty on Web", async () => {
    const tx = makeMockTx();
    const now = new Date("2026-11-15T12:30:00.000Z");
    tx.vehicle.findUnique.mockResolvedValue({
      id: "veh-1",
      ownerId: "user-1",
      isActive: true,
      owner: { id: "user-1", isActive: true },
    });
    tx.parkingSession.findFirst.mockResolvedValueOnce({
      id: "session-1",
      lotId: "lot-1",
      reservationId: "res-1",
      checkedInAt: new Date("2026-11-15T10:00:00.000Z"),
      overstayPaidAt: new Date("2026-11-15T12:26:00.000Z"),
      lot: {
        id: "lot-1",
        name: "Lot A",
        gracePeriodMinutes: 10,
        overstayRatePerHour: 30000,
      },
      reservation: {
        id: "res-1",
        expiresAt: new Date("2026-11-15T12:00:00.000Z"),
      },
      payments: [{ id: "pay-pen-1", status: "PAID", amount: 30000, paidAmount: 30000 }],
    });

    const outcome = await processGateScan(
      tx as unknown as Prisma.TransactionClient,
      {
        gateId: "main-gate-01",
        plateRaw: "30A-12345",
        ocrConfidence: 0.95,
        plateSamples: 2,
        timestamp: now,
      },
      baseConfig,
    );

    expect(outcome).toMatchObject({
      direction: "EXIT",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: "overstay_paid_exit",
      businessMutated: true,
    });
    expect(tx.parkingSession.updateMany).toHaveBeenCalledTimes(1);
  });
});
