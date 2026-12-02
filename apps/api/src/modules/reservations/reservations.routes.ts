import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, uuidParam } from "../../utils/schemas.js";
import {
  expireStaleReservations,
  getPeakLotUsageForWindow,
  lockParkingLot,
} from "../parking/parking.service.js";
import {
  buildSepayQrUrl,
  generatePaymentCode,
  getSepayBankInfo,
} from "../payments/sepay.service.js";

export const reservationsRouter = Router();

const reserveBody = z.object({
  vehicleId: z.string().uuid(),
  lotId: z.string().uuid(),
  startsAt: z.coerce.date().optional(),
  durationHours: z.coerce.number().int().min(1).max(24).optional(),
  expiresAt: z.coerce.date().optional(),
  isImmediate: z.boolean().optional(),
});

const reservationInclude = {
  vehicle: true,
  lot: true,
  payments: {
    orderBy: { createdAt: "desc" as const },
  },
  session: {
    include: {
      payments: {
        orderBy: { createdAt: "desc" as const },
      },
    },
  },
} as const;

reservationsRouter.use(requireAuth);

reservationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = listQuery
      .extend({ status: z.string().optional() })
      .parse(req.query);
    const page = pagination(query);
    const now = new Date();
    const scopeFilter =
      req.user!.role === "ADMIN" ? {} : { userId: req.user!.id };
    const where = {
      ...scopeFilter,
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [items, total] = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now, scopeFilter);
      return Promise.all([
        tx.reservation.findMany({
          where,
          skip: page.skip,
          take: page.take,
          include: reservationInclude,
          orderBy: { createdAt: "desc" },
        }),
        tx.reservation.count({ where }),
      ]);
    });
    return res.json({ items, page: page.page, pageSize: page.pageSize, total });
  }),
);

reservationsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = reserveBody.parse(req.body);
    const now = new Date();
    const isImmediate = body.isImmediate ?? !body.startsAt;
    const startsAt = body.startsAt ?? now;
    if (startsAt.getTime() < now.getTime() - 5 * 60 * 1000) {
      throw new AppError(400, "Start time cannot be in the past");
    }
    const maxFutureMs = 30 * 24 * 60 * 60 * 1000;
    if (startsAt.getTime() > now.getTime() + maxFutureMs) {
      throw new AppError(400, "Cannot book more than 30 days in advance");
    }

    let durationHours = body.durationHours ?? 2;
    let expiresAt: Date;
    if (body.expiresAt && body.durationHours === undefined) {
      expiresAt = body.expiresAt;
      if (expiresAt <= startsAt) {
        throw new AppError(400, "Reservation expiry must be after start time");
      }
      durationHours = Math.max(
        1,
        Math.ceil((expiresAt.getTime() - startsAt.getTime()) / (60 * 60 * 1000)),
      );
      if (durationHours > 24) {
        throw new AppError(400, "Maximum reservation duration is 24 hours");
      }
    } else {
      expiresAt = new Date(startsAt.getTime() + durationHours * 60 * 60 * 1000);
    }

    if (expiresAt <= now) {
      throw new AppError(400, "Cannot create an already expired reservation");
    }

    const result = await prisma.$transaction(async (tx) => {
      const vehicle = await tx.vehicle.findUniqueOrThrow({
        where: { id: body.vehicleId },
      });
      if (req.user!.role !== "ADMIN" && vehicle.ownerId !== req.user!.id) {
        throw new AppError(403, "Vehicle does not belong to current user");
      }
      if (!vehicle.isActive) {
        throw new AppError(409, "Vehicle is inactive");
      }
      if (vehicle.type !== "CAR") {
        throw new AppError(400, "Parking lot only accepts cars");
      }

      const lot = await lockParkingLot(tx, body.lotId);
      if (!lot.isActive) {
        throw new AppError(409, "Parking location is inactive");
      }

      await expireStaleReservations(tx, now, {
        OR: [{ lotId: body.lotId }, { vehicleId: body.vehicleId }],
      });

      const [pendingUnpaid, overlappingBooking, activeSession, peakUsage] =
        await Promise.all([
          tx.reservation.findFirst({
            where: {
              vehicleId: body.vehicleId,
              status: "PENDING",
            },
          }),
          tx.reservation.findFirst({
            where: {
              vehicleId: body.vehicleId,
              status: { in: ["CONFIRMED", "CHECKED_IN"] },
              startsAt: { lt: expiresAt },
              expiresAt: { gt: startsAt },
            },
          }),
          tx.parkingSession.findFirst({
            where: { vehicleId: body.vehicleId, status: "ACTIVE" },
          }),
          getPeakLotUsageForWindow(
            tx,
            body.lotId,
            lot.capacity,
            startsAt,
            expiresAt,
            now,
            undefined,
            lot.gracePeriodMinutes,
          ),
        ]);

      if (pendingUnpaid) {
        throw new AppError(
          409,
          "Vehicle has an unpaid pending reservation. Complete or cancel it first",
        );
      }
      if (overlappingBooking) {
        throw new AppError(
          409,
          "Vehicle already has an active reservation or parking session",
        );
      }
      if (activeSession && startsAt.getTime() <= now.getTime() + 60 * 60 * 1000) {
        throw new AppError(
          409,
          "Vehicle already has an active reservation or parking session",
        );
      }
      if (peakUsage.peakUsedSlots >= lot.capacity) {
        throw new AppError(409, "Reservation lot is full");
      }

      const totalAmount = durationHours * lot.hourlyRate;
      const holdDeadline = new Date(
        Math.min(
          expiresAt.getTime(),
          now.getTime() + lot.paymentHoldMinutes * 60 * 1000,
        ),
      );
      const paymentCode = generatePaymentCode("BOOKING");
      const qrUrl = buildSepayQrUrl({ amount: totalAmount, paymentCode });

      const reservation = await tx.reservation.create({
        data: {
          userId: vehicle.ownerId,
          vehicleId: body.vehicleId,
          lotId: body.lotId,
          startsAt,
          expiresAt,
          isImmediate,
          durationHours,
          hourlyRateSnapshot: lot.hourlyRate,
          totalAmount,
          paymentExpiresAt: holdDeadline,
          status: "PENDING",
          paymentStatus: "UNPAID",
        },
        include: { vehicle: true, lot: true },
      });

      const payment = await tx.payment.create({
        data: {
          paymentCode,
          type: "BOOKING",
          status: "PENDING",
          userId: vehicle.ownerId,
          reservationId: reservation.id,
          amount: totalAmount,
          qrUrl,
          expiresAt: holdDeadline,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "RESERVATION_CREATED_PENDING_PAYMENT",
          entityType: "Reservation",
          entityId: reservation.id,
          metadata: {
            lotId: body.lotId,
            vehicleId: body.vehicleId,
            durationHours,
            totalAmount,
            paymentId: payment.id,
            paymentCode,
          },
        },
      });

      return {
        reservation: {
          ...reservation,
          payments: [payment],
        },
        payment,
      };
    });

    return res.status(201).json({
      ...result,
      bank: getSepayBankInfo(),
    });
  }),
);

reservationsRouter.post(
  "/:id/cancel",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const now = new Date();
    const reservation = await prisma.$transaction(async (tx) => {
      const current = await tx.reservation.findUniqueOrThrow({ where: { id } });
      if (req.user!.role !== "ADMIN" && current.userId !== req.user!.id) {
        throw new AppError(403, "Insufficient permission");
      }
      if (!["PENDING", "CONFIRMED"].includes(current.status)) {
        throw new AppError(409, "Reservation cannot be cancelled");
      }
      if (
        current.status === "CONFIRMED" &&
        current.startsAt <= now &&
        req.user!.role !== "ADMIN"
      ) {
        throw new AppError(
          409,
          "Cannot cancel a paid reservation after its start time",
        );
      }

      const claimed = await tx.reservation.updateMany({
        where: { id, status: { in: ["PENDING", "CONFIRMED"] } },
        data: { status: "CANCELLED", cancelledAt: now },
      });
      if (claimed.count !== 1) {
        throw new AppError(409, "Reservation has already changed");
      }

      await tx.payment.updateMany({
        where: {
          reservationId: id,
          type: "BOOKING",
          status: "PENDING",
        },
        data: { status: "CANCELLED" },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action:
            current.paymentStatus === "PAID"
              ? "PAID_RESERVATION_CANCELLED"
              : "UNPAID_RESERVATION_CANCELLED",
          entityType: "Reservation",
          entityId: id,
        },
      });

      return tx.reservation.findUniqueOrThrow({
        where: { id },
        include: reservationInclude,
      });
    });
    return res.json({ reservation });
  }),
);
