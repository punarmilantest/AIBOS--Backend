import { model, Schema, type HydratedDocument, type Types } from "mongoose";

/** What a manager can put on a public enquiry form beyond the always-present name/phone/email. */
/** Google-Forms style question types; "section" is a heading with no answer, "scale" is a 1–5 rating. */
export const enquiryFieldTypes = ["text", "textarea", "email", "tel", "number", "url", "select", "radio", "checkbox", "scale", "date", "time", "section"] as const;
export type EnquiryFieldType = (typeof enquiryFieldTypes)[number];

export type EnquiryFormField = {
  name: string;
  label: string;
  type: EnquiryFieldType;
  required: boolean;
  options: string[];
  placeholder?: string;
  /** Help text shown under the question (or the body of a section). */
  description?: string;
};

export type EnquiryForm = {
  organizationId?: Types.ObjectId;
  title: string;
  /**
   * The public path segment (`/f/<slug>`). Generated, not user-chosen, and long
   * enough that the form cannot be found by guessing — it is the only thing
   * standing between the open internet and a write into the CRM.
   */
  slug: string;
  headline: string;
  description: string;
  /** Readable first part of the link, e.g. "Diwali" in /Diwali/<slug>. Defaults to the title. */
  linkName?: string;
  logoUrl?: string;
  bannerUrl?: string;
  /** Accent colour of the public page, "#rrggbb". */
  themeColor?: string;
  /** Offered as the "which product are you asking about" dropdown; empty means free text only. */
  productIds: Types.ObjectId[];
  fields: EnquiryFormField[];
  /** Pre-selects the team an enquiry from this form should reach, before the manager routes it by hand. */
  defaultAssignRole?: string;
  /** Source label stamped onto every lead this form captures (e.g. "Facebook Ads"). */
  sourceLabel: string;
  thankYouMessage: string;
  isActive: boolean;
  submissionCount: number;
  lastSubmissionAt?: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type EnquiryFormDocument = HydratedDocument<EnquiryForm>;

const enquiryFormFieldSchema = new Schema<EnquiryFormField>(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 120 },
    type: { type: String, enum: enquiryFieldTypes, default: "text" },
    required: { type: Boolean, default: false },
    options: { type: [String], default: [] },
    placeholder: { type: String, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);

const enquiryFormSchema = new Schema<EnquiryForm>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, unique: true, trim: true, maxlength: 64, index: true },
    headline: { type: String, trim: true, maxlength: 200, default: "Tell us what you need" },
    description: { type: String, trim: true, maxlength: 600, default: "" },
    linkName: { type: String, trim: true, maxlength: 60 },
    logoUrl: { type: String, trim: true, maxlength: 1000 },
    bannerUrl: { type: String, trim: true, maxlength: 1000 },
    themeColor: { type: String, trim: true, maxlength: 7 },
    productIds: { type: [{ type: Schema.Types.ObjectId, ref: "Product" }], default: [] },
    fields: { type: [enquiryFormFieldSchema], default: [] },
    defaultAssignRole: { type: String, trim: true, maxlength: 40 },
    sourceLabel: { type: String, trim: true, maxlength: 80, default: "Ads" },
    thankYouMessage: {
      type: String,
      trim: true,
      maxlength: 400,
      default: "Thanks! Your enquiry has reached our team — we will contact you shortly.",
    },
    isActive: { type: Boolean, default: true, index: true },
    submissionCount: { type: Number, min: 0, default: 0 },
    lastSubmissionAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, versionKey: false },
);

enquiryFormSchema.index({ organizationId: 1, isActive: 1, createdAt: -1 });

export const EnquiryFormModel = model("EnquiryForm", enquiryFormSchema);
