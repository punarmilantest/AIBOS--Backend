import crypto from "node:crypto";
import type { Request } from "express";
import { env } from "../config/env.js";
import { EnquiryFormModel, type EnquiryForm } from "../models/enquiry-form.model.js";
import { LeadModel } from "../models/lead.model.js";
import { ProductModel } from "../models/product.model.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import type { enquiryFormCreateSchema } from "../validation/enquiry.validation.js";
import type { z } from "zod";

type EnquiryFormInput = z.infer<typeof enquiryFormCreateSchema>;

/** The public path a form link lives on; mounted ahead of the API in `app.ts`. */
export const publicFormPathPrefix = "/f";

/**
 * 20 random bytes, base64url. Long enough that the link cannot be found by
 * guessing, which is the only thing protecting an endpoint that writes into
 * the CRM without a login.
 */
function generateSlug() {
  return crypto.randomBytes(20).toString("base64url");
}

/**
 * The origin a manager is reaching this API on, taken from the request. Behind
 * the production reverse proxy that is the real public hostname, which is what
 * makes a usable ad link without anyone having to set an environment variable.
 *
 * The Host header is caller-supplied, so this is only ever used to render a
 * link back to an authenticated manager — never for a redirect, an allow-list
 * or any other security decision.
 */
export function originFromRequest(req?: Pick<Request, "get">) {
  const host = req?.get("x-forwarded-host") ?? req?.get("host");
  if (!host || !/^[A-Za-z0-9.\-:[\]]+$/.test(host)) return undefined;
  const proto = req?.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return `${proto === "http" || proto === "https" ? proto : "http"}://${host}`;
}

/**
 * Builds the link a manager pastes into an ad.
 *
 * `PUBLIC_FORM_BASE_URL` wins when set, for a deployment that serves forms on a
 * different domain than the API. Otherwise the link follows whatever origin the
 * manager reached us on, so it is correct in production without configuration.
 * The loopback fallback only applies to a direct, unproxied call.
 */
/** "Diwali campaign — web" → "Diwali-campaign-web": the readable part of a form link. */
export function formLinkName(form: { linkName?: string; title?: string }) {
  const raw = form.linkName?.trim() || form.title || "";
  return raw.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || publicFormPathPrefix.slice(1);
}

/** `<base>/<form name>/<unguessable slug>`, e.g. https://worknai.in/Diwali/7dGF…; the slug alone identifies the form. */
export function buildPublicFormUrl(slug: string, req?: Pick<Request, "get">, form: { linkName?: string; title?: string } = {}) {
  const base = env.PUBLIC_FORM_BASE_URL?.replace(/\/+$/, "") ?? originFromRequest(req) ?? `http://127.0.0.1:${env.PORT}`;
  return `${base}/${formLinkName(form)}/${slug}`;
}

/** Whether the generated link is one an ad can actually use. */
export function isPublicFormUrlUsable(req?: Pick<Request, "get">) {
  return Boolean(env.PUBLIC_FORM_BASE_URL ?? originFromRequest(req));
}

function present(form: EnquiryForm & { _id: unknown }, req?: Pick<Request, "get">) {
  return {
    ...form,
    id: String(form._id),
    publicUrl: buildPublicFormUrl(form.slug, req, form),
    /** False means the link only resolves on this machine; the UI warns about it. */
    publicUrlConfigured: isPublicFormUrlUsable(req),
  };
}

export class EnquiryFormService {
  async list(req?: Pick<Request, "get">) {
    const forms = await EnquiryFormModel.find({}).sort({ createdAt: -1 }).limit(200).lean();
    return forms.map((form) => present(form as never, req));
  }

  async getById(id: string, req?: Pick<Request, "get">) {
    const form = await EnquiryFormModel.findById(id).lean();
    if (!form) throw new AppError("Enquiry form not found", 404);
    return present(form as never, req);
  }

  async create(input: EnquiryFormInput, userId?: string, req?: Pick<Request, "get">) {
    this.assertUniqueFieldNames(input.fields);
    const actor = userId ? await userRepository.findById(userId) : null;
    const created = await EnquiryFormModel.create({
      ...input,
      slug: generateSlug(),
      createdBy: userId,
      organizationId: actor?.organizationId,
    });
    return this.getById(created._id.toString(), req);
  }

  async update(id: string, input: Partial<EnquiryFormInput>, req?: Pick<Request, "get">) {
    if (input.fields) this.assertUniqueFieldNames(input.fields);
    const form = await EnquiryFormModel.findByIdAndUpdate(id, input, { new: true, runValidators: true }).lean();
    if (!form) throw new AppError("Enquiry form not found", 404);
    return present(form as never, req);
  }

  /** Rotates the public link, which kills the old one everywhere it is pasted. */
  async regenerateLink(id: string, req?: Pick<Request, "get">) {
    const form = await EnquiryFormModel.findByIdAndUpdate(id, { slug: generateSlug() }, { new: true }).lean();
    if (!form) throw new AppError("Enquiry form not found", 404);
    return present(form as never, req);
  }

  /**
   * Refuses to delete a form that already captured enquiries, because the
   * leads reference it; deactivating keeps the history and stops new traffic.
   */
  async delete(id: string) {
    const used = await LeadModel.countDocuments({ formId: id });
    if (used > 0) {
      throw new AppError(`This form has captured ${used} enquiries. Deactivate it instead of deleting.`, 409);
    }
    const form = await EnquiryFormModel.findByIdAndDelete(id).select("_id").lean();
    if (!form) throw new AppError("Enquiry form not found", 404);
    return { deleted: true };
  }

  /** Per-form capture counts for the forms list. */
  async stats() {
    const rows = await LeadModel.aggregate<{ _id: unknown; total: number; unassigned: number }>([
      { $match: { formId: { $ne: null } } },
      {
        $group: {
          _id: "$formId",
          total: { $sum: 1 },
          unassigned: { $sum: { $cond: [{ $ifNull: ["$ownerId", false] }, 0, 1] } },
        },
      },
    ]);
    return rows.map((row) => ({ formId: String(row._id), total: row.total, unassigned: row.unassigned }));
  }

  /** Products a manager can attach to a form, so the public form can offer a dropdown. */
  async selectableProducts() {
    const products = await ProductModel.find({}).select("productName sku category").sort({ productName: 1 }).limit(500).lean();
    return products.map((product) => ({
      id: String(product._id),
      productName: product.productName,
      sku: product.sku,
      category: product.category,
    }));
  }

  private assertUniqueFieldNames(fields: { name: string }[]) {
    const names = fields.map((field) => field.name.toLowerCase());
    if (new Set(names).size !== names.length) {
      throw new AppError("Two custom fields share the same name", 422);
    }
    const reserved = new Set(["name", "phone", "email", "company", "requirement", "budget", "city", "productid", "honeypot"]);
    const clash = names.find((name) => reserved.has(name));
    if (clash) {
      throw new AppError(`"${clash}" is a built-in field; pick another name`, 422);
    }
  }
}

export const enquiryFormService = new EnquiryFormService();
