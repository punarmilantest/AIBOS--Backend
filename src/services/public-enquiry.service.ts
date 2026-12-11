import type { Types } from "mongoose";
import { EnquiryFormModel } from "../models/enquiry-form.model.js";
import { LeadModel } from "../models/lead.model.js";
import { ProductModel } from "../models/product.model.js";
import { leadRepository } from "../repositories/lead.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { logger } from "../utils/logger.js";
import { notificationService } from "./notification.service.js";
import type { PublicEnquirySubmitInput } from "../validation/enquiry.validation.js";

/** A second submit from the same number inside this window joins the existing enquiry. */
const duplicateWindowMs = 7 * 24 * 60 * 60 * 1000;
/** Nobody reads a form and types their details this fast; a script does. */
const minimumHumanFillMs = 2000;

export type PublicFormView = {
  slug: string;
  title: string;
  headline: string;
  description: string;
  thankYouMessage: string;
  logoUrl?: string;
  bannerUrl?: string;
  themeColor?: string;
  products: { id: string; productName: string }[];
  fields: { name: string; label: string; type: string; required: boolean; options: string[]; placeholder?: string; description?: string }[];
};

export type SubmitContext = {
  ip?: string;
  userAgent?: string;
  referrer?: string;
};

export class PublicEnquiryService {
  /**
   * The only form data the open internet may read. Deliberately omits the
   * organization, owner, routing role and capture counts — a public page has
   * no business leaking who works here or how much business comes in.
   */
  async getFormView(slug: string): Promise<PublicFormView> {
    const form = await EnquiryFormModel.findOne({ slug, isActive: true }).lean();
    if (!form) throw new AppError("This enquiry form is not available", 404);

    const products = form.productIds.length
      ? await ProductModel.find({ _id: { $in: form.productIds } })
          .select("productName")
          .sort({ productName: 1 })
          .lean()
      : [];

    return {
      slug: form.slug,
      title: form.title,
      headline: form.headline,
      description: form.description,
      thankYouMessage: form.thankYouMessage,
      logoUrl: form.logoUrl,
      bannerUrl: form.bannerUrl,
      themeColor: form.themeColor,
      products: products.map((product) => ({ id: String(product._id), productName: product.productName })),
      fields: form.fields.map((field) => ({
        name: field.name,
        label: field.label,
        type: field.type,
        required: field.required,
        options: field.options,
        placeholder: field.placeholder,
        description: field.description,
      })),
    };
  }

  async submit(slug: string, input: PublicEnquirySubmitInput, context: SubmitContext) {
    const form = await EnquiryFormModel.findOne({ slug, isActive: true }).lean();
    if (!form) throw new AppError("This enquiry form is not available", 404);

    // Bot filters. Both answer with the same success the form shows a human, so
    // a scripted submitter learns nothing about why it was dropped.
    if (input.honeypot) {
      logger.warn(`[enquiry] honeypot tripped on form ${slug} from ${context.ip ?? "unknown"}`);
      return { accepted: true, leadId: null, duplicate: false, thankYouMessage: form.thankYouMessage };
    }
    if (input.elapsedMs !== undefined && input.elapsedMs < minimumHumanFillMs) {
      logger.warn(`[enquiry] sub-${minimumHumanFillMs}ms submit on form ${slug} from ${context.ip ?? "unknown"}`);
      return { accepted: true, leadId: null, duplicate: false, thankYouMessage: form.thankYouMessage };
    }

    const productName = await this.resolveProductName(input, form.productIds);
    const answers = this.pickKnownAnswers(input.answers, form.fields);

    const duplicate = await this.findRecentDuplicate(input.phone, input.email, String(form._id));
    if (duplicate) {
      await leadRepository.update(String(duplicate._id), {
        $push: {
          activities: {
            $each: [
              {
                title: "Enquired again",
                detail: this.describeRepeat(input, productName),
                at: new Date(),
              },
            ],
            $slice: -100,
          },
        },
      });
      await this.countSubmission(String(form._id));
      return { accepted: true, leadId: String(duplicate._id), duplicate: true, thankYouMessage: form.thankYouMessage };
    }

    const lead = await LeadModel.create({
      name: input.name,
      company: input.company,
      email: input.email || undefined,
      phone: input.phone,
      source: form.sourceLabel || "Ads",
      status: "New",
      value: 0,
      // No currency lookup here: it would add two queries to the one path the
      // open internet can reach, to label an amount that is still zero. The
      // manager's first valuation sets it, and the UI has a fallback until then.
      organizationId: form.organizationId,
      formId: form._id,
      assignedRole: undefined,
      assignedUserIds: [],
      // No ownerId: an unrouted enquiry is exactly what the manager's inbox lists.
      metadata: {
        enquiry: true,
        formSlug: form.slug,
        formTitle: form.title,
        productId: input.productId,
        productName,
        requirement: input.requirement,
        budget: input.budget,
        city: input.city,
        answers,
        campaign: input.campaign,
        capture: {
          at: new Date().toISOString(),
          ip: context.ip,
          userAgent: context.userAgent?.slice(0, 300),
          referrer: context.referrer?.slice(0, 300),
        },
      },
      activities: [
        {
          title: "Enquiry received",
          detail: `${input.name} submitted "${form.title}"${productName ? ` for ${productName}` : ""}`,
          at: new Date(),
        },
      ],
    });

    await this.countSubmission(String(form._id));
    void this.notifyRouters(String(lead._id), input.name, form.title, productName, form.defaultAssignRole);

    return { accepted: true, leadId: String(lead._id), duplicate: false, thankYouMessage: form.thankYouMessage };
  }

  /**
   * Trusts the catalog, not the submitted label: a public caller can post any
   * `productName` it likes, so the stored name comes from the product the form
   * actually offers.
   */
  private async resolveProductName(input: PublicEnquirySubmitInput, allowed: Types.ObjectId[]) {
    if (!input.productId) return input.productName?.slice(0, 180);
    const offered = allowed.some((id) => String(id) === input.productId);
    if (!offered) return input.productName?.slice(0, 180);
    const product = await ProductModel.findById(input.productId).select("productName").lean();
    return product?.productName;
  }

  /** Drops any answer key the manager did not define on this form. */
  private pickKnownAnswers(answers: Record<string, string>, fields: { name: string }[]) {
    const known = new Set(fields.map((field) => field.name));
    return Object.fromEntries(Object.entries(answers).filter(([key]) => known.has(key)));
  }

  private async findRecentDuplicate(phone: string, email: string | undefined, formId: string) {
    const since = new Date(Date.now() - duplicateWindowMs);
    const or: Record<string, unknown>[] = [{ phone }];
    if (email) or.push({ email });
    return LeadModel.findOne({ formId, createdAt: { $gte: since }, $or: or })
      .select("_id")
      .sort({ createdAt: -1 })
      .lean();
  }

  private describeRepeat(input: PublicEnquirySubmitInput, productName?: string) {
    const parts = [productName ? `Product: ${productName}` : null, input.requirement ? `Requirement: ${input.requirement}` : null].filter(
      Boolean,
    );
    return parts.length ? parts.join(" · ").slice(0, 400) : "Submitted the same form again";
  }

  private async countSubmission(formId: string) {
    await EnquiryFormModel.updateOne({ _id: formId }, { $inc: { submissionCount: 1 }, $set: { lastSubmissionAt: new Date() } });
  }

  /**
   * Tells whoever routes enquiries that one landed. Best-effort: a notification
   * failure must never turn into a failed submit for the customer.
   */
  private async notifyRouters(leadId: string, customerName: string, formTitle: string, productName?: string, defaultRole?: string) {
    try {
      const slugs = defaultRole ? [defaultRole, "manager"] : ["manager", "owner", "administrator"];
      const recipients = await userRepository.findActiveByRoleSlugs([...new Set(slugs)]);
      if (!recipients.length) return;
      await notificationService.dispatch({
        recipientUserIds: recipients.map((user) => String(user._id)),
        type: "enquiry.received",
        category: "system",
        priority: "High",
        title: "New enquiry received",
        body: `${customerName} enquired via "${formTitle}"${productName ? ` about ${productName}` : ""}. Assign it to a team.`,
        actionUrl: "/crm",
        sourceType: "Lead",
        sourceId: leadId,
      });
    } catch (error) {
      logger.error(error, `Failed to notify routers about enquiry ${leadId}`);
    }
  }
}

export const publicEnquiryService = new PublicEnquiryService();
