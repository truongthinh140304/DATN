import { Router } from "express";
import { prisma } from "../../config/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, uuidParam, vehicleBody } from "../../utils/schemas.js";
import { normalizePlate, plausiblePlate } from "../gate/plate-utils.js";

export const vehiclesRouter = Router();

vehiclesRouter.use(requireAuth);

function parseVietnamesePlate(raw: string): string {
  const normalized = normalizePlate(raw);
  if (!plausiblePlate(normalized)) {
    throw new AppError(400, "Invalid Vietnamese license plate format");
  }
  return normalized;
}

vehiclesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = listQuery.parse(req.query);
    const page = pagination(query);
    const normalizedQuery = query.q ? normalizePlate(query.q) : "";
    const where = {
      ...(req.user!.role === "ADMIN" ? {} : { ownerId: req.user!.id }),
      ...(query.q
        ? {
            OR: [
              {
                plateNumber: {
                  contains: query.q.toUpperCase(),
                  mode: "insensitive" as const,
                },
              },
              ...(normalizedQuery
                ? [{ plateNormalized: { contains: normalizedQuery } }]
                : []),
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        skip: page.skip,
        take: page.take,
        include:
          req.user!.role === "ADMIN"
            ? {
                owner: {
                  select: { id: true, fullName: true, email: true },
                },
              }
            : undefined,
        orderBy: { createdAt: "desc" },
      }),
      prisma.vehicle.count({ where }),
    ]);
    return res.json({ items, page: page.page, pageSize: page.pageSize, total });
  }),
);

vehiclesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = vehicleBody.parse(req.body);
    const plateNormalized = parseVietnamesePlate(body.plateNumber);

    const existing = await prisma.vehicle.findUnique({
      where: { plateNormalized },
      select: { id: true, ownerId: true },
    });
    if (existing) {
      if (existing.ownerId !== req.user!.id) {
        throw new AppError(
          409,
          "License plate is already registered by another account",
        );
      }
      throw new AppError(409, "Vehicle with this license plate already exists");
    }

    const vehicle = await prisma.vehicle.create({
      data: { ...body, plateNormalized, ownerId: req.user!.id },
    });
    return res.status(201).json({ vehicle });
  }),
);

vehiclesRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const current = await prisma.vehicle.findUniqueOrThrow({ where: { id } });
    if (req.user!.role !== "ADMIN" && current.ownerId !== req.user!.id) {
      throw new AppError(403, "Insufficient permission");
    }
    const body = vehicleBody.partial().parse(req.body);
    const plateNormalized =
      body.plateNumber !== undefined
        ? parseVietnamesePlate(body.plateNumber)
        : undefined;

    if (plateNormalized && plateNormalized !== current.plateNormalized) {
      const conflict = await prisma.vehicle.findUnique({
        where: { plateNormalized },
        select: { id: true, ownerId: true },
      });
      if (conflict && conflict.id !== id) {
        if (conflict.ownerId !== current.ownerId) {
          throw new AppError(
            409,
            "License plate is already registered by another account",
          );
        }
        throw new AppError(409, "Vehicle with this license plate already exists");
      }
    }

    const vehicle = await prisma.vehicle.update({
      where: { id },
      data: {
        ...body,
        ...(plateNormalized !== undefined ? { plateNormalized } : {}),
      },
    });
    return res.json({ vehicle });
  }),
);

vehiclesRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const current = await prisma.vehicle.findUniqueOrThrow({ where: { id } });
    if (req.user!.role !== "ADMIN" && current.ownerId !== req.user!.id) {
      throw new AppError(403, "Insufficient permission");
    }

    const [reservationCount, sessionCount] = await Promise.all([
      prisma.reservation.count({ where: { vehicleId: id } }),
      prisma.parkingSession.count({ where: { vehicleId: id } }),
    ]);

    if (reservationCount > 0 || sessionCount > 0) {
      throw new AppError(
        409,
        "Vehicle has booking history and cannot be deleted; deactivate it instead",
      );
    }

    await prisma.vehicle.delete({ where: { id } });
    return res.json({ deleted: true, id });
  }),
);
