import { z } from "zod";

export const uuidParam = z.object({ id: z.string().uuid() });
export const listQuery = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
  q: z.string().trim().optional(),
});

export const vehicleBody = z.object({
  plateNumber: z
    .string()
    .trim()
    .min(4)
    .max(20)
    .transform((value) => value.toUpperCase()),
  type: z.literal("CAR").default("CAR"),
  brand: z.string().trim().max(80).optional(),
  color: z.string().trim().max(40).optional(),
  isActive: z.boolean().optional(),
});

export const lotBody = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(3).max(255),
  description: z.string().trim().max(500).optional(),
  capacity: z.coerce.number().int().min(1).max(10_000).default(20),
  hourlyRate: z.coerce.number().int().min(1000).max(10_000_000).default(20000),
  overstayRatePerHour: z.coerce
    .number()
    .int()
    .min(1000)
    .max(10_000_000)
    .default(30000),
  gracePeriodMinutes: z.coerce.number().int().min(0).max(120).default(10),
  earlyCheckInMinutes: z.coerce.number().int().min(0).max(120).default(10),
  paymentHoldMinutes: z.coerce.number().int().min(1).max(60).default(10),
  isActive: z.boolean().optional(),
});
