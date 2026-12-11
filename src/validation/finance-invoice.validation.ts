import { z } from "zod";
import { invoiceStatuses } from "../models/finance-invoice.model.js";
import { validateInvoice } from "../utils/gst.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format");
const optionalText = (max: number) => z.string().trim().max(max).optional().default("");

const itemSchema = z.object({
  productId: optionalText(40),
  name: z.string().trim().max(200),
  hsn: z.string().trim().max(8),
  quantity: z.number(),
  unit: optionalText(20),
  ratePaise: z.number().int(),
  discountPaise: z.number().int().default(0),
  gstRate: z.number(),
});

/** One schema for drafts and generation; generation additionally runs the shared GST rules. */
export const invoiceInputSchema = z.object({
  invoiceType: z.string().trim().min(1).max(40).default("Tax Invoice"),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter code").default("INR"),
  /** Optional per-invoice overrides of the company details from Organization settings. */
  seller: z
    .object({ name: optionalText(200), logo: z.string().max(300_000).optional().default(""), gstin: optionalText(15), state: optionalText(60), address: optionalText(500) })
    .optional(),
  issueDate: dateSchema,
  dueDate: dateSchema,
  paymentTerms: optionalText(40),
  buyer: z.object({
    customerId: optionalText(40),
    name: z.string().trim().max(200).default(""),
    email: z.union([z.literal(""), z.string().trim().email().max(180)]).default(""),
    phone: optionalText(32),
    gstin: z.string().trim().toUpperCase().max(15).default(""),
    billingAddress: optionalText(500),
    shippingAddress: optionalText(500),
    state: optionalText(60),
  }),
  placeOfSupply: optionalText(60),
  reverseCharge: z.boolean().default(false),
  items: z.array(itemSchema).max(200),
  shippingPaise: z.number().int().min(0).default(0),
  notes: optionalText(2000),
  terms: optionalText(2000),
  bankDetails: optionalText(1000),
  upiId: optionalText(120),
  signatory: optionalText(120),
  /** "generate" assigns the number and locks the invoice. */
  action: z.enum(["draft", "generate"]).default("draft"),
});

export function invoiceRuleErrors(input: InvoiceInput, sellerState?: string) {
  return validateInvoice({ ...input, sellerState });
}

export const recordPaymentSchema = z.object({
  amountPaise: z.number().int().positive(),
  date: dateSchema,
  method: optionalText(40),
  reference: optionalText(120),
});

export const cancelInvoiceSchema = z.object({ reason: optionalText(300) });

export const invoiceIdParamsSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{24}$/i, "Invalid id"),
});

export const listInvoicesQuerySchema = z.object({
  status: z.enum(invoiceStatuses).optional(),
  limit: z.coerce.number().int().positive().max(200).default(100),
});

export type InvoiceInput = z.infer<typeof invoiceInputSchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
