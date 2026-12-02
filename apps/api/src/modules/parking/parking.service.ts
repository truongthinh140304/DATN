import type { Prisma } from "@prisma/client";
import { AppError } from "../../utils/http.js";

export type LockedParkingLot = {
  id: string;
  capacity: number;
  isActive: boolean;
  hourlyRate: number;
  overstayRatePerHour: number;
  gracePeriodMinutes: number;
  earlyCheckInMinutes: number;
  paymentHoldMinutes: number;
};

export async function expireStaleReservations(
  tx: Prisma.TransactionClient,
  now: Date,
  where: Prisma.ReservationWhereInput = {},
) {
  const stalePending = await tx.reservation.findMany({
    where: {
      ...where,
      status: "PENDING",
      OR: [
        { paymentExpiresAt: { lte: now } },
        { paymentExpiresAt: null, expiresAt: { lte: now } },
      ],
    },
    select: { id: true },
  });

  if (stalePending.length > 0) {
    const staleIds = stalePending.map((item) => item.id);
    await tx.reservation.updateMany({
      where: { id: { in: staleIds }, status: "PENDING" },
      data: { status: "EXPIRED" },
    });
    // Only expire untouched PENDING payments; preserve UNDERPAID records for Admin alert/reconciliation.
    await tx.payment.updateMany({
      where: {
        reservationId: { in: staleIds },
        type: "BOOKING",
        status: "PENDING",
      },
      data: { status: "EXPIRED" },
    });
  }

  await tx.reservation.updateMany({
    where: {
      ...where,
      status: "CONFIRMED",
      expiresAt: { lte: now },
    },
    data: { status: "EXPIRED" },
  });
}

export async function lockParkingLot(
  tx: Prisma.TransactionClient,
  lotId: string,
): Promise<LockedParkingLot> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      capacity: number;
      is_active: boolean;
      hourly_rate: number;
      overstay_rate_per_hour: number;
      grace_period_minutes: number;
      early_check_in_minutes: number;
      payment_hold_minutes: number;
    }>
  >`SELECT id, capacity, is_active, hourly_rate, overstay_rate_per_hour, grace_period_minutes, early_check_in_minutes, payment_hold_minutes FROM parking_lots WHERE id = ${lotId}::uuid FOR UPDATE`;
  const lot = rows[0];
  if (!lot) {
    throw new AppError(404, "Parking lot not found");
  }
  return {
    id: lot.id,
    capacity: lot.capacity,
    isActive: lot.is_active,
    hourlyRate: lot.hourly_rate,
    overstayRatePerHour: lot.overstay_rate_per_hour,
    gracePeriodMinutes: lot.grace_period_minutes,
    earlyCheckInMinutes: lot.early_check_in_minutes,
    paymentHoldMinutes: lot.payment_hold_minutes,
  };
}

export type WindowInterval = { startMs: number; endMs: number };

export function computePeakOverlap(
  intervals: WindowInterval[],
  windowStartMs: number,
  windowEndMs: number,
): number {
  const events: Array<{ time: number; delta: number }> = [];
  for (const interval of intervals) {
    const start = Math.max(interval.startMs, windowStartMs);
    const end = Math.min(interval.endMs, windowEndMs);
    if (start < end) {
      events.push({ time: start, delta: 1 });
      events.push({ time: end, delta: -1 });
    }
  }
  events.sort((a, b) => a.time - b.time || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const event of events) {
    current += event.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

export async function getPeakLotUsageForWindow(
  tx: Prisma.TransactionClient,
  lotId: string,
  capacity: number,
  windowStart: Date,
  windowEnd: Date,
  now: Date,
  excludeReservationId?: string,
  gracePeriodMinutes = 10,
) {
  const graceMs = Math.max(0, gracePeriodMinutes) * 60_000;
  const searchStart = new Date(windowStart.getTime() - graceMs);

  const [reservations, activeSessions] = await Promise.all([
    tx.reservation.findMany({
      where: {
        lotId,
        ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
        startsAt: { lt: windowEnd },
        expiresAt: { gt: searchStart },
        OR: [
          { status: "CONFIRMED" },
          { status: "CHECKED_IN" },
          {
            status: "PENDING",
            OR: [{ paymentExpiresAt: { gt: now } }, { paymentExpiresAt: null }],
          },
        ],
      },
      select: { id: true, status: true, startsAt: true, expiresAt: true },
    }),
    tx.parkingSession.findMany({
      where: {
        lotId,
        status: "ACTIVE",
      },
      include: {
        reservation: { select: { id: true, expiresAt: true } },
      },
    }),
  ]);

  const activeSessionReservationIds = new Set(
    activeSessions
      .map((s) => s.reservationId)
      .filter((id): id is string => Boolean(id)),
  );

  const intervals: WindowInterval[] = [];
  let overlappingReservationCount = 0;

  for (const item of reservations) {
    // Avoid double-counting a CHECKED_IN reservation that already has an ACTIVE session.
    if (item.status === "CHECKED_IN" && activeSessionReservationIds.has(item.id)) {
      continue;
    }
    const startMs = item.startsAt.getTime();
    const endMs = item.expiresAt.getTime() + graceMs;
    if (startMs < windowEnd.getTime() && endMs > windowStart.getTime()) {
      intervals.push({ startMs, endMs });
      if (item.status !== "CHECKED_IN") {
        overlappingReservationCount += 1;
      }
    }
  }

  const nowMs = now.getTime();
  for (const session of activeSessions) {
    const startMs = session.checkedInAt.getTime();
    const plannedEndMs = session.reservation?.expiresAt.getTime() ?? nowMs;
    // If still on time, reserve up to plannedEnd + grace; only add dynamic +15m buffer if already overstaying.
    const effectiveEndMs =
      nowMs <= plannedEndMs
        ? plannedEndMs + graceMs
        : nowMs + 15 * 60_000;
    if (startMs < windowEnd.getTime() && effectiveEndMs > windowStart.getTime()) {
      intervals.push({ startMs, endMs: effectiveEndMs });
    }
  }

  const peakUsedSlots = computePeakOverlap(
    intervals,
    windowStart.getTime(),
    windowEnd.getTime(),
  );
  return {
    peakUsedSlots,
    availableSlots: Math.max(0, capacity - peakUsedSlots),
    overlappingReservations: overlappingReservationCount,
    activeSessions: activeSessions.length,
  };
}

export async function getLotUsage(
  tx: Prisma.TransactionClient,
  lotId: string,
  capacity: number,
  now: Date,
  gracePeriodMinutes = 10,
) {
  const currentWindowEnd = new Date(now.getTime() + 60 * 60 * 1000);
  const [currentWindow, totalUpcomingReservations] = await Promise.all([
    getPeakLotUsageForWindow(
      tx,
      lotId,
      capacity,
      now,
      currentWindowEnd,
      now,
      undefined,
      gracePeriodMinutes,
    ),
    tx.reservation.count({
      where: {
        lotId,
        expiresAt: { gt: now },
        OR: [
          { status: "CONFIRMED" },
          {
            status: "PENDING",
            OR: [{ paymentExpiresAt: { gt: now } }, { paymentExpiresAt: null }],
          },
        ],
      },
    }),
  ]);

  return {
    activeReservations: currentWindow.overlappingReservations,
    totalUpcomingReservations,
    activeSessions: currentWindow.activeSessions,
    usedSlots: currentWindow.peakUsedSlots,
    availableSlots: currentWindow.availableSlots,
  };
}
