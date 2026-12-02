import crypto from "node:crypto";
import type { PaymentType, Prisma } from "@prisma/client";
import { env } from "../../config/env.js";
import {
  expireStaleReservations,
  getPeakLotUsageForWindow,
  lockParkingLot,
} from "../parking/parking.service.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const AT_GATE_OVERSTAY_WINDOW_MS = 3 * 60_000;

export function generatePaymentCode(type: PaymentType): string {
  const prefix = type === "BOOKING" ? "SPB" : "SPP";
  const bytes = crypto.randomBytes(7);
  let suffix = "";
  for (let i = 0; i < 7; i += 1) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${prefix}${suffix}`;
}

export function generateReceiptNumber(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const rand = crypto.randomInt(100000, 999999);
  return `BL-${yyyy}${mm}${dd}-${rand}`;
}

export function buildSepayQrUrl(params: {
  amount: number;
  paymentCode: string;
}): string {
  const url = new URL(env.SEPAY_QR_BASE_URL);
  url.searchParams.set("acc", env.SEPAY_ACCOUNT_NUMBER);
  url.searchParams.set("bank", env.SEPAY_BANK_CODE);
  url.searchParams.set("amount", String(params.amount));
  url.searchParams.set("des", params.paymentCode);
  return url.toString();
}

export function getSepayBankInfo() {
  return {
    bankCode: env.SEPAY_BANK_CODE,
    accountNumber: env.SEPAY_ACCOUNT_NUMBER,
    accountName: env.SEPAY_ACCOUNT_NAME,
    devSimulationEnabled: env.ENABLE_DEV_PAYMENT_SIMULATION,
  };
}

export function verifySepayWebhookAuth(authHeader?: string): boolean {
  if (!authHeader) return false;
  const trimmed = authHeader.trim();
  const match = /^Apikey\s+(.+)$/i.exec(trimmed);
  if (!match) return false;
  const provided = Buffer.from(match[1].trim(), "utf8");
  const expected = Buffer.from(env.SEPAY_WEBHOOK_API_KEY, "utf8");
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export type SepayWebhookPayload = {
  id: string | number;
  gateway?: string;
  transactionDate?: string;
  accountNumber?: string;
  subAccount?: string | null;
  code?: string | null;
  content?: string | null;
  transferType?: string;
  transferAmount: number;
  referenceCode?: string | null;
  description?: string | null;
};

export function extractPaymentCode(payload: SepayWebhookPayload): string | null {
  const candidates = [payload.code, payload.content, payload.description];
  for (const raw of candidates) {
    if (!raw) continue;
    const match = /\b(SP[BP][A-Z0-9]{6,12})\b/i.exec(raw.toUpperCase());
    if (match) return match[1].toUpperCase();
  }
  return null;
}

export type WebhookProcessOutcome = {
  matched: boolean;
  duplicate: boolean;
  outcome:
    | "ignored_outgoing"
    | "unmatched"
    | "duplicate"
    | "underpaid"
    | "booking_paid"
    | "booking_recovered_late_paid"
    | "refund_required"
    | "penalty_paid_auto_open"
    | "penalty_paid_ready_to_exit";
  paymentId?: string;
  receiptNumber?: string | null;
  shortfall?: number;
  totalReceived?: number;
  gateMutated?: boolean;
  parkingMutated?: boolean;
};

function readPreviousTxIds(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object") return [];
  const raw = (metadata as Record<string, unknown>).sepayTransactionIds;
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item));
}

function readMetaRecord(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  return { ...(metadata as Record<string, unknown>) };
}

export async function processSepayWebhook(
  tx: Prisma.TransactionClient,
  payload: SepayWebhookPayload,
  now: Date = new Date(),
): Promise<WebhookProcessOutcome> {
  if (payload.transferType && payload.transferType.toLowerCase() !== "in") {
    return { matched: false, duplicate: false, outcome: "ignored_outgoing" };
  }

  const sepayTxId = String(payload.id).trim();
  const existingByTx = await tx.payment.findUnique({
    where: { sepayTransactionId: sepayTxId },
    select: { id: true, receiptNumber: true },
  });
  if (existingByTx) {
    return {
      matched: true,
      duplicate: true,
      outcome: "duplicate",
      paymentId: existingByTx.id,
      receiptNumber: existingByTx.receiptNumber,
    };
  }

  const paymentCode = extractPaymentCode(payload);
  if (!paymentCode) {
    await tx.auditLog.create({
      data: {
        action: "SEPAY_WEBHOOK_UNMATCHED",
        entityType: "Payment",
        metadata: {
          sepayTransactionId: sepayTxId,
          transferAmount: payload.transferAmount,
          content: payload.content ?? null,
        },
      },
    });
    return { matched: false, duplicate: false, outcome: "unmatched" };
  }

  const payment = await tx.payment.findUnique({
    where: { paymentCode },
    include: {
      reservation: {
        include: { vehicle: true, lot: true },
      },
      session: {
        include: { vehicle: true, lot: true, reservation: true },
      },
    },
  });

  if (!payment) {
    await tx.auditLog.create({
      data: {
        action: "SEPAY_WEBHOOK_CODE_NOT_FOUND",
        entityType: "Payment",
        metadata: {
          sepayTransactionId: sepayTxId,
          paymentCode,
          transferAmount: payload.transferAmount,
        },
      },
    });
    return { matched: false, duplicate: false, outcome: "unmatched" };
  }

  const prevMeta = readMetaRecord(payment.metadata);
  const previousTxIds = readPreviousTxIds(payment.metadata);
  if (
    previousTxIds.includes(sepayTxId) ||
    payment.sepayTransactionId === sepayTxId
  ) {
    return {
      matched: true,
      duplicate: true,
      outcome: "duplicate",
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
    };
  }

  if (payment.status === "PAID" || payment.status === "REFUNDED") {
    return {
      matched: true,
      duplicate: true,
      outcome: "duplicate",
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
    };
  }

  const incomingAmount = Math.round(Number(payload.transferAmount) || 0);
  const previousPaid = payment.paidAmount ?? 0;
  const totalReceived = previousPaid + incomingAmount;
  const allTxIds = [...previousTxIds, sepayTxId];

  // Cumulative underpaid handling: keep track of partial payments and regenerate QR for remaining shortfall.
  if (totalReceived < payment.amount) {
    const shortfall = payment.amount - totalReceived;
    const shortfallQrUrl = buildSepayQrUrl({
      amount: shortfall,
      paymentCode: payment.paymentCode,
    });
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "UNDERPAID",
        paidAmount: totalReceived,
        qrUrl: shortfallQrUrl,
        sepayTransactionId: sepayTxId,
        bankGateway: payload.gateway ?? payment.bankGateway ?? null,
        bankAccountNumber:
          payload.accountNumber ?? payment.bankAccountNumber ?? null,
        referenceCode: payload.referenceCode ?? payment.referenceCode ?? null,
        transferContent: payload.content ?? payment.transferContent ?? null,
        metadata: {
          ...prevMeta,
          sepayTransactionIds: allTxIds,
          expectedAmount: payment.amount,
          receivedAmount: totalReceived,
          shortfall,
          lastTransactionDate: payload.transactionDate ?? null,
        },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: payment.userId,
        action: "PAYMENT_UNDERPAID",
        entityType: "Payment",
        entityId: payment.id,
        metadata: {
          paymentCode,
          expected: payment.amount,
          incomingAmount,
          totalReceived,
          shortfall,
          sepayTransactionId: sepayTxId,
        },
      },
    });
    return {
      matched: true,
      duplicate: false,
      outcome: "underpaid",
      paymentId: payment.id,
      shortfall,
      totalReceived,
      parkingMutated: true,
    };
  }

  const receiptNumber = generateReceiptNumber(now);

  if (payment.type === "BOOKING" && payment.reservation) {
    const reservation = payment.reservation;
    const lot = await lockParkingLot(tx, reservation.lotId);
    await expireStaleReservations(tx, now, { lotId: reservation.lotId });

    const freshReservation = await tx.reservation.findUniqueOrThrow({
      where: { id: reservation.id },
    });

    const isLateOrCancelled =
      freshReservation.status === "EXPIRED" ||
      freshReservation.status === "CANCELLED" ||
      freshReservation.expiresAt <= now;

    let canConfirm =
      freshReservation.status === "PENDING" && freshReservation.expiresAt > now;
    let recoveredLate = false;

    if (
      freshReservation.status === "EXPIRED" &&
      freshReservation.expiresAt > now &&
      lot.isActive
    ) {
      const peak = await getPeakLotUsageForWindow(
        tx,
        lot.id,
        lot.capacity,
        freshReservation.startsAt,
        freshReservation.expiresAt,
        now,
        freshReservation.id,
        lot.gracePeriodMinutes,
      );
      if (peak.peakUsedSlots < lot.capacity) {
        canConfirm = true;
        recoveredLate = true;
      }
    }

    if (!canConfirm && isLateOrCancelled) {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "PAID_LATE_REFUND_REQUIRED",
          paidAmount: totalReceived,
          paidAt: now,
          sepayTransactionId: sepayTxId,
          bankGateway: payload.gateway ?? null,
          bankAccountNumber: payload.accountNumber ?? null,
          referenceCode: payload.referenceCode ?? null,
          transferContent: payload.content ?? null,
          metadata: {
            ...prevMeta,
            sepayTransactionIds: allTxIds,
            reason: "reservation_expired_or_lot_full",
            reservationStatus: freshReservation.status,
            transactionDate: payload.transactionDate ?? null,
          },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: payment.userId,
          action: "PAYMENT_LATE_REFUND_REQUIRED",
          entityType: "Payment",
          entityId: payment.id,
          metadata: {
            paymentCode,
            reservationId: freshReservation.id,
            paidAmount: totalReceived,
            sepayTransactionId: sepayTxId,
          },
        },
      });
      return {
        matched: true,
        duplicate: false,
        outcome: "refund_required",
        paymentId: payment.id,
        totalReceived,
        parkingMutated: true,
      };
    }

    // For immediate bookings ("Vào ngay bây giờ"), shift startsAt forward to paidAt
    // (if the shifted window still has capacity) so customer doesn't lose minutes while transferring!
    let finalStartsAt = freshReservation.startsAt;
    let finalExpiresAt = freshReservation.expiresAt;
    if (
      freshReservation.isImmediate &&
      now.getTime() > freshReservation.startsAt.getTime()
    ) {
      const candidateStart = now;
      const candidateEnd = new Date(
        candidateStart.getTime() + freshReservation.durationHours * 3_600_000,
      );
      const shiftedPeak = await getPeakLotUsageForWindow(
        tx,
        lot.id,
        lot.capacity,
        candidateStart,
        candidateEnd,
        now,
        freshReservation.id,
        lot.gracePeriodMinutes,
      );
      if (shiftedPeak.peakUsedSlots < lot.capacity) {
        finalStartsAt = candidateStart;
        finalExpiresAt = candidateEnd;
      }
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "PAID",
        receiptNumber,
        paidAmount: totalReceived,
        paidAt: now,
        sepayTransactionId: sepayTxId,
        bankGateway: payload.gateway ?? null,
        bankAccountNumber: payload.accountNumber ?? null,
        referenceCode: payload.referenceCode ?? null,
        transferContent: payload.content ?? null,
        metadata: {
          ...prevMeta,
          sepayTransactionIds: allTxIds,
          recoveredLate,
          shiftedImmediateWindow:
            finalStartsAt.getTime() !== freshReservation.startsAt.getTime(),
          transactionDate: payload.transactionDate ?? null,
        },
      },
    });

    await tx.reservation.update({
      where: { id: freshReservation.id },
      data: {
        status: "CONFIRMED",
        paymentStatus: "PAID",
        startsAt: finalStartsAt,
        expiresAt: finalExpiresAt,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: payment.userId,
        action: recoveredLate
          ? "BOOKING_PAYMENT_RECOVERED_LATE"
          : "BOOKING_PAYMENT_CONFIRMED",
        entityType: "Payment",
        entityId: payment.id,
        metadata: {
          paymentCode,
          receiptNumber,
          reservationId: freshReservation.id,
          paidAmount: totalReceived,
          sepayTransactionId: sepayTxId,
        },
      },
    });

    return {
      matched: true,
      duplicate: false,
      outcome: recoveredLate ? "booking_recovered_late_paid" : "booking_paid",
      paymentId: payment.id,
      receiptNumber,
      totalReceived,
      parkingMutated: true,
    };
  }

  // OVERSTAY_PENALTY payment:
  // Distinguish between:
  // (A) Car waiting right at the exit barrier (blocked within last 3 minutes) -> complete & auto-open barrier
  // (B) Customer proactively paying on Web while still parked inside -> keep session ACTIVE with fresh exit grace window
  await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: "PAID",
      receiptNumber,
      paidAmount: totalReceived,
      paidAt: now,
      sepayTransactionId: sepayTxId,
      bankGateway: payload.gateway ?? null,
      bankAccountNumber: payload.accountNumber ?? null,
      referenceCode: payload.referenceCode ?? null,
      transferContent: payload.content ?? null,
      metadata: {
        ...prevMeta,
        sepayTransactionIds: allTxIds,
        transactionDate: payload.transactionDate ?? null,
      },
    },
  });

  let gateMutated = false;
  let waitingAtGate = false;

  if (payment.session) {
    const freshSession = await tx.parkingSession.findUnique({
      where: { id: payment.session.id },
      include: { vehicle: true },
    });

    if (freshSession && freshSession.status === "ACTIVE") {
      const recentBlockThreshold = new Date(
        now.getTime() - AT_GATE_OVERSTAY_WINDOW_MS,
      );
      const recentOverstayBlock = tx.gateEvent.findFirst
        ? await tx.gateEvent.findFirst({
            where: {
              sessionId: freshSession.id,
              reason: "overstay_payment_required",
              occurredAt: { gte: recentBlockThreshold },
            },
            orderBy: { occurredAt: "desc" },
          })
        : null;

      waitingAtGate = Boolean(recentOverstayBlock);
      const totalPenaltyFee = Math.max(
        freshSession.overstayFee,
        payment.amount,
      );

      if (waitingAtGate) {
        await tx.parkingSession.update({
          where: { id: freshSession.id },
          data: {
            status: "COMPLETED",
            checkedOutAt: now,
            overstayPaidAt: now,
            overstayFee: totalPenaltyFee,
          },
        });

        if (freshSession.reservationId) {
          await tx.reservation.updateMany({
            where: {
              id: freshSession.reservationId,
              status: "CHECKED_IN",
            },
            data: {
              status: "COMPLETED",
              completedAt: now,
            },
          });
        }

        const targetGateId =
          recentOverstayBlock?.gateId ||
          freshSession.lastGateId ||
          "main-gate-01";
        await tx.gateCommand.create({
          data: {
            gateId: targetGateId,
            lotId: freshSession.lotId,
            command: "OPEN",
            durationMs: 5000,
            status: "PENDING",
            requestedBy: payment.userId,
            expiresAt: new Date(now.getTime() + 45_000),
          },
        });

        await tx.gateEvent.create({
          data: {
            gateId: targetGateId,
            lotId: freshSession.lotId,
            direction: "EXIT",
            source: "CAMERA",
            decision: "ALLOW",
            barrierAction: "OPEN",
            reason: "overstay_paid_auto_open",
            plateRaw: freshSession.vehicle.plateNumber,
            plateNormalized: freshSession.vehicle.plateNormalized,
            reservationId: freshSession.reservationId,
            sessionId: freshSession.id,
            paymentId: payment.id,
            occurredAt: now,
          },
        });
        gateMutated = true;
      } else {
        // Proactive payment while parked: keep session ACTIVE and stamp overstayPaidAt for exit grace window.
        await tx.parkingSession.update({
          where: { id: freshSession.id },
          data: {
            overstayPaidAt: now,
            overstayFee: totalPenaltyFee,
          },
        });
      }
    }
  }

  await tx.auditLog.create({
    data: {
      actorId: payment.userId,
      action: waitingAtGate
        ? "OVERSTAY_PENALTY_PAID_AUTO_OPEN"
        : "OVERSTAY_PENALTY_PREPAID",
      entityType: "Payment",
      entityId: payment.id,
      metadata: {
        paymentCode,
        receiptNumber,
        sessionId: payment.sessionId,
        paidAmount: totalReceived,
        sepayTransactionId: sepayTxId,
        gateAutoOpened: gateMutated,
      },
    },
  });

  return {
    matched: true,
    duplicate: false,
    outcome: waitingAtGate
      ? "penalty_paid_auto_open"
      : "penalty_paid_ready_to_exit",
    paymentId: payment.id,
    receiptNumber,
    totalReceived,
    gateMutated,
    parkingMutated: true,
  };
}
