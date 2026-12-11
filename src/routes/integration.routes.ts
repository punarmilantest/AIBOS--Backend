import { Router } from "express";
import { integrationController } from "../controllers/integration.controller.js";
import { route } from "../middleware/async-handler.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requirePermission } from "../middleware/rbac.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { notificationSettingsService } from "../services/notification-settings.service.js";
import { whatsappQrService } from "../services/whatsapp-qr.service.js";
import { jsonController } from "../utils/controller.js";
import {
  connectQuerySchema,
  integrationKeyParamsSchema,
  oauthCallbackQuerySchema,
  providerFamilyParamsSchema,
  updateIntegrationSettingsSchema,
  updateProviderConfigSchema,
} from "../validation/integration.validation.js";
import { emailSettingsSchema, whatsappSettingsSchema } from "../validation/notification-settings.validation.js";

export const integrationRoutes = Router();

// Public: the browser lands here directly from the provider's OAuth redirect with no
// Authorization header available. The signed, short-lived `state` token (minted by
// getConnectUrl, embedding the requesting user's id) is the authorization proof instead.
integrationRoutes.get(
  "/oauth/callback",
  ...route(validate({ query: oauthCallbackQuerySchema }), integrationController.oauthCallback),
);

integrationRoutes.use(authenticate, requirePermission("integration.manage"));

integrationRoutes.get("/", ...route(integrationController.list));

integrationRoutes.get(
  "/admin/providers",
  ...route(integrationController.listProviderConfigs),
);
integrationRoutes.patch(
  "/admin/providers/:family",
  ...route(validate({ params: providerFamilyParamsSchema, body: updateProviderConfigSchema }), integrationController.updateProviderConfig),
);

// Lets an admin point outbound email/WhatsApp at real credentials from this
// tab instead of editing the server's `.env` over SSH. See
// notification-settings.service.ts for why secrets are never echoed back.
integrationRoutes.get(
  "/admin/notifications",
  ...route(jsonController(200, "Notification settings fetched successfully", () => notificationSettingsService.list())),
);
integrationRoutes.patch(
  "/admin/notifications/email",
  ...route(
    validate({ body: emailSettingsSchema }),
    jsonController(200, "Email settings updated successfully", ({ req }) => notificationSettingsService.updateEmail(req.body, req.user?.id)),
  ),
);
integrationRoutes.patch(
  "/admin/notifications/whatsapp",
  ...route(
    validate({ body: whatsappSettingsSchema }),
    jsonController(200, "WhatsApp settings updated successfully", ({ req }) => notificationSettingsService.updateWhatsApp(req.body, req.user?.id)),
  ),
);
integrationRoutes.get(
  "/admin/notifications/whatsapp/qr",
  ...route(jsonController(200, "WhatsApp connection status fetched", () => whatsappQrService.status())),
);
integrationRoutes.post(
  "/admin/notifications/whatsapp/qr",
  ...route(jsonController(200, "WhatsApp QR connection started", () => whatsappQrService.start())),
);
integrationRoutes.delete(
  "/admin/notifications/whatsapp/qr",
  ...route(jsonController(200, "WhatsApp QR connection disconnected", () => whatsappQrService.disconnect())),
);

integrationRoutes.get(
  "/:key/connect",
  ...route(validate({ params: integrationKeyParamsSchema, query: connectQuerySchema }), integrationController.getConnectUrl),
);
integrationRoutes.post(
  "/:key/disconnect",
  ...route(validate({ params: integrationKeyParamsSchema }), integrationController.disconnect),
);
integrationRoutes.post(
  "/:key/test",
  ...route(validate({ params: integrationKeyParamsSchema }), integrationController.testConnection),
);
integrationRoutes.post(
  "/:key/sync",
  ...route(validate({ params: integrationKeyParamsSchema }), integrationController.sync),
);
integrationRoutes.patch(
  "/:key/settings",
  ...route(validate({ params: integrationKeyParamsSchema, body: updateIntegrationSettingsSchema }), integrationController.updateSettings),
);
integrationRoutes.get(
  "/:key/logs",
  ...route(validate({ params: integrationKeyParamsSchema }), integrationController.getLogs),
);
