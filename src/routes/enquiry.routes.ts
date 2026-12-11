import { Router } from "express";
import { route } from "../middleware/async-handler.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requirePermission } from "../middleware/rbac.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { enquiryFormService } from "../services/enquiry-form.service.js";
import { enquiryService } from "../services/enquiry.service.js";
import { jsonController } from "../utils/controller.js";
import {
  crmLookupQuerySchema,
  enquiryAssignSchema,
  enquiryFollowUpSchema,
  enquiryFormCreateSchema,
  enquiryFormIdParamsSchema,
  enquiryFormUpdateSchema,
  enquiryIdParamsSchema,
  enquiryListQuerySchema,
  enquiryMessageSchema,
  enquiryRequirementSchema,
  followUpForwardSchema,
} from "../validation/enquiry.validation.js";
import type { EnquiryListQuery } from "../validation/enquiry.validation.js";

export const enquiryRoutes = Router();

enquiryRoutes.use(authenticate);

// ---- The enquiry inbox ---------------------------------------------------

enquiryRoutes.get(
  "/",
  ...route(
    requirePermission("enquiry.view"),
    validate({ query: enquiryListQuerySchema }),
    jsonController(200, "Enquiries fetched successfully", ({ req }) => enquiryService.list(req.query as unknown as EnquiryListQuery, req.user?.id, req.user?.role)),
  ),
);

enquiryRoutes.get(
  "/stats",
  ...route(
    requirePermission("enquiry.view"),
    jsonController(200, "Enquiry stats fetched successfully", ({ req }) => enquiryService.stats(req.user?.id, req.user?.role)),
  ),
);

/** Which outbound channels this server can actually use right now. */
enquiryRoutes.get(
  "/channels",
  ...route(
    requirePermission("enquiry.message"),
    jsonController(200, "Channel status fetched successfully", () => enquiryService.channelStatus()),
  ),
);

/** Panel-only customer autofill. Never mounted on the public router. */
enquiryRoutes.get(
  "/lookup",
  ...route(
    requirePermission("customer.view"),
    validate({ query: crmLookupQuerySchema }),
    jsonController(200, "Lookup completed successfully", ({ req }) => enquiryService.lookup(req.query as never)),
  ),
);

// ---- Forms (manager only) ------------------------------------------------

enquiryRoutes.get(
  "/forms",
  ...route(
    requirePermission("enquiry_form.manage"),
    jsonController(200, "Enquiry forms fetched successfully", ({ req }) => enquiryFormService.list(req)),
  ),
);

enquiryRoutes.get(
  "/forms/stats",
  ...route(
    requirePermission("enquiry_form.manage"),
    jsonController(200, "Enquiry form stats fetched successfully", () => enquiryFormService.stats()),
  ),
);

enquiryRoutes.get(
  "/forms/products",
  ...route(
    requirePermission("enquiry_form.manage"),
    jsonController(200, "Selectable products fetched successfully", () => enquiryFormService.selectableProducts()),
  ),
);

enquiryRoutes.post(
  "/forms",
  ...route(
    requirePermission("enquiry_form.manage"),
    validate({ body: enquiryFormCreateSchema }),
    jsonController(201, "Enquiry form created successfully", ({ req }) => enquiryFormService.create(req.body, req.user?.id, req)),
  ),
);

enquiryRoutes.get(
  "/forms/:id",
  ...route(
    requirePermission("enquiry_form.manage"),
    validate({ params: enquiryFormIdParamsSchema }),
    jsonController(200, "Enquiry form fetched successfully", ({ req }) => enquiryFormService.getById(req.params.id, req)),
  ),
);

enquiryRoutes.patch(
  "/forms/:id",
  ...route(
    requirePermission("enquiry_form.manage"),
    validate({ params: enquiryFormIdParamsSchema, body: enquiryFormUpdateSchema }),
    jsonController(200, "Enquiry form updated successfully", ({ req }) => enquiryFormService.update(req.params.id, req.body, req)),
  ),
);

enquiryRoutes.post(
  "/forms/:id/regenerate-link",
  ...route(
    requirePermission("enquiry_form.manage"),
    validate({ params: enquiryFormIdParamsSchema }),
    jsonController(200, "Enquiry form link regenerated successfully", ({ req }) => enquiryFormService.regenerateLink(req.params.id, req)),
  ),
);

enquiryRoutes.delete(
  "/forms/:id",
  ...route(
    requirePermission("enquiry_form.manage"),
    validate({ params: enquiryFormIdParamsSchema }),
    jsonController(200, "Enquiry form deleted successfully", ({ req }) => enquiryFormService.delete(req.params.id)),
  ),
);

// ---- One enquiry ---------------------------------------------------------
// Registered after /forms and /lookup so those literals are not swallowed by /:id.

enquiryRoutes.get(
  "/:id",
  ...route(
    requirePermission("enquiry.view"),
    validate({ params: enquiryIdParamsSchema }),
    jsonController(200, "Enquiry fetched successfully", ({ req }) => enquiryService.getById(req.params.id, req.user?.id, req.user?.role)),
  ),
);

enquiryRoutes.post(
  "/:id/assign",
  ...route(
    requirePermission("enquiry.assign"),
    validate({ params: enquiryIdParamsSchema, body: enquiryAssignSchema }),
    jsonController(200, "Enquiry assigned successfully", ({ req }) => enquiryService.assign(req.params.id, req.body, req.user?.id)),
  ),
);

enquiryRoutes.patch(
  "/:id/requirement",
  ...route(
    requirePermission("lead.update"),
    validate({ params: enquiryIdParamsSchema, body: enquiryRequirementSchema }),
    jsonController(200, "Enquiry requirement updated", ({ req }) =>
      enquiryService.updateRequirement(req.params.id, req.body.requirement, req.user?.id, req.user?.role),
    ),
  ),
);

enquiryRoutes.post(
  "/:id/follow-up",
  ...route(
    requirePermission("followup.create"),
    validate({ params: enquiryIdParamsSchema, body: enquiryFollowUpSchema }),
    jsonController(201, "Follow-up created successfully", ({ req }) => enquiryService.createFollowUp(req.params.id, req.body, req.user?.id, req.user?.role)),
  ),
);

enquiryRoutes.post(
  "/:id/message",
  ...route(
    requirePermission("enquiry.message"),
    validate({ params: enquiryIdParamsSchema, body: enquiryMessageSchema }),
    jsonController(200, "Message dispatched", ({ req }) => enquiryService.sendMessage(req.params.id, req.body, req.user?.id, req.user?.role)),
  ),
);

// ---- Forwarding an existing follow-up onward -----------------------------

enquiryRoutes.post(
  "/follow-ups/:id/forward",
  ...route(
    requirePermission("enquiry.assign"),
    validate({ params: enquiryIdParamsSchema, body: followUpForwardSchema }),
    jsonController(200, "Follow-up forwarded successfully", ({ req }) =>
      enquiryService.forwardFollowUp(req.params.id, req.body, req.user?.id),
    ),
  ),
);
