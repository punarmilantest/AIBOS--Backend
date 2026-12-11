import { model, Schema, type HydratedDocument, type Types } from "mongoose";

export const crmMessageChannels = ["email", "whatsapp"] as const;
export type CrmMessageChannel = (typeof crmMessageChannels)[number];

export const crmMessageStatuses = ["sent", "failed"] as const;
export type CrmMessageStatus = (typeof crmMessageStatuses)[number];

/**
 * An outbound message to a customer, kept so the lead timeline can show what
 * was actually said and by whom — a follow-up nobody can audit is a rumour.
 */
export type CrmMessage = {
  organizationId?: Types.ObjectId;
  leadId: Types.ObjectId;
  channel: CrmMessageChannel;
  to: string;
  subject?: string;
  body: string;
  /** Meta template used, when the WhatsApp message went out as a template. */
  template?: string;
  status: CrmMessageStatus;
  error?: string;
  providerMessageId?: string;
  sentBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type CrmMessageDocument = HydratedDocument<CrmMessage>;

const crmMessageSchema = new Schema<CrmMessage>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", index: true },
    leadId: { type: Schema.Types.ObjectId, ref: "Lead", required: true, index: true },
    channel: { type: String, enum: crmMessageChannels, required: true, index: true },
    to: { type: String, required: true, trim: true, maxlength: 200 },
    subject: { type: String, trim: true, maxlength: 200 },
    body: { type: String, required: true, maxlength: 4000 },
    template: { type: String, trim: true, maxlength: 120 },
    status: { type: String, enum: crmMessageStatuses, required: true, index: true },
    error: { type: String, trim: true, maxlength: 400 },
    providerMessageId: { type: String, trim: true, maxlength: 200 },
    sentBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, versionKey: false },
);

crmMessageSchema.index({ leadId: 1, createdAt: -1 });

export const CrmMessageModel = model("CrmMessage", crmMessageSchema);
