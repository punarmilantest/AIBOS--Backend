import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { env } from "../config/env.js";
import { notificationProviderConfigRepository } from "../repositories/notification-provider-config.repository.js";
import { AppError } from "../utils/app-error.js";
import { logger } from "../utils/logger.js";
import { withWhatsAppConnectionLock } from "./whatsapp-connection-lock.js";

type Socket = ReturnType<typeof makeWASocket>;
type QrState = "disconnected" | "connecting" | "qr" | "connected";

export async function clearWhatsAppQrAuthDirectory(authDir: string) {
  if (authDir === path.parse(authDir).root || authDir === process.cwd()) {
    throw new AppError("WHATSAPP_QR_AUTH_DIR must name a dedicated session directory", 500);
  }
  // A production deployment mounts this directory as a Docker volume.
  // Removing the mount point fails with EBUSY; clear only its contents.
  await mkdir(authDir, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(authDir)) {
    await rm(path.join(authDir, entry), { recursive: true, force: true });
  }
}

class WhatsAppQrService {
  private socket: Socket | null = null;
  private state: QrState = "disconnected";
  private qrDataUrl: string | null = null;
  private phone: string | null = null;
  private selectedQr = false;
  private generation = 0;
  private starting: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly authDir = path.resolve(env.WHATSAPP_QR_AUTH_DIR);

  private async deleteAuthDir() {
    await clearWhatsAppQrAuthDirectory(this.authDir);
  }

  async restore() {
    const config = await notificationProviderConfigRepository.findByChannel("whatsapp");
    if (config?.whatsappConnectionMode === "qr") {
      this.selectedQr = true;
      await this.connect().catch((error) => logger.error(error, "WhatsApp QR restore failed"));
    }
  }

  async status() {
    const config = await notificationProviderConfigRepository.findByChannel("whatsapp").catch((error) => {
      logger.error(error, "Could not read WhatsApp connection mode");
      return null;
    });
    const mode = config?.whatsappConnectionMode === "qr" || this.selectedQr ? "qr" : config?.isEnabled ? "api" : "none";
    return {
      mode,
      state: mode === "qr" ? this.state : mode === "api" ? "connected" : "disconnected",
      qrDataUrl: mode === "qr" ? this.qrDataUrl : null,
      phone: mode === "qr" ? this.phone ?? config?.whatsappQrPhone ?? null : null,
    };
  }

  async start() {
    return withWhatsAppConnectionLock(async () => {
    const config = await notificationProviderConfigRepository.findByChannel("whatsapp");
    if (config?.isEnabled && config.whatsappConnectionMode !== "qr") {
      throw new AppError("Turn off the WhatsApp API connection before linking by QR", 409);
    }
    if (config?.whatsappConnectionMode !== "qr") {
      await this.deleteAuthDir();
      await notificationProviderConfigRepository.upsert("whatsapp", {
        isEnabled: false,
        whatsappConnectionMode: "qr",
        whatsappQrPhone: "",
      });
    }
    this.selectedQr = true;
    await this.connect();
    return this.status();
    });
  }

  async disconnect() {
    return withWhatsAppConnectionLock(async () => {
    const config = await notificationProviderConfigRepository.findByChannel("whatsapp");
    if (config?.whatsappConnectionMode !== "qr" && !this.selectedQr) return this.status();

    this.generation++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    this.state = "disconnected";
    this.qrDataUrl = null;
    this.phone = null;
    if (socket) {
      await socket.logout().catch(() => socket.end(undefined));
    }
    await notificationProviderConfigRepository.upsert("whatsapp", {
      whatsappConnectionMode: "none",
      whatsappQrPhone: "",
      isEnabled: false,
    });
    this.selectedQr = false;
    await this.deleteAuthDir();
    return this.status();
    });
  }

  async send(to: string, body: string) {
    if (this.state !== "connected" || !this.socket) {
      return { sent: false, error: "WhatsApp QR connection is offline" };
    }
    try {
      const digits = to.replace(/\D/g, "");
      if (digits.length < 8) return { sent: false, error: "That phone number is not a valid WhatsApp number" };
      const config = await notificationProviderConfigRepository.findByChannel("whatsapp");
      const countryCode = config?.whatsappDefaultCountryCode || env.WHATSAPP_DEFAULT_COUNTRY_CODE;
      const jid = `${digits.length === 10 ? `${countryCode}${digits}` : digits}@s.whatsapp.net`;
      const result = await this.socket.sendMessage(jid, { text: body });
      return { sent: true, messageId: result?.key.id ?? undefined };
    } catch (error) {
      logger.error(error, "WhatsApp QR send failed");
      return { sent: false, error: error instanceof Error ? error.message : "WhatsApp QR send failed" };
    }
  }

  private async connect() {
    if (this.socket || this.starting) {
      if (this.starting) await this.starting;
      return;
    }
    const generation = ++this.generation;
    this.state = "connecting";
    this.qrDataUrl = null;
    this.starting = (async () => {
      await mkdir(this.authDir, { recursive: true, mode: 0o700 });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      if (generation !== this.generation) return;
      const socket = makeWASocket({ auth: state, printQRInTerminal: false, markOnlineOnConnect: false });
      this.socket = socket;
      socket.ev.on("creds.update", saveCreds);
      socket.ev.on("connection.update", (update) => {
        if (generation !== this.generation) return;
        if (update.qr) {
          void QRCode.toDataURL(update.qr, { margin: 2, width: 280 }).then((dataUrl) => {
            if (generation === this.generation) {
              this.qrDataUrl = dataUrl;
              this.state = "qr";
            }
          }).catch((error) => logger.error(error, "Could not render WhatsApp QR"));
        }
        if (update.connection === "open") {
          this.state = "connected";
          this.qrDataUrl = null;
          this.phone = socket.user?.id.split(":")[0].split("@")[0] ?? null;
          void notificationProviderConfigRepository.upsert("whatsapp", { whatsappQrPhone: this.phone ?? "" });
        }
        if (update.connection === "close") {
          this.socket = null;
          this.qrDataUrl = null;
          this.state = "connecting";
          const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          if (code === DisconnectReason.loggedOut) {
            this.state = "disconnected";
            this.phone = null;
            this.selectedQr = false;
            void notificationProviderConfigRepository.upsert("whatsapp", {
              whatsappConnectionMode: "none",
              whatsappQrPhone: "",
              isEnabled: false,
            }).then(() => this.deleteAuthDir()).catch((error) => logger.error(error));
            return;
          }
          this.retryTimer = setTimeout(() => {
            if (generation === this.generation) void this.connect().catch((error) => logger.error(error, "WhatsApp QR reconnect failed"));
          }, code === DisconnectReason.restartRequired ? 500 : 3_000);
        }
      });
    })();
    try {
      await this.starting;
    } catch (error) {
      this.state = "disconnected";
      throw error;
    } finally {
      this.starting = null;
    }
  }
}

export const whatsappQrService = new WhatsAppQrService();
