import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, uuidParam } from "../../utils/schemas.js";
import { computeOverstayBreakdown } from "../gate/gate.service.js";
import {
  expireStaleReservations,
  getLotUsage,
  lockParkingLot,
} from "../parking/parking.service.js";
import {
  buildSepayQrUrl,
  generatePaymentCode,
  getSepayBankInfo,
} from "../payments/sepay.service.js";

export const sessionsRouter = Router();

const checkInBody = z.object({
  vehicleId: z.string().uuid(),
  lotId: z.string().uuid(),
  reservationId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

sessionsRouter.use(requireAuth);

sessionsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = listQuery
      .extend({ status: z.enum(["ACTIVE", "COMPLETED"]).optional() })
      .parse(req.query);
    const page = pagination(query);
    const where = {
      ...(req.user!.role === "ADMIN" ? {} : { userId: req.user!.id }),
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.parkingSession.findMany({
        where,
        skip: page.skip,
        take: page.take,
        include: {
          vehicle: true,
          lot: true,
          reservation: true,
          payments: {
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { checkedInAt: "desc" },
      }),
      prisma.parkingSession.count({ where }),
    ]);

    const now = new Date();
    const enriched = items.map((session) => {
      let currentOverstayMinutes = session.overstayMinutes;
      let isOverstay = false;
      let estimatedRemainingPenalty = 0;

      if (session.status === "ACTIVE" && session.reservation?.expiresAt) {
        const alreadyPaid = session.payments
          .filter((p) => p.type === "OVERSTAY_PENALTY" && p.status === "PAID")
          .reduce((sum, p) => sum + (p.paidAmount ?? p.amount), 0);
        const breakdown = computeOverstayBreakdown({
          now,
          plannedExpiresAt: session.reservation.expiresAt,
          gracePeriodMinutes: session.lot.gracePeriodMinutes ?? 10,
          overstayRatePerHour: session.lot.overstayRatePerHour ?? 30000,
          alreadyPaidPenalty: alreadyPaid,
          overstayPaidAt: session.overstayPaidAt,
        });
        isOverstay = breakdown.isOverstay;
        currentOverstayMinutes = breakdown.overstayMinutes;
        estimatedRemainingPenalty = breakdown.remainingPenalty;
      }
      return {
        ...session,
        isOverstay,
        currentOverstayMinutes,
        estimatedRemainingPenalty,
      };
    });

    return res.json({
      items: enriched,
      page: page.page,
      pageSize: page.pageSize,
      total,
    });
  }),
);

// Proactive overstay penalty QR creation while customer is still parked inside the lot.
sessionsRouter.post(
  "/:id/prepare-overstay-payment",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      const session = await tx.parkingSession.findUniqueOrThrow({
        where: { id },
        include: {
          vehicle: true,
          lot: true,
          reservation: true,
          payments: {
            where: { type: "OVERSTAY_PENALTY" },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      if (req.user!.role !== "ADMIN" && session.userId !== req.user!.id) {
        throw new AppError(403, "Insufficient permission");
      }
      if (session.status !== "ACTIVE") {
        throw new AppError(409, "Session is already completed");
      }
      if (!session.reservation?.expiresAt) {
        throw new AppError(409, "Session has no timed reservation");
      }

      const alreadyPaid = session.payments
        .filter((item) => item.status === "PAID")
        .reduce((sum, item) => sum + (item.paidAmount ?? item.amount), 0);

      const breakdown = computeOverstayBreakdown({
        now,
        plannedExpiresAt: session.reservation.expiresAt,
        gracePeriodMinutes: session.lot.gracePeriodMinutes ?? 10,
        overstayRatePerHour: session.lot.overstayRatePerHour ?? 30000,
        alreadyPaidPenalty: alreadyPaid,
        overstayPaidAt: session.overstayPaidAt,
      });

      if (!breakdown.isOverstay || breakdown.remainingPenalty <= 0) {
        throw new AppError(
          409,
          "Session is not overstaying or penalty is already paid",
        );
      }

      const penaltyAmount = breakdown.remainingPenalty;
      let penaltyPayment = session.payments.find((item) =>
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
                (penaltyPayment.paidAmount ?? 0) > 0 ? "UNDERPAID" : "PENDING",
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
            userId: session.userId,
            reservationId: session.reservationId,
            sessionId: session.id,
            amount: penaltyAmount,
            qrUrl,
            metadata: {
              proactive: true,
              overstayMinutes: breakdown.overstayMinutes,
              billableHours: breakdown.billableHours,
              overstayRatePerHour: session.lot.overstayRatePerHour,
              alreadyPaidPenalty: alreadyPaid,
            },
          },
        });
      }

      const updatedSession = await tx.parkingSession.update({
        where: { id: session.id },
        data: {
          overstayMinutes: breakdown.overstayMinutes,
          overstayFee: breakdown.totalAccruedFee,
        },
        include: {
          vehicle: true,
          lot: true,
          reservation: true,
          payments: { orderBy: { createdAt: "desc" } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "PROACTIVE_OVERSTAY_PAYMENT_PREPARED",
          entityType: "Payment",
          entityId: penaltyPayment.id,
          metadata: {
            sessionId: session.id,
            overstayMinutes: breakdown.overstayMinutes,
            penaltyAmount,
            paymentCode: penaltyPayment.paymentCode,
          },
        },
      });

      return { payment: penaltyPayment, session: updatedSession };
    });

    return res.status(200).json({ ...result, bank: getSepayBankInfo() });
  }),
);

// Admin-only emergency session endpoints (manual UI removed; gate IoT automates normal flow).
sessionsRouter.post(
  "/check-in",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const body = checkInBody.parse(req.body);
    const session = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const vehicle = await tx.vehicle.findUniqueOrThrow({
        where: { id: body.vehicleId },
      });
      if (!vehicle.isActive) throw new AppError(409, "Vehicle is inactive");

      const lot = await lockParkingLot(tx, body.lotId);
      if (!lot.isActive) {
        throw new AppError(409, "Parking location is inactive");
      }

      await expireStaleReservations(tx, now, {
        OR: [{ lotId: body.lotId }, { vehicleId: body.vehicleId }],
      });

      const activeSession = await tx.parkingSession.findFirst({
        where: { vehicleId: body.vehicleId, status: "ACTIVE" },
      });
      if (activeSession) {
        throw new AppError(409, "Vehicle already has an active parking session");
      }

      if (body.reservationId) {
        const reservation = await tx.reservation.findUniqueOrThrow({
          where: { id: body.reservationId },
        });
        if (
          reservation.vehicleId !== body.vehicleId ||
          reservation.lotId !== body.lotId
        ) {
          throw new AppError(
            400,
            "Reservation does not match vehicle and parking lot",
          );
        }
        const earlyMs = lot.earlyCheckInMinutes * 60_000;
        if (
          reservation.status !== "CONFIRMED" ||
          reservation.startsAt.getTime() - earlyMs > now.getTime() ||
          reservation.expiresAt <= now
        ) {
          throw new AppError(409, "Reservation is not valid for check-in");
        }
        if (reservation.paymentStatus !== "PAID") {
          throw new AppError(409, "Reservation payment is pending");
        }
        const claimed = await tx.reservation.updateMany({
          where: { id: reservation.id, status: "CONFIRMED" },
          data: { status: "CHECKED_IN", checkedInAt: now },
        });
        if (claimed.count !== 1) {
          throw new AppError(409, "Reservation has already changed");
        }
      } else {
        const usage = await getLotUsage(
          tx,
          body.lotId,
          lot.capacity,
          now,
          lot.gracePeriodMinutes,
        );
        if (usage.usedSlots >= lot.capacity) {
          throw new AppError(409, "Parking lot is full");
        }
      }

      const created = await tx.parkingSession.create({
        data: {
          userId: vehicle.ownerId,
          vehicleId: body.vehicleId,
          lotId: body.lotId,
          reservationId: body.reservationId,
          notes: body.notes,
        },
        include: { vehicle: true, lot: true, reservation: true, payments: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "SESSION_CHECK_IN",
          entityType: "ParkingSession",
          entityId: created.id,
        },
      });
      return created;
    });
    return res.status(201).json({ session });
  }),
);

sessionsRouter.post(
  "/:id/check-out",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const session = await prisma.$transaction(async (tx) => {
      const current = await tx.parkingSession.findUniqueOrThrow({
        where: { id },
      });
      if (current.status !== "ACTIVE") {
        throw new AppError(409, "Session is already completed");
      }
      const now = new Date();
      const claimed = await tx.parkingSession.updateMany({
        where: { id, status: "ACTIVE" },
        data: { status: "COMPLETED", checkedOutAt: now },
      });
      if (claimed.count !== 1) {
        throw new AppError(409, "Session has already changed");
      }
      if (current.reservationId) {
        await tx.reservation.updateMany({
          where: { id: current.reservationId, status: "CHECKED_IN" },
          data: { status: "COMPLETED", completedAt: now },
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "SESSION_CHECK_OUT",
          entityType: "ParkingSession",
          entityId: id,
        },
      });
      return tx.parkingSession.findUniqueOrThrow({
        where: { id },
        include: { vehicle: true, lot: true, reservation: true, payments: true },
      });
    });
    return res.json({ session });
  }),
);
