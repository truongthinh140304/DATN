import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { publishRealtime } from "../../realtime/events.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, uuidParam } from "../../utils/schemas.js";
import { retryTransaction } from "../../utils/transaction-retry.js";
import { expireStaleReservations } from "../parking/parking.service.js";
import {
  getSepayBankInfo,
  processSepayWebhook,
  verifySepayWebhookAuth,
} from "./sepay.service.js";

export const paymentsRouter = Router();

const sepayWebhookSchema = z.object({
  id: z.union([z.number(), z.string()]),
  gateway: z.string().optional(),
  transactionDate: z.string().optional(),
  accountNumber: z.string().optional(),
  subAccount: z.string().nullable().optional(),
  code: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
  transferType: z.string().optional(),
  transferAmount: z.coerce.number().nonnegative(),
  referenceCode: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
});

const simulateBodySchema = z.object({
  transferAmount: z.coerce.number().int().positive().optional(),
});

const resolveAlertSchema = z.object({
  action: z.enum(["REFUNDED", "RESOLVED"]).default("REFUNDED"),
  note: z.string().trim().min(2).max(500).optional(),
  refundReference: z.string().trim().max(100).optional(),
});

const paymentInclude = {
  user: {
    select: { id: true, fullName: true, email: true, phone: true },
  },
  reservation: {
    include: {
      vehicle: true,
      lot: true,
    },
  },
  session: {
    include: {
      vehicle: true,
      lot: true,
      reservation: true,
    },
  },
} as const;

// Public SePay webhook endpoint (secured with Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>).
paymentsRouter.post(
  "/sepay/webhook",
  asyncHandler(async (req, res) => {
    if (!verifySepayWebhookAuth(req.header("authorization"))) {
      throw new AppError(401, "Invalid SePay API key");
    }
    const payload = sepayWebhookSchema.parse(req.body);
    const result = await retryTransaction(() =>
      prisma.$transaction((tx) => processSepayWebhook(tx, payload), {
        isolationLevel: "RepeatableRead",
      }),
    );

    if (result.parkingMutated) publishRealtime("parking");
    if (result.gateMutated) publishRealtime("gate");

    return res.status(200).json({ success: true, ...result });
  }),
);

// Authenticated routes below.
paymentsRouter.use(requireAuth);

paymentsRouter.get(
  "/config",
  asyncHandler(async (_req, res) => {
    return res.json(getSepayBankInfo());
  }),
);

paymentsRouter.get(
  "/revenue/summary",
  requireRole("ADMIN"),
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);

    const [
      bookingTotal,
      penaltyTotal,
      todayTotal,
      paidCount,
      pendingCount,
      alertCount,
    ] = await Promise.all([
      prisma.payment.aggregate({
        where: { type: "BOOKING", status: "PAID" },
        _sum: { paidAmount: true },
      }),
      prisma.payment.aggregate({
        where: { type: "OVERSTAY_PENALTY", status: "PAID" },
        _sum: { paidAmount: true },
      }),
      prisma.payment.aggregate({
        where: { status: "PAID", paidAt: { gte: startOfDay } },
        _sum: { paidAmount: true },
      }),
      prisma.payment.count({ where: { status: "PAID" } }),
      prisma.payment.count({ where: { status: "PENDING" } }),
      prisma.payment.count({
        where: {
          status: { in: ["UNDERPAID", "PAID_LATE_REFUND_REQUIRED"] },
          resolvedAt: null,
        },
      }),
    ]);

    const bookingRevenue = bookingTotal._sum.paidAmount ?? 0;
    const penaltyRevenue = penaltyTotal._sum.paidAmount ?? 0;

    return res.json({
      bookingRevenue,
      penaltyRevenue,
      totalRevenue: bookingRevenue + penaltyRevenue,
      todayRevenue: todayTotal._sum.paidAmount ?? 0,
      paidCount,
      pendingCount,
      alertCount,
    });
  }),
);

paymentsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = listQuery
      .extend({
        status: z
          .enum([
            "PENDING",
            "PAID",
            "EXPIRED",
            "CANCELLED",
            "UNDERPAID",
            "PAID_LATE_REFUND_REQUIRED",
            "REFUNDED",
          ])
          .optional(),
        type: z.enum(["BOOKING", "OVERSTAY_PENALTY"]).optional(),
      })
      .parse(req.query);
    const page = pagination(query);
    const now = new Date();
    const scopeFilter =
      req.user!.role === "ADMIN" ? {} : { userId: req.user!.id };
    const where = {
      ...scopeFilter,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.q
        ? {
            OR: [
              {
                paymentCode: {
                  contains: query.q.toUpperCase(),
                  mode: "insensitive" as const,
                },
              },
              {
                receiptNumber: {
                  contains: query.q.toUpperCase(),
                  mode: "insensitive" as const,
                },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now, scopeFilter);
      return Promise.all([
        tx.payment.findMany({
          where,
          skip: page.skip,
          take: page.take,
          include: paymentInclude,
          orderBy: { createdAt: "desc" },
        }),
        tx.payment.count({ where }),
      ]);
    });

    return res.json({
      items,
      bank: getSepayBankInfo(),
      page: page.page,
      pageSize: page.pageSize,
      total,
    });
  }),
);

paymentsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const now = new Date();
    const payment = await prisma.$transaction(async (tx) => {
      await expireStaleReservations(tx, now);
      return tx.payment.findUniqueOrThrow({
        where: { id },
        include: paymentInclude,
      });
    });

    if (req.user!.role !== "ADMIN" && payment.userId !== req.user!.id) {
      throw new AppError(403, "Insufficient permission");
    }

    return res.json({ payment, bank: getSepayBankInfo() });
  }),
);

// Admin alert resolution endpoint for UNDERPAID / PAID_LATE_REFUND_REQUIRED transactions.
paymentsRouter.post(
  "/:id/resolve-alert",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const body = resolveAlertSchema.parse(req.body ?? {});
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const current = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (
        !["UNDERPAID", "PAID_LATE_REFUND_REQUIRED"].includes(current.status)
      ) {
        throw new AppError(
          409,
          "Only underpaid or late-refund payments can be resolved",
        );
      }

      const nextStatus =
        body.action === "REFUNDED" ? "REFUNDED" : current.status;
      const noteText = [
        body.note,
        body.refundReference ? `Mã hoàn tiền: ${body.refundReference}` : null,
      ]
        .filter(Boolean)
        .join(" · ");

      const payment = await tx.payment.update({
        where: { id },
        data: {
          status: nextStatus,
          resolvedAt: now,
          resolvedBy: req.user!.id,
          resolveNote: noteText || "Quản trị viên đã xác nhận xử lý",
        },
        include: paymentInclude,
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action:
            body.action === "REFUNDED"
              ? "PAYMENT_ALERT_REFUNDED"
              : "PAYMENT_ALERT_RESOLVED",
          entityType: "Payment",
          entityId: id,
          metadata: {
            previousStatus: current.status,
            nextStatus,
            note: noteText || null,
          },
        },
      });

      return payment;
    });

    publishRealtime("parking");
    return res.json({ payment: updated });
  }),
);

// Development/test helper that runs the exact same SePay webhook processor.
paymentsRouter.post(
  "/:id/simulate-paid",
  asyncHandler(async (req, res) => {
    if (!env.ENABLE_DEV_PAYMENT_SIMULATION) {
      throw new AppError(
        403,
        "Payment simulation is disabled in production mode",
      );
    }
    const { id } = uuidParam.parse(req.params);
    const body = simulateBodySchema.parse(req.body ?? {});

    const current = await prisma.payment.findUniqueOrThrow({
      where: { id },
    });
    if (req.user!.role !== "ADMIN" && current.userId !== req.user!.id) {
      throw new AppError(403, "Insufficient permission");
    }

    const defaultAmount =
      current.status === "UNDERPAID"
        ? Math.max(1000, current.amount - (current.paidAmount ?? 0))
        : current.amount;

    const fakeTxId = `DEV-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
    const outcome = await retryTransaction(() =>
      prisma.$transaction(
        (tx) =>
          processSepayWebhook(tx, {
            id: fakeTxId,
            gateway: `${env.SEPAY_BANK_CODE} (Dev Sim)`,
            transactionDate: new Date().toISOString(),
            accountNumber: env.SEPAY_ACCOUNT_NUMBER,
            code: current.paymentCode,
            content: `${current.paymentCode} THANH TOAN DAT CHO`,
            transferType: "in",
            transferAmount: body.transferAmount ?? defaultAmount,
            referenceCode: `FT${crypto.randomInt(10000000, 99999999)}`,
          }),
        { isolationLevel: "RepeatableRead" },
      ),
    );

    if (outcome.parkingMutated) publishRealtime("parking");
    if (outcome.gateMutated) publishRealtime("gate");

    const updated = await prisma.payment.findUniqueOrThrow({
      where: { id },
      include: paymentInclude,
    });
    return res.json({ payment: updated, outcome, bank: getSepayBankInfo() });
  }),
);
