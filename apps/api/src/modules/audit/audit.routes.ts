import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { asyncHandler, pagination } from "../../utils/http.js";
import { listQuery } from "../../utils/schemas.js";

export const auditRouter = Router();

auditRouter.use(requireAuth, requireRole("ADMIN"));

auditRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = listQuery
      .extend({
        action: z.string().trim().optional(),
        entityType: z.string().trim().optional(),
      })
      .parse(req.query);
    const page = pagination(query);

    const where = {
      ...(query.action
        ? { action: { contains: query.action, mode: "insensitive" as const } }
        : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q, mode: "insensitive" as const } },
              {
                entityType: {
                  contains: query.q,
                  mode: "insensitive" as const,
                },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip: page.skip,
        take: page.take,
        include: {
          actor: {
            select: { id: true, fullName: true, email: true, role: true },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return res.json({ items, page: page.page, pageSize: page.pageSize, total });
  }),
);
