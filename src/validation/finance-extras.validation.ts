import { z } from "zod";

const optional = (max: number) => z.string().trim().max(max).optional();

/** Optional customer details, notes and attachment accepted by every finance record. */
export const financeExtrasShape = {
  customerId: optional(40),
  customerName: optional(160),
  company: optional(160),
  email: z.union([z.literal(""), z.string().trim().email().max(180)]).optional(),
  phone: optional(32),
  notes: optional(1000),
  attachmentName: optional(200),
  attachmentUrl: z.union([z.literal(""), z.string().trim().url().max(1000)]).optional(),
};
