import { env } from "../config/env.js";
import { notificationProviderConfigRepository } from "../repositories/notification-provider-config.repository.js";
import { decryptSecret } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { whatsappQrService } from "./whatsapp-qr.service.js";

export type WhatsAppPayload = {
  to?: string;
  body: string;
  /**
   * Meta template name. Required for the first message to a number that has
   * not written in during the last 24 hours — see `sendResult` notes below.
   */
  template?: string;
  /** Positional `{{1}}`, `{{2}}` … values for the template body. */
  templateParams?: string[];
  languageCode?: string;
};

export type WhatsAppSendResult = {
  sent: boolean;
  /** Set when the provider refused, so the caller can show the real reason. */
  error?: string;
  messageId?: string;
};

type WhatsAppConfig = {
  token: string;
  phoneNumberId: string;
  apiVersion: string;
  defaultTemplate?: string;
  defaultLanguage: string;
  defaultCountryCode: string;
};

/**
 * Credentials an admin saved from the Admin app win over `.env`, mirroring
 * `email.service.ts`. Falls back to `.env` so an ops-managed deployment keeps
 * working unchanged.
 */
async function resolveWhatsAppConfig(): Promise<WhatsAppConfig | null> {
  const saved = await notificationProviderConfigRepository.findByChannelWithSecrets("whatsapp").catch((error) => {
    logger.error(error, "Failed to read saved WhatsApp settings; falling back to environment configuration");
    return null;
  });

  if (saved?.whatsappConnectionMode === "qr") return null;

  if (saved?.isEnabled && saved.whatsappToken && saved.whatsappPhoneNumberId) {
    return {
      token: decryptSecret(saved.whatsappToken),
      phoneNumberId: saved.whatsappPhoneNumberId,
      apiVersion: saved.whatsappApiVersion || "v21.0",
      defaultTemplate: saved.whatsappDefaultTemplate,
      defaultLanguage: saved.whatsappDefaultLanguage || "en",
      defaultCountryCode: saved.whatsappDefaultCountryCode || "91",
    };
  }

  if (env.WHATSAPP_PROVIDER !== "meta" || !env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return null;
  return {
    token: env.WHATSAPP_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    apiVersion: env.WHATSAPP_API_VERSION,
    defaultTemplate: env.WHATSAPP_DEFAULT_TEMPLATE,
    defaultLanguage: env.WHATSAPP_DEFAULT_LANGUAGE,
    defaultCountryCode: env.WHATSAPP_DEFAULT_COUNTRY_CODE,
  };
}

/** Meta wants digits only, with country code and no `+`, spaces or dashes. */
function normalizePhone(value: string, defaultCountryCode: string) {
  const digits = value.replace(/[^\d]/g, "");
  return digits.length === 10 ? `${defaultCountryCode}${digits}` : digits;
}

/**
 * WhatsApp delivery through Meta's Cloud API.
 *
 * The hard constraint to know: outside a 24-hour window opened by the customer
 * messaging first, Meta only accepts a pre-approved *template* message. A plain
 * text body to a cold number is rejected by the API, not by this code. So a
 * first touch must pass `template` (or set a default template), and free text
 * only works as a reply inside an open conversation.
 */
export class WhatsAppService {
  /** Lets the UI explain why the WhatsApp option is unavailable instead of failing silently. */
  async status() {
    const qr = await whatsappQrService.status();
    if (qr.mode === "qr") {
      return {
        provider: "qr",
        configured: qr.state === "connected",
        defaultTemplate: undefined,
        reason: qr.state === "connected" ? undefined : "WhatsApp QR connection is offline",
      };
    }
    const config = await resolveWhatsAppConfig();
    const saved = await notificationProviderConfigRepository.findByChannel("whatsapp");
    return {
      provider: config ? "meta" : env.WHATSAPP_PROVIDER,
      configured: Boolean(config),
      defaultTemplate: config?.defaultTemplate,
      reason: config
        ? undefined
        : env.WHATSAPP_PROVIDER === "disabled" && !saved?.isEnabled
          ? "WhatsApp is not configured"
          : "WhatsApp token and phone number ID are not set",
    };
  }

  async send(payload: WhatsAppPayload): Promise<boolean> {
    return (await this.sendResult(payload)).sent;
  }

  async sendResult(payload: WhatsAppPayload): Promise<WhatsAppSendResult> {
    if (!payload.to) {
      return { sent: false, error: "No WhatsApp number on this contact" };
    }

    const qr = await whatsappQrService.status();
    if (qr.mode === "qr") return whatsappQrService.send(payload.to, payload.body);

    const config = await resolveWhatsAppConfig();
    if (!config) {
      logger.info("[whatsapp:not-configured] message was not sent");
      return { sent: false, error: (await this.status()).reason };
    }

    const to = normalizePhone(payload.to, config.defaultCountryCode);
    if (to.length < 8) {
      return { sent: false, error: "That phone number is not a valid WhatsApp number" };
    }

    const template = payload.template ?? config.defaultTemplate;
    const body = template
      ? {
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: template,
            language: { code: payload.languageCode ?? config.defaultLanguage },
            components: payload.templateParams?.length
              ? [{ type: "body", parameters: payload.templateParams.map((text) => ({ type: "text", text })) }]
              : undefined,
          },
        }
      : { messaging_product: "whatsapp", to, type: "text", text: { preview_url: false, body: payload.body } };

    const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await response.json().catch(() => null)) as
        | { messages?: { id?: string }[]; error?: { message?: string } }
        | null;

      if (!response.ok) {
        const error = json?.error?.message ?? `WhatsApp API returned ${response.status}`;
        logger.error({ status: response.status, error }, `WhatsApp send to ${to} failed`);
        return { sent: false, error };
      }

      return { sent: true, messageId: json?.messages?.[0]?.id };
    } catch (error) {
      logger.error(error, `WhatsApp send to ${to} failed`);
      return { sent: false, error: error instanceof Error ? error.message : "WhatsApp request failed" };
    }
  }
}

export const whatsappService = new WhatsAppService();
