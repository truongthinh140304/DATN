import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import express, { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import {
  requireAuth,
  requireRole,
  verifyAccessTokenToUser,
} from "../../middleware/auth.js";
import { requireVisionApiKey } from "../../middleware/vision-auth.js";
import { publishRealtime } from "../../realtime/events.js";
import { AppError, asyncHandler, pagination } from "../../utils/http.js";
import { listQuery, uuidParam } from "../../utils/schemas.js";
import { retryTransaction } from "../../utils/transaction-retry.js";
import {
  listHardwareStatuses,
  processGateScan,
  touchHardwareScan,
  updateHardwareStatus,
} from "./gate.service.js";

export const gateRouter = Router();

export const GATE_UPLOADS_DIR = path.resolve(process.cwd(), "uploads", "gate");
const MAX_STORED_SNAPSHOTS = 300;

const scanBodySchema = z.object({
  gateId: z.string().trim().min(1).max(100),
  lotId: z.string().uuid().optional(),
  plateRaw: z.string().trim().min(1).max(100),
  ocrConfidence: z.number().min(0).max(1),
  vehicleConfidence: z.number().min(0).max(1).nullable().optional(),
  plateSamples: z.number().int().min(0).max(100).default(1),
  imageUrl: z.string().max(500).nullable().optional(),
  localServo: z.boolean().optional(),
  timestamp: z.coerce.date().optional(),
  metadata: z.record(z.unknown()).optional(),
});

const scanImageJsonSchema = z.object({
  gateId: z.string().trim().min(1).max(100).default("main-gate-01"),
  lotId: z.string().uuid().optional(),
  localServo: z.boolean().optional(),
  images: z.array(z.string().min(20)).min(1).max(5),
});

const heartbeatSchema = z.object({
  gateId: z.string().trim().min(1).max(100),
  lotId: z.string().uuid().nullable().optional(),
  role: z.enum(["ALL_IN_ONE", "CAMERA", "BARRIER"]).optional(),
  deviceType: z.string().trim().max(64).optional(),
  cameraConnected: z.boolean().optional(),
  arduinoConnected: z.boolean().optional(),
  esp32Connected: z.boolean().optional(),
  arduinoPort: z.string().trim().max(64).nullable().optional(),
});

const claimCommandSchema = z.object({
  gateId: z.string().trim().min(1).max(100),
});

const manualOpenSchema = z.object({
  gateId: z.string().trim().min(1).max(100).default("main-gate-01"),
  lotId: z.string().uuid().optional(),
  durationMs: z.coerce.number().int().min(1000).max(30_000).default(5000),
  reason: z.string().trim().max(200).optional(),
});

function parseLocalServoHeader(raw?: string): boolean | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return undefined;
}

async function saveSnapshotImage(
  gateId: string,
  buffer: Buffer,
): Promise<string> {
  await fs.mkdir(GATE_UPLOADS_DIR, { recursive: true });
  const safeGate = gateId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  const fileName = `${Date.now()}-${safeGate}-${crypto.randomBytes(4).toString("hex")}.jpg`;
  const filePath = path.join(GATE_UPLOADS_DIR, fileName);
  await fs.writeFile(filePath, buffer);

  void (async () => {
    try {
      const files = await fs.readdir(GATE_UPLOADS_DIR);
      if (files.length <= MAX_STORED_SNAPSHOTS) return;
      files.sort();
      const stale = files.slice(0, files.length - MAX_STORED_SNAPSHOTS);
      await Promise.all(
        stale.map((item) =>
          fs.unlink(path.join(GATE_UPLOADS_DIR, item)).catch(() => undefined),
        ),
      );
    } catch {
      // ignore background cleanup error
    }
  })();

  return fileName;
}

type VisionRecognizeResponse = {
  plateRaw?: string;
  plateNormalized?: string;
  ocrConfidence?: number;
  vehicleConfidence?: number | null;
  plateSamples?: number;
  sharp?: boolean;
  bestImageIndex?: number;
};

async function recognizeImagesWithVisionService(
  imagesBase64: string[],
): Promise<VisionRecognizeResponse> {
  const endpoint = `${env.VISION_SERVICE_URL.replace(/\/+$/, "")}/recognize`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ images: imagesBase64 }),
      signal: globalThis.AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new AppError(
      503,
      `Vision OCR service unavailable at ${endpoint}: ${error instanceof Error ? error.message : "connection failed"}`,
    );
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new AppError(
      502,
      `Vision OCR service error (${response.status}): ${text.slice(0, 200)}`,
    );
  }
  return (await response.json()) as VisionRecognizeResponse;
}

// Vision / ESP32-CAM device routes (protected by x-vision-api-key).
gateRouter.get(
  "/lots",
  requireVisionApiKey,
  asyncHandler(async (_req, res) => {
    const items = await prisma.parkingLot.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        address: true,
        capacity: true,
        hourlyRate: true,
        overstayRatePerHour: true,
      },
      orderBy: { createdAt: "asc" },
    });
    return res.json({ items });
  }),
);

gateRouter.post(
  "/heartbeat",
  requireVisionApiKey,
  asyncHandler(async (req, res) => {
    const body = heartbeatSchema.parse(req.body);
    updateHardwareStatus({
      gateId: body.gateId,
      lotId: body.lotId ?? null,
      role: body.role,
      deviceType: body.deviceType,
      cameraConnected: body.cameraConnected,
      arduinoConnected: body.arduinoConnected,
      esp32Connected: body.esp32Connected,
      arduinoPort: body.arduinoPort ?? "WiFi",
    });
    return res.json({ ok: true, serverTime: new Date().toISOString() });
  }),
);

gateRouter.post(
  "/scan",
  requireVisionApiKey,
  asyncHandler(async (req, res) => {
    const body = scanBodySchema.parse(req.body);
    const localServo =
      body.localServo ?? parseLocalServoHeader(req.header("x-local-servo"));
    const outcome = await retryTransaction(() =>
      prisma.$transaction(
        (tx) =>
          processGateScan(
            tx,
            { ...body, localServo },
            {
              reentryCooldownSeconds: env.GATE_REENTRY_COOLDOWN_SECONDS,
              minOcrConfidence: env.GATE_OCR_MIN_CONFIDENCE,
              minPlateSamples: env.GATE_MIN_PLATE_SAMPLES,
            },
          ),
        { isolationLevel: "RepeatableRead" },
      ),
    );
    touchHardwareScan(
      body.gateId,
      outcome.lotId,
      outcome.plateNormalized || null,
      outcome.imageUrl,
      localServo,
    );
    publishRealtime("gate");
    if (outcome.businessMutated) {
      publishRealtime("parking");
    }
    return res.status(200).json(outcome);
  }),
);

// Direct ESP32-CAM image upload: accepts raw image/jpeg OR JSON { gateId, lotId?, localServo?, images: [base64...] }.
gateRouter.post(
  "/scan-image",
  requireVisionApiKey,
  express.raw({
    type: ["image/jpeg", "image/png", "application/octet-stream"],
    limit: "5mb",
  }),
  asyncHandler(async (req, res) => {
    let gateId = "main-gate-01";
    let lotId: string | undefined;
    let localServo = parseLocalServoHeader(req.header("x-local-servo"));
    let imagesBase64: string[] = [];
    let imageBuffers: Buffer[] = [];

    if (Buffer.isBuffer(req.body) && req.body.length > 0) {
      const headerGate =
        req.header("x-gate-id") || String(req.query.gateId || "");
      const headerLot = req.header("x-lot-id") || String(req.query.lotId || "");
      gateId = headerGate.trim() || "main-gate-01";
      lotId = headerLot.trim() || undefined;
      imageBuffers = [req.body];
      imagesBase64 = [req.body.toString("base64")];
    } else {
      const parsed = scanImageJsonSchema.parse(req.body);
      gateId = parsed.gateId;
      lotId = parsed.lotId;
      if (parsed.localServo !== undefined) localServo = parsed.localServo;
      imagesBase64 = parsed.images.map((raw) =>
        raw.replace(/^data:image\/[a-z]+;base64,/i, ""),
      );
      imageBuffers = imagesBase64.map((b64) => Buffer.from(b64, "base64"));
    }

    const vision = await recognizeImagesWithVisionService(imagesBase64);
    const bestIndex =
      typeof vision.bestImageIndex === "number" &&
      vision.bestImageIndex >= 0 &&
      vision.bestImageIndex < imageBuffers.length
        ? vision.bestImageIndex
        : 0;
    const savedFileName = await saveSnapshotImage(
      gateId,
      imageBuffers[bestIndex],
    );

    const plateRaw = (vision.plateRaw ?? "").trim();
    const ocrConfidence = Number(vision.ocrConfidence ?? 0);
    const plateSamples = Number(vision.plateSamples ?? (plateRaw ? 1 : 0));

    const outcome = await retryTransaction(() =>
      prisma.$transaction(
        (tx) =>
          processGateScan(
            tx,
            {
              gateId,
              lotId,
              localServo,
              plateRaw: plateRaw || "UNREADABLE",
              ocrConfidence,
              vehicleConfidence: vision.vehicleConfidence ?? null,
              plateSamples,
              imageUrl: savedFileName,
              metadata: {
                source: "esp32-cam",
                framesReceived: imagesBase64.length,
                sharp: vision.sharp ?? true,
              },
            },
            {
              reentryCooldownSeconds: env.GATE_REENTRY_COOLDOWN_SECONDS,
              minOcrConfidence: env.GATE_OCR_MIN_CONFIDENCE,
              minPlateSamples: 1,
            },
          ),
        { isolationLevel: "RepeatableRead" },
      ),
    );

    const protectedImageUrl = `/api/gate/events/${outcome.eventId}/image`;
    touchHardwareScan(
      gateId,
      outcome.lotId,
      outcome.plateNormalized || null,
      protectedImageUrl,
      localServo,
    );
    publishRealtime("gate");
    if (outcome.businessMutated) {
      publishRealtime("parking");
    }

    return res.status(200).json({
      ...outcome,
      imageUrl: protectedImageUrl,
    });
  }),
);

gateRouter.post(
  "/commands/claim",
  requireVisionApiKey,
  asyncHandler(async (req, res) => {
    const { gateId } = claimCommandSchema.parse(req.body);
    const now = new Date();
    const command = await prisma.$transaction(async (tx) => {
      await tx.gateCommand.updateMany({
        where: { gateId, status: "PENDING", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      const pending = await tx.gateCommand.findFirst({
        where: { gateId, status: "PENDING", expiresAt: { gt: now } },
        orderBy: { createdAt: "asc" },
      });
      if (!pending) return null;
      const claimed = await tx.gateCommand.updateMany({
        where: { id: pending.id, status: "PENDING" },
        data: { status: "EXECUTED", executedAt: now },
      });
      return claimed.count === 1 ? pending : null;
    });
    return res.json({ command });
  }),
);

// Authenticated ESP32-CAM snapshot delivery (supports Authorization header OR ?token=<jwt> for <img>).
gateRouter.get(
  "/events/:id/image",
  asyncHandler(async (req, res) => {
    const { id } = uuidParam.parse(req.params);
    const header = req.header("authorization");
    const bearerToken = header?.startsWith("Bearer ")
      ? header.slice("Bearer ".length).trim()
      : undefined;
    const queryToken =
      typeof req.query.token === "string" ? req.query.token.trim() : undefined;
    const token = bearerToken || queryToken;
    if (!token) throw new AppError(401, "Authentication required");

    const user = await verifyAccessTokenToUser(token);
    const event = await prisma.gateEvent.findUnique({ where: { id } });
    if (!event || !event.imageUrl) {
      throw new AppError(404, "Snapshot image not found");
    }

    if (user.role !== "ADMIN") {
      if (!event.plateNormalized) {
        throw new AppError(403, "Insufficient permission");
      }
      const owned = await prisma.vehicle.findFirst({
        where: {
          ownerId: user.id,
          plateNormalized: event.plateNormalized,
        },
        select: { id: true },
      });
      if (!owned) {
        throw new AppError(403, "Insufficient permission");
      }
    }

    const safeFileName = path.basename(event.imageUrl);
    const fullPath = path.join(GATE_UPLOADS_DIR, safeFileName);
    try {
      await fs.access(fullPath);
    } catch {
      throw new AppError(404, "Snapshot image file no longer exists");
    }

    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=300");
    return res.sendFile(fullPath);
  }),
);

// Web dashboard routes (protected by JWT).
gateRouter.get(
  "/events",
  requireAuth,
  asyncHandler(async (req, res) => {
    const query = listQuery
      .extend({
        gateId: z.string().trim().optional(),
        decision: z.enum(["ALLOW", "DENY", "COOLDOWN"]).optional(),
      })
      .parse(req.query);
    const page = pagination(query);

    let ownerPlates: string[] | undefined;
    if (req.user!.role !== "ADMIN") {
      const vehicles = await prisma.vehicle.findMany({
        where: { ownerId: req.user!.id },
        select: { plateNormalized: true },
      });
      ownerPlates = vehicles.map((item) => item.plateNormalized);
      if (!ownerPlates.length) {
        return res.json({
          items: [],
          page: page.page,
          pageSize: page.pageSize,
          total: 0,
        });
      }
    }

    const where = {
      ...(query.gateId ? { gateId: query.gateId } : {}),
      ...(query.decision ? { decision: query.decision } : {}),
      ...(ownerPlates ? { plateNormalized: { in: ownerPlates } } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.gateEvent.findMany({
        where,
        include: { lot: { select: { id: true, name: true } } },
        skip: page.skip,
        take: page.take,
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      }),
      prisma.gateEvent.count({ where }),
    ]);

    const items = rows.map((row) => ({
      ...row,
      imageUrl: row.imageUrl ? `/api/gate/events/${row.id}/image` : null,
    }));

    return res.json({ items, page: page.page, pageSize: page.pageSize, total });
  }),
);

gateRouter.get(
  "/status",
  requireAuth,
  requireRole("ADMIN"),
  asyncHandler(async (_req, res) => {
    const [latestRow, pendingCommands] = await Promise.all([
      prisma.gateEvent.findFirst({
        include: { lot: { select: { id: true, name: true } } },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      }),
      prisma.gateCommand.count({
        where: { status: "PENDING", expiresAt: { gt: new Date() } },
      }),
    ]);
    const latestEvent = latestRow
      ? {
          ...latestRow,
          imageUrl: latestRow.imageUrl
            ? `/api/gate/events/${latestRow.id}/image`
            : null,
        }
      : null;
    return res.json({
      gates: listHardwareStatuses(),
      latestEvent,
      pendingCommands,
    });
  }),
);

gateRouter.post(
  "/manual-open",
  requireAuth,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const body = manualOpenSchema.parse(req.body);
    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const command = await tx.gateCommand.create({
        data: {
          gateId: body.gateId,
          lotId: body.lotId ?? null,
          command: "OPEN",
          durationMs: body.durationMs,
          status: "PENDING",
          requestedBy: req.user!.id,
          expiresAt: new Date(now.getTime() + 15_000),
        },
      });
      const event = await tx.gateEvent.create({
        data: {
          gateId: body.gateId,
          lotId: body.lotId ?? null,
          direction: "UNKNOWN",
          source: "MANUAL",
          decision: "ALLOW",
          barrierAction: "OPEN",
          reason: body.reason || "manual_override",
          actorId: req.user!.id,
          occurredAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "GATE_MANUAL_OPEN",
          entityType: "GateCommand",
          entityId: command.id,
          metadata: {
            gateId: body.gateId,
            lotId: body.lotId ?? null,
            durationMs: body.durationMs,
          },
        },
      });
      return { command, event };
    });
    publishRealtime("gate");
    return res.status(201).json(result);
  }),
);
