import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";
import { notificationProviderConfigRepository } from "../repositories/notification-provider-config.repository.js";
import { decryptSecret } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";

export type EmailPayload = {
  to: string;
  subject: string;
  text: string;
  /** Optional rich body; `text` stays the fallback for clients that refuse HTML. */
  html?: string;
  /** So a customer replying to a CRM message reaches the salesperson, not the no-reply box. */
  replyTo?: string;
};

export type EmailSendResult = {
  sent: boolean;
  error?: string;
};

type SmtpConfig = { host: string; port: number; user?: string; password?: string; from: string };

/**
 * SMTP settings an admin saved from the Admin app win over `.env`, so the
 * server's file never needs editing for day-to-day credential changes. Falls
 * back to `.env` when nothing is saved in the database (or it is disabled),
 * so an ops-managed deployment that only sets environment variables keeps
 * working exactly as before.
 */
async function resolveSmtpConfig(): Promise<SmtpConfig | null> {
  const saved = await notificationProviderConfigRepository.findByChannelWithSecrets("email").catch((error) => {
    logger.error(error, "Failed to read saved email settings; falling back to environment configuration");
    return null;
  });

  if (saved?.isEnabled && saved.smtpHost) {
    return {
      host: saved.smtpHost,
      port: saved.smtpPort ?? 587,
      user: saved.smtpUser,
      password: saved.smtpPassword ? decryptSecret(saved.smtpPassword) : undefined,
      from: saved.smtpFrom || env.SMTP_FROM,
    };
  }

  if (!env.SMTP_HOST) return null;
  return { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, password: env.SMTP_PASSWORD, from: env.SMTP_FROM };
}

export class EmailService {
  /**
   * Not cached across calls: email volume here is password resets and CRM
   * messages, not bulk transactional traffic, and re-resolving config on
   * every send means a credential an admin just saved takes effect
   * immediately instead of waiting for a cache to expire or the process to
   * restart.
   */
  private buildTransporter(config: SmtpConfig): Transporter {
    return nodemailer.createTransport({
      host: config.host,
      port: config.port,
      auth: config.user ? { user: config.user, pass: config.password } : undefined,
    });
  }

  async send(payload: EmailPayload): Promise<boolean> {
    return (await this.sendResult(payload)).sent;
  }

  /** Same send, but hands back why it failed so a CRM user sees a real reason. */
  async sendResult(payload: EmailPayload): Promise<EmailSendResult> {
    const config = await resolveSmtpConfig();

    if (!config) {
      logger.info(`[email:dev-fallback] would send to ${payload.to}: ${payload.subject}`);
      return { sent: false, error: "SMTP is not configured on this server" };
    }

    try {
      await this.buildTransporter(config).sendMail({
        from: config.from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        replyTo: payload.replyTo,
      });
      return { sent: true };
    } catch (error) {
      logger.error(error, `Failed to send email to ${payload.to}`);
      return { sent: false, error: error instanceof Error ? error.message : "Email delivery failed" };
    }
  }

  async isConfigured() {
    return Boolean(await resolveSmtpConfig());
  }
}

export const emailService = new EmailService();
