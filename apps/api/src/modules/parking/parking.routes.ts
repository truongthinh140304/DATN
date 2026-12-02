import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, lotBody, uuidParam } from "../../utils/schemas.js";
import {
  expireStaleReservations,
  getLotUsage,
  getPeakLotUsageForWindow,
} from "./parking.service.js";

export const parkingRouter = Router();

parkingRouter.use(requireAuth);

const availabilityQuery = z.object({
  startsAt: z.coerce.date().optional(),
  durationHours: z.coerce.number().int().min(1).max(24).default(2),
});

parkingRouter.get(
  "/lots",
  asyncHandler(async (req, res) => {
    const query = listQuery.parse(req.query);
    const page = pagination(query);
    const now = new Date();
    const where = query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: "insensitive" as const } },
            { address: { contains: query.q, mode: "insensitive" as const } },
          ],
        }
      : {};

    const result = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now);
      const [lots, total] = await Promise.all([
        tx.parkingLot.findMany({
          where,
          skip: page.skip,
          take: page.take,
          orderBy: { createdAt: "desc" },
        }),
        tx.parkingLot.count({ where }),
      ]);

      const items = await Promise.all(
        lots.map(async (lot) => {
          const usage = await getLotUsage(
            tx,
            lot.id,
            lot.capacity,
            now,
            lot.gracePeriodMinutes,
          );
          return {
            ...lot,
            ...usage,
          };
        }),
      );
      return { items, total };
    });

    return res.json({
      items: result.items,
      page: page.page,
      pageSize: page.pageSize,
      total: result.total,
    });
  }),
);

parkingRouter.get(
  "/lots/:id/availability",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const query = availabilityQuery.parse(req.query);
    const now = new Date();
    const startsAt = query.startsAt ?? now;
    const expiresAt = new Date(
      startsAt.getTime() + query.durationHours * 60 * 60 * 1000,
    );

    if (startsAt.getTime() < now.getTime() - 5 * 60 * 1000) {
      throw new AppError(400, "Start time cannot be in the past");
    }

    const result = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now, { lotId: id });
      const lot = await tx.parkingLot.findUniqueOrThrow({ where: { id } });
      const usage = await getPeakLotUsageForWindow(
        tx,
        lot.id,
        lot.capacity,
        startsAt,
        expiresAt,
        now,
        undefined,
        lot.gracePeriodMinutes,
      );
      const totalAmount = query.durationHours * lot.hourlyRate;
      return {
        lotId: lot.id,
        lotName: lot.name,
        isActive: lot.isActive,
        capacity: lot.capacity,
        hourlyRate: lot.hourlyRate,
        overstayRatePerHour: lot.overstayRatePerHour,
        gracePeriodMinutes: lot.gracePeriodMinutes,
        paymentHoldMinutes: lot.paymentHoldMinutes,
        startsAt: startsAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        durationHours: query.durationHours,
        totalAmount,
        peakUsedSlots: usage.peakUsedSlots,
        availableSlots: usage.availableSlots,
        isAvailable: lot.isActive && usage.availableSlots > 0,
      };
    });

    return res.json(result);
  }),
);

parkingRouter.post(
  "/lots",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const body = lotBody.parse(req.body);
    const lot = await prisma.parkingLot.create({ data: body });
    return res.status(201).json({
      lot: {
        ...lot,
        activeReservations: 0,
        totalUpcomingReservations: 0,
        activeSessions: 0,
        usedSlots: 0,
        availableSlots: lot.capacity,
      },
    });
  }),
);

parkingRouter.patch(
  "/lots/:id",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const patch = lotBody.partial().parse(req.body);
    const now = new Date();
    const lot = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now, { lotId: id });
      const current = await tx.parkingLot.findUniqueOrThrow({ where: { id } });
      if (patch.capacity !== undefined && patch.capacity < current.capacity) {
        const usage = await getLotUsage(tx, id, current.capacity, now);
        if (patch.capacity < usage.usedSlots) {
          throw new AppError(
            409,
            "Parking lot capacity cannot be smaller than active vehicles and reservations",
          );
        }
      }
      return tx.parkingLot.update({
        where: { id },
        data: patch,
      });
    });
    return res.json({ lot });
  }),
);
