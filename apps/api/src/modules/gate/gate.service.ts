import type {
  BarrierAction,
  GateDecision,
  GateDirection,
  Prisma,
} from "@prisma/client";
import {
  expireStaleReservations,
  lockParkingLot,
} from "../parking/parking.service.js";
import {
  buildSepayQrUrl,
  generatePaymentCode,
} from "../payments/sepay.service.js";
import { normalizePlate, plausiblePlate } from "./plate-utils.js";

export type GateDeviceRole = "ALL_IN_ONE" | "CAMERA" | "BARRIER";

export type GateScanInput = {
  gateId: string;
  lotId?: string;
  plateRaw: string;
  ocrConfidence: number;
  vehicleConfidence?: number | null;
  plateSamples: number;
  imageUrl?: string | null;
  localServo?: boolean;
  timestamp?: Date;
  metadata?: Record<string, unknown>;
};

export type GateScanConfig = {
  reentryCooldownSeconds: number;
  minOcrConfidence: number;
  minPlateSamples: number;
};

export type GateScanOutcome = {
  direction: GateDirection;
  decision: GateDecision;
  barrierAction: BarrierAction;
  reason: string;
  plateNormalized: string;
  lotId: string | null;
  reservationId: string | null;
  sessionId: string | null;
  paymentId: string | null;
  overstayMinutes: number | null;
  overstayFee: number | null;
  paymentCode: string | null;
  qrUrl: string | null;
  imageUrl: string | null;
  eventId: string;
  durationMs: number;
  commandEnqueued: boolean;
  businessMutated: boolean;
};

export type GateHardwareStatus = {
  gateId: string;
  lotId: string | null;
  deviceType: string;
  barrierMode: "ALL_IN_ONE" | "PAIRED";
  cameraConnected: boolean;
  cameraLastSeenAt: string | null;
  cameraIp: string | null;
  barrierConnected: boolean;
  barrierLastSeenAt: string | null;
  barrierIp: string | null;
  arduinoConnected: boolean;
  esp32Connected: boolean;
  arduinoPort: string | null;
  lastHeartbeatAt: string;
  lastScanAt: string | null;
  lastPlate: string | null;
  lastImageUrl: string | null;
};

const hardwareStatusMap = new Map<string, GateHardwareStatus>();
const POST_PENALTY_REEXIT_GRACE_MS = 5 * 60_000;

export function updateHardwareStatus(input: {
  gateId: string;
  lotId?: string | null;
  role?: GateDeviceRole;
  deviceType?: string;
  cameraConnected?: boolean;
  arduinoConnected?: boolean;
  esp32Connected?: boolean;
  arduinoPort?: string | null;
  lastHeartbeatAt?: string;
}) {
  const existing = hardwareStatusMap.get(input.gateId);
  const nowIso = input.lastHeartbeatAt ?? new Date().toISOString();
  const role: GateDeviceRole = input.role ?? "ALL_IN_ONE";

  let cameraConnected = existing?.cameraConnected ?? false;
  let cameraLastSeenAt = existing?.cameraLastSeenAt ?? null;
  let cameraIp = existing?.cameraIp ?? null;

  let barrierConnected = existing?.barrierConnected ?? false;
  let barrierLastSeenAt = existing?.barrierLastSeenAt ?? null;
  let barrierIp = existing?.barrierIp ?? null;

  let barrierMode: "ALL_IN_ONE" | "PAIRED" =
    existing?.barrierMode ?? "ALL_IN_ONE";

  if (role === "CAMERA") {
    cameraConnected = input.cameraConnected ?? true;
    cameraLastSeenAt = nowIso;
    cameraIp = input.arduinoPort ?? existing?.cameraIp ?? "WiFi";
    barrierMode = "PAIRED";
  } else if (role === "BARRIER") {
    barrierConnected = input.esp32Connected ?? input.arduinoConnected ?? true;
    barrierLastSeenAt = nowIso;
    barrierIp = input.arduinoPort ?? existing?.barrierIp ?? "WiFi";
    barrierMode = "PAIRED";
  } else {
    cameraConnected = input.cameraConnected ?? true;
    cameraLastSeenAt = nowIso;
    cameraIp = input.arduinoPort ?? existing?.cameraIp ?? "WiFi";
    barrierConnected = input.esp32Connected ?? input.arduinoConnected ?? true;
    barrierLastSeenAt = nowIso;
    barrierIp = input.arduinoPort ?? existing?.barrierIp ?? "WiFi";
    barrierMode = "ALL_IN_ONE";
  }

  const deviceType =
    barrierMode === "PAIRED"
      ? "ESP32-CAM + ESP32-Barrier"
      : (input.deviceType ?? existing?.deviceType ?? "ESP32-CAM (All-in-One)");

  hardwareStatusMap.set(input.gateId, {
    gateId: input.gateId,
    lotId: input.lotId ?? existing?.lotId ?? null,
    deviceType,
    barrierMode,
    cameraConnected,
    cameraLastSeenAt,
    cameraIp,
    barrierConnected,
    barrierLastSeenAt,
    barrierIp,
    arduinoConnected: barrierConnected,
    esp32Connected: barrierConnected,
    arduinoPort: barrierIp ?? cameraIp,
    lastHeartbeatAt: nowIso,
    lastScanAt: existing?.lastScanAt ?? null,
    lastPlate: existing?.lastPlate ?? null,
    lastImageUrl: existing?.lastImageUrl ?? null,
  });
}

export function touchHardwareScan(
  gateId: string,
  lotId: string | null,
  plateNormalized: string | null,
  imageUrl?: string | null,
  localServo?: boolean,
) {
  const existing = hardwareStatusMap.get(gateId);
  const nowIso = new Date().toISOString();
  const inferredMode: "ALL_IN_ONE" | "PAIRED" =
    localServo === false
      ? "PAIRED"
      : (existing?.barrierMode ?? "ALL_IN_ONE");

  hardwareStatusMap.set(gateId, {
    gateId,
    lotId: lotId ?? existing?.lotId ?? null,
    deviceType:
      inferredMode === "PAIRED"
        ? "ESP32-CAM + ESP32-Barrier"
        : (existing?.deviceType ?? "ESP32-CAM"),
    barrierMode: inferredMode,
    cameraConnected: true,
    cameraLastSeenAt: nowIso,
    cameraIp: existing?.cameraIp ?? "WiFi",
    barrierConnected: existing?.barrierConnected ?? localServo !== false,
    barrierLastSeenAt:
      existing?.barrierLastSeenAt ?? (localServo === false ? null : nowIso),
    barrierIp: existing?.barrierIp ?? (localServo === false ? null : "WiFi"),
    arduinoConnected: existing?.barrierConnected ?? localServo !== false,
    esp32Connected: existing?.barrierConnected ?? localServo !== false,
    arduinoPort: existing?.arduinoPort ?? "WiFi",
    lastHeartbeatAt: nowIso,
    lastScanAt: nowIso,
    lastPlate: plateNormalized ?? existing?.lastPlate ?? null,
    lastImageUrl: imageUrl ?? existing?.lastImageUrl ?? null,
  });
}

export function hasSeparateBarrierController(gateId: string): boolean {
  const status = hardwareStatusMap.get(gateId);
  if (!status) return false;
  return status.barrierMode === "PAIRED";
}

export function listHardwareStatuses(): Array<
  GateHardwareStatus & {
    stale: boolean;
    cameraStale: boolean;
    barrierStale: boolean;
  }
> {
  const nowMs = Date.now();
  return [...hardwareStatusMap.values()].map((item) => {
    const cameraStale =
      !item.cameraLastSeenAt ||
      nowMs - new Date(item.cameraLastSeenAt).getTime() > 30_000;
    const barrierStale =
      !item.barrierLastSeenAt ||
      nowMs - new Date(item.barrierLastSeenAt).getTime() > 30_000;
    return {
      ...item,
      cameraStale,
      barrierStale,
      stale: nowMs - new Date(item.lastHeartbeatAt).getTime() > 30_000,
    };
  });
}

export function clearHardwareStatusesForTests() {
  hardwareStatusMap.clear();
}

export function computeOverstayBreakdown(params: {
  now: Date;
  plannedExpiresAt: Date;
  gracePeriodMinutes: number;
  overstayRatePerHour: number;
  alreadyPaidPenalty: number;
  overstayPaidAt?: Date | null;
}) {
  const graceMs = Math.max(0, params.gracePeriodMinutes) * 60_000;
  const originalDeadlineMs = params.plannedExpiresAt.getTime() + graceMs;
  const nowMs = params.now.getTime();

  // If customer already paid penalty earlier while parked inside, grant a fresh exit window!
  if (params.overstayPaidAt) {
    const postPayWindowMs = Math.max(10, params.gracePeriodMinutes) * 60_000;
    const postPayDeadlineMs = params.overstayPaidAt.getTime() + postPayWindowMs;
    if (nowMs <= postPayDeadlineMs) {
      return {
        isOverstay: false,
        overstayMinutes: Math.max(
          0,
          Math.ceil((nowMs - params.plannedExpiresAt.getTime()) / 60_000),
        ),
        totalAccruedFee: params.alreadyPaidPenalty,
        remainingPenalty: 0,
        billableHours: 0,
      };
    }
  }

  if (nowMs <= originalDeadlineMs) {
    return {
      isOverstay: false,
      overstayMinutes: 0,
      totalAccruedFee: 0,
      remainingPenalty: 0,
      billableHours: 0,
    };
  }

  const overstayMinutes = Math.max(
    1,
    Math.ceil((nowMs - params.plannedExpiresAt.getTime()) / 60_000),
  );
  const billableHours = Math.max(
    1,
    Math.ceil((nowMs - originalDeadlineMs) / 3_600_000),
  );
  const totalAccruedFee = billableHours * params.overstayRatePerHour;
  const remainingPenalty = Math.max(
    0,
    totalAccruedFee - params.alreadyPaidPenalty,
  );

  return {
    isOverstay: remainingPenalty > 0,
    overstayMinutes,
    totalAccruedFee,
    remainingPenalty,
    billableHours,
  };
}

export async function processGateScan(
  tx: Prisma.TransactionClient,
  input: GateScanInput,
  config: GateScanConfig,
): Promise<GateScanOutcome> {
  const now = input.timestamp ?? new Date();
  const plateNormalized = normalizePlate(input.plateRaw);
  const needsRemoteCommand =
    input.localServo === false || hasSeparateBarrierController(input.gateId);

  const recordEvent = async (params: {
    lotId?: string | null;
    direction: GateDirection;
    decision: GateDecision;
    barrierAction: BarrierAction;
    reason: string;
    reservationId?: string | null;
    sessionId?: string | null;
    paymentId?: string | null;
    overstayMinutes?: number | null;
    overstayFee?: number | null;
    paymentCode?: string | null;
    qrUrl?: string | null;
    businessMutated?: boolean;
  }): Promise<GateScanOutcome> => {
    const resolvedLotId = params.lotId ?? input.lotId ?? null;
    const durationMs = params.barrierAction === "OPEN" ? 5000 : 0;
    let commandEnqueued = false;

    if (params.barrierAction === "OPEN" && needsRemoteCommand) {
      await tx.gateCommand.create({
        data: {
          gateId: input.gateId,
          lotId: resolvedLotId,
          command: "OPEN",
          durationMs,
          status: "PENDING",
          expiresAt: new Date(now.getTime() + 20_000),
        },
      });
      commandEnqueued = true;
    }

    const event = await tx.gateEvent.create({
      data: {
        gateId: input.gateId,
        lotId: resolvedLotId,
        direction: params.direction,
        source: "CAMERA",
        decision: params.decision,
        barrierAction: params.barrierAction,
        reason: params.reason,
        plateRaw: input.plateRaw,
        plateNormalized: plateNormalized || null,
        ocrConfidence: input.ocrConfidence,
        plateSamples: input.plateSamples,
        imageUrl: input.imageUrl ?? null,
        reservationId: params.reservationId ?? null,
        sessionId: params.sessionId ?? null,
        paymentId: params.paymentId ?? null,
        occurredAt: now,
        ...(input.metadata
          ? { metadata: input.metadata as Prisma.InputJsonValue }
          : {}),
      },
    });
    return {
      direction: params.direction,
      decision: params.decision,
      barrierAction: params.barrierAction,
      reason: params.reason,
      plateNormalized,
      lotId: resolvedLotId,
      reservationId: params.reservationId ?? null,
      sessionId: params.sessionId ?? null,
      paymentId: params.paymentId ?? null,
      overstayMinutes: params.overstayMinutes ?? null,
      overstayFee: params.overstayFee ?? null,
      paymentCode: params.paymentCode ?? null,
      qrUrl: params.qrUrl ?? null,
      imageUrl: input.imageUrl ?? null,
      eventId: event.id,
      durationMs,
      commandEnqueued,
      businessMutated: Boolean(params.businessMutated),
    };
  };

  if (!plateNormalized || !plausiblePlate(plateNormalized)) {
    return recordEvent({
      direction: "UNKNOWN",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "invalid_plate_format",
    });
  }

  if (
    input.ocrConfidence < config.minOcrConfidence ||
    input.plateSamples < config.minPlateSamples
  ) {
    return recordEvent({
      direction: "UNKNOWN",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "weak_ocr_evidence",
    });
  }

  await expireStaleReservations(tx, now);

  const vehicle = await tx.vehicle.findUnique({
    where: { plateNormalized },
    include: { owner: { select: { id: true, isActive: true } } },
  });
  if (!vehicle) {
    return recordEvent({
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "vehicle_not_registered",
    });
  }
  if (!vehicle.isActive || !vehicle.owner.isActive) {
    return recordEvent({
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "vehicle_inactive",
    });
  }

  // EXIT FLOW: check if vehicle currently has an active session in the parking lot.
  const activeSession = await tx.parkingSession.findFirst({
    where: { vehicleId: vehicle.id, status: "ACTIVE" },
    include: {
      lot: true,
      reservation: true,
      payments: {
        where: { type: "OVERSTAY_PENALTY" },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (activeSession) {
    const elapsedSeconds =
      (now.getTime() - activeSession.checkedInAt.getTime()) / 1000;
    if (elapsedSeconds < config.reentryCooldownSeconds) {
      return recordEvent({
        lotId: activeSession.lotId,
        direction: "EXIT",
        decision: "COOLDOWN",
        barrierAction: "STAY_CLOSED",
        reason: "reentry_cooldown",
        reservationId: activeSession.reservationId,
        sessionId: activeSession.id,
      });
    }

    if (input.lotId && activeSession.lotId !== input.lotId) {
      return recordEvent({
        lotId: input.lotId,
        direction: "EXIT",
        decision: "DENY",
        barrierAction: "STAY_CLOSED",
        reason: "wrong_lot",
        reservationId: activeSession.reservationId,
        sessionId: activeSession.id,
      });
    }

    const plannedExpiresAt = activeSession.reservation?.expiresAt ?? null;
    const graceMinutes = activeSession.lot.gracePeriodMinutes ?? 10;
    const overstayRate = activeSession.lot.overstayRatePerHour ?? 30000;
    const alreadyPaidPenalty = (activeSession.payments ?? [])
      .filter((item) => item.status === "PAID")
      .reduce((sum, item) => sum + (item.paidAmount ?? item.amount), 0);

    if (plannedExpiresAt) {
      const breakdown = computeOverstayBreakdown({
        now,
        plannedExpiresAt,
        gracePeriodMinutes: graceMinutes,
        overstayRatePerHour: overstayRate,
        alreadyPaidPenalty,
        overstayPaidAt: activeSession.overstayPaidAt,
      });

      if (breakdown.isOverstay && breakdown.remainingPenalty > 0) {
        const penaltyAmount = breakdown.remainingPenalty;

        let penaltyPayment = activeSession.payments?.find((item) =>
          ["PENDING", "UNDERPAID"].includes(item.status),
        );

        if (penaltyPayment) {
          if (penaltyPayment.amount < penaltyAmount) {
            const shortfall = Math.max(
              1000,
              penaltyAmount - (penaltyPayment.paidAmount ?? 0),
            );
            const newQrUrl = buildSepayQrUrl({
              amount: shortfall,
              paymentCode: penaltyPayment.paymentCode,
            });
            penaltyPayment = await tx.payment.update({
              where: { id: penaltyPayment.id },
              data: {
                amount: penaltyAmount,
                qrUrl: newQrUrl,
                status:
                  (penaltyPayment.paidAmount ?? 0) > 0
                    ? "UNDERPAID"
                    : "PENDING",
              },
            });
          }
        } else {
          const paymentCode = generatePaymentCode("OVERSTAY_PENALTY");
          const qrUrl = buildSepayQrUrl({
            amount: penaltyAmount,
            paymentCode,
          });
          penaltyPayment = await tx.payment.create({
            data: {
              paymentCode,
              type: "OVERSTAY_PENALTY",
              status: "PENDING",
              userId: vehicle.ownerId,
              reservationId: activeSession.reservationId,
              sessionId: activeSession.id,
              amount: penaltyAmount,
              qrUrl,
              metadata: {
                overstayMinutes: breakdown.overstayMinutes,
                billableHours: breakdown.billableHours,
                overstayRatePerHour: overstayRate,
                alreadyPaidPenalty,
                gateId: input.gateId,
              },
            },
          });
        }

        await tx.parkingSession.update({
          where: { id: activeSession.id },
          data: {
            overstayMinutes: breakdown.overstayMinutes,
            overstayFee: breakdown.totalAccruedFee,
            lastGateId: input.gateId,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: vehicle.ownerId,
            action: "GATE_EXIT_BLOCKED_OVERSTAY",
            entityType: "ParkingSession",
            entityId: activeSession.id,
            metadata: {
              gateId: input.gateId,
              plateNormalized,
              overstayMinutes: breakdown.overstayMinutes,
              penaltyAmount,
              paymentId: penaltyPayment.id,
              paymentCode: penaltyPayment.paymentCode,
            },
          },
        });

        return recordEvent({
          lotId: activeSession.lotId,
          direction: "EXIT",
          decision: "DENY",
          barrierAction: "STAY_CLOSED",
          reason: "overstay_payment_required",
          reservationId: activeSession.reservationId,
          sessionId: activeSession.id,
          paymentId: penaltyPayment.id,
          overstayMinutes: breakdown.overstayMinutes,
          overstayFee: penaltyAmount,
          paymentCode: penaltyPayment.paymentCode,
          qrUrl: penaltyPayment.qrUrl,
          businessMutated: true,
        });
      }
    }

    const claimedSession = await tx.parkingSession.updateMany({
      where: { id: activeSession.id, status: "ACTIVE" },
      data: {
        status: "COMPLETED",
        checkedOutAt: now,
        lastGateId: input.gateId,
      },
    });
    if (claimedSession.count !== 1) {
      return recordEvent({
        lotId: activeSession.lotId,
        direction: "EXIT",
        decision: "DENY",
        barrierAction: "STAY_CLOSED",
        reason: "session_state_conflict",
        sessionId: activeSession.id,
      });
    }

    if (activeSession.reservationId) {
      await tx.reservation.updateMany({
        where: {
          id: activeSession.reservationId,
          status: "CHECKED_IN",
        },
        data: { status: "COMPLETED", completedAt: now },
      });
    }

    const exitReason =
      activeSession.overstayPaidAt !== null
        ? "overstay_paid_exit"
        : "active_session_exit";

    await tx.auditLog.create({
      data: {
        actorId: vehicle.ownerId,
        action: "GATE_AUTO_CHECK_OUT",
        entityType: "ParkingSession",
        entityId: activeSession.id,
        metadata: {
          gateId: input.gateId,
          plateNormalized,
          lotId: activeSession.lotId,
          reason: exitReason,
        },
      },
    });

    return recordEvent({
      lotId: activeSession.lotId,
      direction: "EXIT",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: exitReason,
      reservationId: activeSession.reservationId,
      sessionId: activeSession.id,
      businessMutated: true,
    });
  }

  // POST-PENALTY EXIT GRACE CHECK:
  // If the customer JUST paid an overstay penalty (which completed the session & opened the gate)
  // within the last 5 minutes, but the barrier closed before the car could roll through,
  // allow EXIT + OPEN instead of misclassifying as an invalid ENTRY and trapping them inside!
  const recentPaidGraceThreshold = new Date(
    now.getTime() - POST_PENALTY_REEXIT_GRACE_MS,
  );
  const recentOverstayPaidSession = await tx.parkingSession.findFirst({
    where: {
      vehicleId: vehicle.id,
      status: "COMPLETED",
      overstayPaidAt: { gte: recentPaidGraceThreshold },
      ...(input.lotId ? { lotId: input.lotId } : {}),
    },
    orderBy: { overstayPaidAt: "desc" },
  });

  if (recentOverstayPaidSession) {
    return recordEvent({
      lotId: recentOverstayPaidSession.lotId,
      direction: "EXIT",
      decision: "ALLOW",
      barrierAction: "OPEN",
      reason: "overstay_paid_exit_grace",
      reservationId: recentOverstayPaidSession.reservationId,
      sessionId: recentOverstayPaidSession.id,
      businessMutated: false,
    });
  }

  // ENTRY FLOW: locate a valid CONFIRMED + PAID reservation (allowing earlyCheckInMinutes before startsAt).
  const bookings = await tx.reservation.findMany({
    where: {
      vehicleId: vehicle.id,
      status: { in: ["PENDING", "CONFIRMED"] },
    },
    include: {
      lot: true,
      payments: {
        where: { type: "BOOKING" },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
    orderBy: { startsAt: "asc" },
  });

  const isInEntryWindow = (item: (typeof bookings)[number]) => {
    const earlyMs = (item.lot?.earlyCheckInMinutes ?? 10) * 60_000;
    return (
      item.startsAt.getTime() - earlyMs <= now.getTime() &&
      item.expiresAt.getTime() > now.getTime()
    );
  };

  const effective = bookings.find(
    (item) =>
      item.status === "CONFIRMED" &&
      isInEntryWindow(item) &&
      (!input.lotId || item.lotId === input.lotId),
  );

  if (!effective) {
    let reason = "no_valid_reservation";
    let matchedReservationId: string | null = null;
    let matchedPaymentId: string | null = null;
    let matchedLotId: string | null = null;

    const pendingInWindow = bookings.find(
      (item) =>
        item.status === "PENDING" &&
        isInEntryWindow(item) &&
        (!input.lotId || item.lotId === input.lotId),
    );

    if (pendingInWindow) {
      reason = "payment_required";
      matchedReservationId = pendingInWindow.id;
      matchedLotId = pendingInWindow.lotId;
      matchedPaymentId = pendingInWindow.payments?.[0]?.id ?? null;
    } else if (
      input.lotId &&
      bookings.some(
        (item) =>
          item.status === "CONFIRMED" &&
          isInEntryWindow(item) &&
          item.lotId !== input.lotId,
      )
    ) {
      reason = "wrong_lot";
    } else if (
      bookings.some(
        (item) =>
          item.status === "CONFIRMED" &&
          item.startsAt.getTime() -
            (item.lot?.earlyCheckInMinutes ?? 10) * 60_000 >
            now.getTime(),
      )
    ) {
      reason = "reservation_not_started";
    } else if (bookings.some((item) => item.status === "PENDING")) {
      reason = "payment_required";
      const firstPending = bookings.find((item) => item.status === "PENDING");
      matchedReservationId = firstPending?.id ?? null;
      matchedLotId = firstPending?.lotId ?? null;
      matchedPaymentId = firstPending?.payments?.[0]?.id ?? null;
    } else {
      const recentlyExpired = await tx.reservation.findFirst({
        where: { vehicleId: vehicle.id, status: "EXPIRED" },
        orderBy: { expiresAt: "desc" },
      });
      if (recentlyExpired) reason = "reservation_expired";
    }

    return recordEvent({
      lotId: matchedLotId,
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason,
      reservationId: matchedReservationId,
      paymentId: matchedPaymentId,
    });
  }

  if (effective.paymentStatus !== "PAID") {
    return recordEvent({
      lotId: effective.lotId,
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "payment_required",
      reservationId: effective.id,
      paymentId: effective.payments?.[0]?.id ?? null,
    });
  }

  const lot = await lockParkingLot(tx, effective.lotId);
  if (!lot.isActive) {
    return recordEvent({
      lotId: effective.lotId,
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "lot_inactive",
      reservationId: effective.id,
    });
  }

  const physicalCount = await tx.parkingSession.count({
    where: { lotId: effective.lotId, status: "ACTIVE" },
  });
  if (physicalCount >= lot.capacity) {
    return recordEvent({
      lotId: effective.lotId,
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "lot_physically_full",
      reservationId: effective.id,
    });
  }

  const claimed = await tx.reservation.updateMany({
    where: {
      id: effective.id,
      status: "CONFIRMED",
      paymentStatus: "PAID",
      expiresAt: { gt: now },
    },
    data: { status: "CHECKED_IN", checkedInAt: now },
  });
  if (claimed.count !== 1) {
    return recordEvent({
      lotId: effective.lotId,
      direction: "ENTRY",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "reservation_state_conflict",
      reservationId: effective.id,
    });
  }

  const session = await tx.parkingSession.create({
    data: {
      userId: vehicle.ownerId,
      vehicleId: vehicle.id,
      lotId: effective.lotId,
      reservationId: effective.id,
      checkedInAt: now,
      lastGateId: input.gateId,
      notes: `Cổng ${input.gateId}`,
    },
  });

  await tx.auditLog.create({
    data: {
      actorId: vehicle.ownerId,
      action: "GATE_AUTO_CHECK_IN",
      entityType: "ParkingSession",
      entityId: session.id,
      metadata: {
        gateId: input.gateId,
        plateNormalized,
        lotId: effective.lotId,
        reservationId: effective.id,
      },
    },
  });

  return recordEvent({
    lotId: effective.lotId,
    direction: "ENTRY",
    decision: "ALLOW",
    barrierAction: "OPEN",
    reason: "valid_reservation_entry",
    reservationId: effective.id,
    sessionId: session.id,
    paymentId: effective.payments?.[0]?.id ?? null,
    businessMutated: true,
  });
}
