import "dotenv/config";
import { z } from "zod";

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((value) => {
    if (typeof value === "boolean") return value;
    return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
  });

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(20),
  JWT_ACCESS_EXPIRES_IN: z.string().default("1d"),
  VISION_API_KEY: z.string().min(20).default("change_me_vision_service_key"),
  VISION_SERVICE_URL: z.string().default("http://127.0.0.1:8000"),
  HTTP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10_000).default(600),
  GATE_REENTRY_COOLDOWN_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(3600)
    .default(15),
  GATE_OCR_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.65),
  GATE_MIN_PLATE_SAMPLES: z.coerce.number().int().min(1).max(20).default(2),
  SEPAY_BANK_CODE: z.string().trim().min(2).default("MBBank"),
  SEPAY_ACCOUNT_NUMBER: z.string().trim().min(4).default("0000000000"),
  SEPAY_ACCOUNT_NAME: z.string().trim().min(2).default("SMART PARKING IOT"),
  SEPAY_WEBHOOK_API_KEY: z
    .string()
    .trim()
    .min(8)
    .default("change_me_sepay_webhook_key"),
  SEPAY_QR_BASE_URL: z.string().url().default("https://qr.sepay.vn/img"),
  ENABLE_DEV_PAYMENT_SIMULATION: booleanString.optional(),
});

const parsed = schema.parse(process.env);

export const env = {
  ...parsed,
  ENABLE_DEV_PAYMENT_SIMULATION:
    parsed.NODE_ENV !== "production" &&
    (parsed.ENABLE_DEV_PAYMENT_SIMULATION ?? true),
};
