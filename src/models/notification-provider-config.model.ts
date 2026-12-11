import { model, Schema, type HydratedDocument } from "mongoose";

/**
 * Lets an admin set outbound-messaging credentials (SMTP, WhatsApp) from the
 * Admin app instead of SSHing into the server and editing `.env`. One
 * document per channel. Secrets are encrypted at rest and never selected by
 * default — `email.service.ts`/`whatsapp.service.ts` explicitly request them
 * with `.select("+...")` only when about to send.
 *
 * `.env` values still work and act as the fallback when no DB config (or an
 * incomplete one) exists, so an ops-managed deployment is unaffected.
 */
export const notificationChannelsManaged = ["email", "whatsapp"] as const;
export type NotificationChannelManaged = (typeof notificationChannelsManaged)[number];

export type NotificationProviderConfig = {
  channel: NotificationChannelManaged;
  isEnabled: boolean;

  // Email (SMTP)
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPassword?: string;
  smtpFrom?: string;

  // WhatsApp (Meta Cloud API)
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  whatsappApiVersion?: string;
  whatsappDefaultTemplate?: string;
  whatsappDefaultLanguage?: string;
  whatsappDefaultCountryCode?: string;
  whatsappConnectionMode?: "api" | "qr" | "none";
  whatsappQrPhone?: string;

  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type NotificationProviderConfigDocument = HydratedDocument<NotificationProviderConfig>;

const notificationProviderConfigSchema = new Schema<NotificationProviderConfig>(
  {
    channel: { type: String, enum: notificationChannelsManaged, unique: true, required: true },
    isEnabled: { type: Boolean, default: false },

    smtpHost: { type: String, trim: true, maxlength: 200 },
    smtpPort: { type: Number, min: 1, max: 65535 },
    smtpUser: { type: String, trim: true, maxlength: 200 },
    smtpPassword: { type: String, select: false },
    smtpFrom: { type: String, trim: true, maxlength: 200 },

    whatsappToken: { type: String, select: false },
    whatsappPhoneNumberId: { type: String, trim: true, maxlength: 60 },
    whatsappApiVersion: { type: String, trim: true, maxlength: 20 },
    whatsappDefaultTemplate: { type: String, trim: true, maxlength: 120 },
    whatsappDefaultLanguage: { type: String, trim: true, maxlength: 10 },
    whatsappDefaultCountryCode: { type: String, trim: true, maxlength: 3 },
    whatsappConnectionMode: { type: String, enum: ["api", "qr", "none"] },
    whatsappQrPhone: { type: String, trim: true, maxlength: 30 },

    updatedBy: { type: String },
  },
  { timestamps: true, versionKey: false },
);

export const NotificationProviderConfigModel = model("NotificationProviderConfig", notificationProviderConfigSchema);
