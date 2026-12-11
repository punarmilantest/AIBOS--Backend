import { randomBytes } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { asyncHandler } from "../middleware/async-handler.js";
import { clientIp, publicEnquiryRateLimiter, publicFormViewRateLimiter } from "../middleware/rate-limit.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { publicEnquiryService } from "../services/public-enquiry.service.js";
import { renderEnquiryFormPage, renderFormUnavailablePage } from "../templates/enquiry-form.page.js";
import { AppError } from "../utils/app-error.js";
import { jsonController } from "../utils/controller.js";
import { enquiryFormSlugParamsSchema, publicEnquirySubmitSchema } from "../validation/enquiry.validation.js";

/**
 * The only routes in the app that run without a session, because an ad click
 * has no login. Everything here is deliberately narrow: read one form by its
 * unguessable slug, or post one enquiry to it. No list endpoint exists, so the
 * forms cannot be enumerated, and nothing here reads or returns CRM data —
 * which is why there is no lookup/autofill route for the public page.
 *
 * Mounted WITHOUT `authenticate`; keep it that way and keep it minimal.
 */
export const publicEnquiryRoutes = Router();

publicEnquiryRoutes.get(
  "/forms/:slug",
  publicFormViewRateLimiter,
  validate({ params: enquiryFormSlugParamsSchema }),
  asyncHandler(jsonController(200, "Enquiry form fetched successfully", ({ req }) => publicEnquiryService.getFormView(req.params.slug))),
);

publicEnquiryRoutes.post(
  "/forms/:slug/submit",
  publicEnquiryRateLimiter,
  validate({ params: enquiryFormSlugParamsSchema, body: publicEnquirySubmitSchema }),
  asyncHandler(
    jsonController(201, "Enquiry submitted successfully", ({ req }) =>
      publicEnquiryService.submit(req.params.slug, req.body, {
        ip: clientIp(req),
        userAgent: req.get("user-agent") ?? undefined,
        referrer: req.get("referer") ?? undefined,
      }),
    ),
  ),
);

/**
 * The page an ad links to: `/f/<slug>`. Served as HTML from the API host so a
 * manager gets a working link without a separate web deploy — this app only
 * ships desktop installers.
 */
export const publicFormPageRoutes = Router();

/** Renders the public form page for one slug; shared by `/f/<slug>` and `/<form name>/<slug>`. */
const renderPublicForm = (slugParam: unknown): RequestHandler =>
  asyncHandler(async (req, res) => {
    const parsed = enquiryFormSlugParamsSchema.safeParse({ slug: slugParam });

    /**
     * Replaces helmet's app-wide policy for this page only. helmet sets
     * `script-src 'self'`, which would silently kill the form's inline script,
     * and `upgrade-insecure-requests`, which breaks the http LAN host used
     * before a custom domain exists. The nonce keeps inline code allow-listed
     * without opening the page up to `unsafe-inline`. Images may come from any
     * https host because the logo and header banner are uploaded to cloud storage.
     */
    const nonce = randomBytes(16).toString("base64");
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        "connect-src 'self'",
        "form-action 'self'",
        "img-src 'self' data: https:",
        "base-uri 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    // A form page must not be framed into someone else's site.
    res.setHeader("X-Frame-Options", "DENY");

    if (!parsed.success) {
      res.status(404).send(renderFormUnavailablePage(nonce));
      return;
    }

    try {
      const view = await publicEnquiryService.getFormView(parsed.data.slug);
      res.status(200).send(renderEnquiryFormPage(view, nonce));
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 404) {
        res.status(404).send(renderFormUnavailablePage(nonce));
        return;
      }
      throw error;
    }
  });

publicFormPageRoutes.get("/:slug", publicFormViewRateLimiter, (req, res, next) => renderPublicForm(req.params.slug)(req, res, next));

/**
 * Readable links: `/<form name>/<slug>` (e.g. /Diwali/7dGF…). The name is cosmetic; only the
 * unguessable slug selects the form. Anything that does not look like a form link falls through
 * to the normal 404 handling, so this never shadows the API or static routes mounted before it.
 */
export const publicFormPrettyRoutes = Router();

publicFormPrettyRoutes.get("/:formName/:slug", (req, res, next) => {
  if (!/^[A-Za-z0-9-]{1,60}$/.test(req.params.formName) || !enquiryFormSlugParamsSchema.safeParse({ slug: req.params.slug }).success) {
    next();
    return;
  }
  publicFormViewRateLimiter(req, res, (error?: unknown) => (error ? next(error) : renderPublicForm(req.params.slug)(req, res, next)));
});
