import { notificationChannelsManaged, type NotificationChannelManaged } from "../models/notification-provider-config.model.js";
import { notificationProviderConfigRepository } from "../repositories/notification-provider-config.repository.js";
import { AppError } from "../utils/app-error.js";
import { encryptSecret } from "../utils/crypto.js";
import { withWhatsAppConnectionLock } from "./whatsapp-connection-lock.js";

export type EmailSettingsInput = {
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPassword?: string;
  smtpFrom?: string;
  isEnabled?: boolean;
};

export type WhatsAppSettingsInput = {
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  whatsappApiVersion?: string;
  whatsappDefaultTemplate?: string;
  whatsappDefaultLanguage?: string;
  whatsappDefaultCountryCode?: string;
  isEnabled?: boolean;
};

/**
 * Lets an admin point the server's outbound email and WhatsApp at real
 * credentials from the Admin app, instead of SSHing into the VPS to edit
 * `.env`. Never returns a stored secret to the client — only whether one is
 * saved — the same masking the OAuth provider-config screen already uses.
 */
export class NotificationSettingsService {
  async list() {
    const configs = await Promise.all(notificationChannelsManaged.map((channel) => notificationProviderConfigRepository.findByChannelWithSecrets(channel)));
    const byChannel = new Map(notificationChannelsManaged.map((channel, index) => [channel, configs[index]]));

    const email = byChannel.get("email");
    const whatsapp = byChannel.get("whatsapp");

    return {
      email: {
        isEnabled: email?.isEnabled ?? false,
        isConfigured: Boolean(email?.smtpHost && email?.smtpPassword),
        smtpHost: email?.smtpHost ?? "",
        smtpPort: email?.smtpPort ?? 587,
        smtpUser: email?.smtpUser ?? "",
        smtpFrom: email?.smtpFrom ?? "",
        hasPassword: Boolean(email?.smtpPassword),
        updatedAt: email?.updatedAt,
      },
      whatsapp: {
        isEnabled: whatsapp?.isEnabled ?? false,
        isConfigured: Boolean(whatsapp?.whatsappToken && whatsapp?.whatsappPhoneNumberId),
        whatsappPhoneNumberId: whatsapp?.whatsappPhoneNumberId ?? "",
        whatsappApiVersion: whatsapp?.whatsappApiVersion ?? "v21.0",
        whatsappDefaultTemplate: whatsapp?.whatsappDefaultTemplate ?? "",
        whatsappDefaultLanguage: whatsapp?.whatsappDefaultLanguage ?? "en",
        whatsappDefaultCountryCode: whatsapp?.whatsappDefaultCountryCode ?? "91",
        hasToken: Boolean(whatsapp?.whatsappToken),
        updatedAt: whatsapp?.updatedAt,
      },
    };
  }

  async updateEmail(input: EmailSettingsInput, userId?: string) {
    const data: Record<string, unknown> = { updatedBy: userId };
    if (typeof input.smtpHost === "string") data.smtpHost = input.smtpHost.trim();
    if (typeof input.smtpPort === "number") data.smtpPort = input.smtpPort;
    if (typeof input.smtpUser === "string") data.smtpUser = input.smtpUser.trim();
    if (typeof input.smtpFrom === "string") data.smtpFrom = input.smtpFrom.trim();
    // A blank password field means "leave the saved one alone" — the UI never
    // shows the real value back, so it cannot round-trip an edited field.
    if (input.smtpPassword?.trim()) data.smtpPassword = encryptSecret(input.smtpPassword.trim());
    if (typeof input.isEnabled === "boolean") data.isEnabled = input.isEnabled;

    if (data.isEnabled === true) {
      const existing = await notificationProviderConfigRepository.findByChannelWithSecrets("email");
      const host = (data.smtpHost as string | undefined) ?? existing?.smtpHost;
      const hasPassword = Boolean(data.smtpPassword ?? existing?.smtpPassword);
      if (!host || !hasPassword) {
        throw new AppError("Set an SMTP host and password before enabling email", 422);
      }
    }

    await notificationProviderConfigRepository.upsert("email", data);
    return (await this.list()).email;
  }

  async updateWhatsApp(input: WhatsAppSettingsInput, userId?: string) {
    return withWhatsAppConnectionLock(async () => {
    const data: Record<string, unknown> = { updatedBy: userId };
    if (typeof input.whatsappPhoneNumberId === "string") data.whatsappPhoneNumberId = input.whatsappPhoneNumberId.trim();
    if (typeof input.whatsappApiVersion === "string") data.whatsappApiVersion = input.whatsappApiVersion.trim();
    if (typeof input.whatsappDefaultTemplate === "string") data.whatsappDefaultTemplate = input.whatsappDefaultTemplate.trim();
    if (typeof input.whatsappDefaultLanguage === "string") data.whatsappDefaultLanguage = input.whatsappDefaultLanguage.trim();
    if (typeof input.whatsappDefaultCountryCode === "string") data.whatsappDefaultCountryCode = input.whatsappDefaultCountryCode.trim();
    if (input.whatsappToken?.trim()) data.whatsappToken = encryptSecret(input.whatsappToken.trim());
    if (typeof input.isEnabled === "boolean") data.isEnabled = input.isEnabled;

    if (data.isEnabled === true) {
      const existing = await notificationProviderConfigRepository.findByChannelWithSecrets("whatsapp");
      if (existing?.whatsappConnectionMode === "qr") {
        throw new AppError("Disconnect the WhatsApp QR session before enabling the API connection", 409);
      }
      const phoneNumberId = (data.whatsappPhoneNumberId as string | undefined) ?? existing?.whatsappPhoneNumberId;
      const hasToken = Boolean(data.whatsappToken ?? existing?.whatsappToken);
      if (!phoneNumberId || !hasToken) {
        throw new AppError("Set a phone number ID and access token before enabling WhatsApp", 422);
      }
      data.whatsappConnectionMode = "api";
    }

    if (data.isEnabled === false) {
      const existing = await notificationProviderConfigRepository.findByChannel("whatsapp");
      if (existing?.whatsappConnectionMode !== "qr") data.whatsappConnectionMode = "none";
    }

    await notificationProviderConfigRepository.upsert("whatsapp", data);
    return (await this.list()).whatsapp;
    });
  }

  /** Narrow helper the route validation uses to reject an unknown `:channel`. */
  static isManagedChannel(value: string): value is NotificationChannelManaged {
    return (notificationChannelsManaged as readonly string[]).includes(value);
  }
}

export const notificationSettingsService = new NotificationSettingsService();
