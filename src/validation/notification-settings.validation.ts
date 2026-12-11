import { z } from "zod";

export const emailSettingsSchema = z.object({
  smtpHost: z.string().trim().max(200).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpUser: z.string().trim().max(200).optional(),
  /** Blank/omitted means "keep the saved password" — see the service for why. */
  smtpPassword: z.string().max(500).optional(),
  smtpFrom: z.string().trim().max(200).optional(),
  isEnabled: z.boolean().optional(),
});
export type EmailSettingsBody = z.infer<typeof emailSettingsSchema>;

export const whatsappSettingsSchema = z.object({
  whatsappToken: z.string().max(1000).optional(),
  whatsappPhoneNumberId: z.string().trim().max(60).optional(),
  whatsappApiVersion: z.string().trim().max(20).optional(),
  whatsappDefaultTemplate: z.string().trim().max(120).optional(),
  whatsappDefaultLanguage: z.string().trim().max(10).optional(),
  whatsappDefaultCountryCode: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Country code must be 1-3 digits")
    .optional(),
  isEnabled: z.boolean().optional(),
});
export type WhatsAppSettingsBody = z.infer<typeof whatsappSettingsSchema>;
