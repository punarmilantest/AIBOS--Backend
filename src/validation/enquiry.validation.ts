import { z } from "zod";
import { enquiryFieldTypes } from "../models/enquiry-form.model.js";
import { leadStatuses } from "../models/lead.model.js";

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "Invalid id");
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optionalText = (max: number) => z.string().trim().max(max).optional();

/** Field names become form input names and metadata keys, so keep them tame. */
const fieldName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Use letters, numbers and underscores, starting with a letter");

export const enquiryFormFieldSchema = z.object({
  name: fieldName,
  label: z.string().trim().min(1).max(120),
  type: z.enum(enquiryFieldTypes).default("text"),
  required: z.boolean().default(false),
  // Empty entries are allowed so a linear scale can leave one end label blank.
  options: z.array(z.string().trim().max(120)).max(40).default([]),
  placeholder: optionalText(120),
  description: optionalText(300),
});

const imageUrl = z.union([z.literal(""), z.string().trim().url().max(1000).regex(/^https?:\/\//, "Use an http(s) image link")]).optional();

export const enquiryFormCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  headline: optionalText(200),
  description: optionalText(600),
  linkName: z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/, "Link name can use letters, numbers and hyphens only").optional(),
  logoUrl: imageUrl,
  bannerUrl: imageUrl,
  themeColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour")]).optional(),
  productIds: z.array(objectId).max(50).default([]),
  fields: z.array(enquiryFormFieldSchema).max(40).default([]),
  defaultAssignRole: optionalText(40),
  sourceLabel: optionalText(80),
  thankYouMessage: optionalText(400),
  isActive: z.boolean().default(true),
});

export const enquiryFormUpdateSchema = enquiryFormCreateSchema.partial();

export const enquiryFormIdParamsSchema = z.object({ id: objectId });
/** Same shape, but for a lead/follow-up id rather than a form id. */
export const enquiryIdParamsSchema = z.object({ id: objectId });
export const enquiryFormSlugParamsSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "Invalid form link"),
});

export const enquiryListQuerySchema = z.object({
  search: optionalText(120),
  status: z.enum(leadStatuses).optional(),
  formId: objectId.optional(),
  assignedRole: optionalText(40),
  ownerId: objectId.optional(),
  /** `unassigned` is the manager's real inbox: captured but not yet routed. */
  state: z.enum(["all", "unassigned", "assigned", "follow_up"]).default("all"),
  limit: z.coerce.number().int().positive().max(200).default(100),
});
export type EnquiryListQuery = z.infer<typeof enquiryListQuerySchema>;

export const enquiryAssignSchema = z
  .object({
    /** The accountable person. Falls back to the first of `userIds` when omitted. */
    ownerId: objectId.optional(),
    role: optionalText(40),
    userIds: z.array(objectId).max(50).default([]),
    note: optionalText(1000),
  })
  .refine((value) => Boolean(value.ownerId ?? value.role ?? value.userIds.length), {
    message: "Pick a team, a person, or both",
  });

export const enquiryMessageSchema = z
  .object({
    channels: z.array(z.enum(["email", "whatsapp"])).min(1),
    subject: optionalText(200),
    body: z.string().trim().min(1).max(4000),
    /** Meta template name; required for a first WhatsApp touch, ignored by email. */
    whatsappTemplate: optionalText(120),
  })
  .refine((value) => !value.channels.includes("email") || Boolean(value.subject), {
    message: "Email needs a subject",
    path: ["subject"],
  });

/** A salesperson can record what they learned after speaking to the customer. */
export const enquiryRequirementSchema = z.object({
  requirement: z.string().trim().min(1).max(2000),
});

export const enquiryFollowUpSchema = z.object({
  dueDate: dateKey,
  channel: z.string().trim().min(1).max(60).default("Call"),
  notes: optionalText(2000),
  ownerId: objectId.optional(),
  assignedRole: optionalText(40),
});

export const followUpForwardSchema = z
  .object({
    ownerId: objectId.optional(),
    assignedRole: optionalText(40),
    note: optionalText(1000),
  })
  .refine((value) => Boolean(value.ownerId ?? value.assignedRole), { message: "Pick a team or a person" });

export const crmLookupQuerySchema = z
  .object({
    phone: optionalText(32),
    email: z.string().trim().toLowerCase().email().max(180).optional(),
  })
  .refine((value) => Boolean(value.phone ?? value.email), { message: "Give a phone number or an email" });
export type CrmLookupQuery = z.infer<typeof crmLookupQuerySchema>;

// ---- Public submission (untrusted input from the open internet) ----------

export const publicEnquirySubmitSchema = z.object({
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().max(20).regex(/^[0-9+\-()\s]+$/, "Use digits only").refine((value) => { const digits = (value.match(/\d/g) ?? []).length; return digits >= 10 && digits <= 15; }, "Phone must contain 10 to 15 digits"),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(180)]).optional(),
  company: optionalText(180),
  productId: objectId.optional(),
  productName: optionalText(180),
  requirement: optionalText(2000),
  budget: optionalText(60),
  city: optionalText(120),
  /** Answers to the manager's custom fields, keyed by field name. */
  answers: z.record(z.string().max(40), z.string().trim().max(2000)).default({}),
  campaign: z
    .object({
      source: optionalText(80),
      medium: optionalText(80),
      campaign: optionalText(120),
      adId: optionalText(120),
    })
    .default({}),
  /** Hidden field; a human never fills it, a naive bot fills everything. */
  honeypot: z.string().max(200).optional(),
  /** Milliseconds the form was on screen. Instant submits are scripted, not typed. */
  elapsedMs: z.coerce.number().int().min(0).max(86_400_000).optional(),
});
export type PublicEnquirySubmitInput = z.infer<typeof publicEnquirySubmitSchema>;
