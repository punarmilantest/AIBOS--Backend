import { Types, type FilterQuery } from "mongoose";
import { CrmMessageModel } from "../models/crm-message.model.js";
import { ContactModel, CustomerModel, FollowUpModel } from "../models/crm.model.js";
import { LeadModel, type Lead } from "../models/lead.model.js";
import { leadRepository } from "../repositories/lead.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { logger } from "../utils/logger.js";
import { emailService } from "./email.service.js";
import { notificationService } from "./notification.service.js";
import { whatsappService } from "./whatsapp.service.js";
import { permissionService } from "./permission.service.js";
import type {
  CrmLookupQuery,
  EnquiryListQuery,
  enquiryAssignSchema,
  enquiryFollowUpSchema,
  enquiryMessageSchema,
  followUpForwardSchema,
} from "../validation/enquiry.validation.js";
import type { z } from "zod";

type AssignInput = z.infer<typeof enquiryAssignSchema>;
type MessageInput = z.infer<typeof enquiryMessageSchema>;
type FollowUpInput = z.infer<typeof enquiryFollowUpSchema>;
type ForwardInput = z.infer<typeof followUpForwardSchema>;

const ownerPopulate = { path: "ownerId", select: "fullName email role" };
const assigneePopulate = { path: "assignedUserIds", select: "fullName email role" };

function activity(title: string, detail: string, userId?: string) {
  return { title, detail: detail.slice(0, 400), at: new Date(), by: userId as unknown as Types.ObjectId };
}

function pushActivity(title: string, detail: string, userId?: string) {
  return { $push: { activities: { $each: [activity(title, detail, userId)], $slice: -100 } } };
}

export class EnquiryService {
  private async canRoute(actorRole?: string) {
    if (!actorRole) return true;
    const permissions = await permissionService.resolveEffectivePermissions(actorRole);
    return permissions.hasFullAccess || permissions.permissionKeys.has("enquiry.assign");
  }

  private async requireAssigned(lead: { ownerId?: unknown; assignedUserIds?: unknown[] }, userId?: string, actorRole?: string) {
    if (await this.canRoute(actorRole)) return;
    const idOf = (value: unknown) => String((value as { _id?: unknown } | null)?._id ?? value);
    if (userId && (idOf(lead.ownerId) === userId || lead.assignedUserIds?.some((id) => idOf(id) === userId))) return;
    throw new AppError("This enquiry is not assigned to you", 403);
  }

  /**
   * The manager's inbox. Only leads that came from a public form, so hand-made
   * leads stay in the ordinary Leads tab and are not double-counted here.
   */
  async list(query: EnquiryListQuery, userId?: string, actorRole?: string) {
    const filter: FilterQuery<Lead> = { formId: { $ne: null } };
    if (!(await this.canRoute(actorRole))) {
      if (!userId) throw new AppError("Authentication required", 401);
      filter.$and = [{ $or: [{ ownerId: userId }, { assignedUserIds: userId }] }];
    }
    if (query.status) filter.status = query.status;
    if (query.formId) filter.formId = query.formId as never;
    if (query.assignedRole) filter.assignedRole = query.assignedRole;
    if (query.ownerId) filter.ownerId = query.ownerId as never;
    if (query.state === "unassigned") filter.ownerId = { $in: [null, undefined] } as never;
    if (query.state === "assigned") filter.ownerId = { $ne: null } as never;
    if (query.state === "follow_up") filter["metadata.enquiryStage"] = "follow_up";
    if (query.search) {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: pattern }, { company: pattern }, { email: pattern }, { phone: pattern }];
    }

    return LeadModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(query.limit)
      .populate(ownerPopulate)
      .populate(assigneePopulate)
      .lean();
  }

  async getById(id: string, userId?: string, actorRole?: string) {
    const lead = await LeadModel.findById(id).populate(ownerPopulate).populate(assigneePopulate).lean();
    if (!lead?.formId) throw new AppError("Enquiry not found", 404);
    await this.requireAssigned(lead, userId, actorRole);
    const messages = await CrmMessageModel.find({ leadId: id }).sort({ createdAt: -1 }).limit(50).lean();
    const followUps = await FollowUpModel.find({ leadId: id }).sort({ createdAt: -1 }).limit(50).lean();
    return { ...lead, messages, followUps };
  }

  /** Keep the original form answer in the capture record while updating the working requirement. */
  async updateRequirement(id: string, requirement: string, userId?: string, actorRole?: string) {
    const existing = await LeadModel.findById(id).select("formId metadata ownerId assignedUserIds").lean();
    if (!existing?.formId) throw new AppError("Enquiry not found", 404);
    await this.requireAssigned(existing, userId, actorRole);
    const previous = typeof existing.metadata?.requirement === "string" ? existing.metadata.requirement : "";
    if (previous === requirement) return this.getById(id, userId, actorRole);
    await leadRepository.update(id, {
      $set: { "metadata.requirement": requirement },
      ...pushActivity("Requirement updated", `Customer requirement refined after contact`, userId),
    });
    return this.getById(id, userId, actorRole);
  }

  async stats(userId?: string, actorRole?: string) {
    const match: FilterQuery<Lead> = { formId: { $ne: null } };
    if (!(await this.canRoute(actorRole))) {
      if (!userId) throw new AppError("Authentication required", 401);
      const assigneeId = new Types.ObjectId(userId);
      match.$or = [{ ownerId: assigneeId }, { assignedUserIds: assigneeId }];
    }
    const [row] = await LeadModel.aggregate<{ total: number; unassigned: number; byStatus: { status: string; count: number }[] }>([
      { $match: match },
      {
        $facet: {
          total: [{ $count: "count" }],
          unassigned: [{ $match: { ownerId: { $in: [null, undefined] } } }, { $count: "count" }],
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        },
      },
      {
        $project: {
          total: { $ifNull: [{ $arrayElemAt: ["$total.count", 0] }, 0] },
          unassigned: { $ifNull: [{ $arrayElemAt: ["$unassigned.count", 0] }, 0] },
          byStatus: { $map: { input: "$byStatus", as: "s", in: { status: "$$s._id", count: "$$s.count" } } },
        },
      },
    ]);
    return row ?? { total: 0, unassigned: 0, byStatus: [] };
  }

  /**
   * Routes an enquiry to a team, named people, or both. A role expands to its
   * active users so a whole team can see the enquiry, while `ownerId` stays the
   * one accountable person.
   */
  async assign(id: string, input: AssignInput, userId?: string) {
    const existing = await LeadModel.findById(id).select("name status assignedRole ownerId").lean();
    if (!existing) throw new AppError("Enquiry not found", 404);

    const roleUserIds = input.role ? (await userRepository.findActiveByRoleSlugs([input.role])).map((user) => String(user._id)) : [];
    if (input.role && !roleUserIds.length) {
      throw new AppError(`No active users hold the ${input.role} role`, 422);
    }

    const assignedUserIds = [...new Set([...input.userIds, ...roleUserIds])];
    const ownerId = input.ownerId ?? assignedUserIds[0];
    if (!ownerId) throw new AppError("Pick a team or a person to assign this to", 422);
    if (input.role && !roleUserIds.includes(ownerId)) {
      throw new AppError("The enquiry owner must belong to the selected team", 422);
    }

    const lead = await leadRepository.update(id, {
      $set: {
        ownerId: ownerId as unknown as Types.ObjectId,
        assignedRole: input.role,
        assignedUserIds: assignedUserIds as unknown as Types.ObjectId[],
        // A routed enquiry is no longer untouched; Contacted is the first real stage.
        ...(existing.status === "New" ? { status: "Contacted" } : {}),
      },
      ...pushActivity("Assigned", this.describeAssignment(input, assignedUserIds.length), userId),
    });

    void this.notify(assignedUserIds, {
      type: "enquiry.assigned",
      title: "Enquiry assigned to you",
      body: `${existing.name} — ${input.note || "Contact the customer and capture their requirement."}`,
      leadId: id,
      actorUserId: userId,
    });

    return lead;
  }

  /**
   * Turns a worked enquiry into a dated follow-up. The follow-up carries
   * `leadId`, so the enquiry timeline and the Follow Ups tab stay one story.
   */
  async createFollowUp(id: string, input: FollowUpInput, userId?: string, actorRole?: string) {
    const lead = await LeadModel.findById(id).select("name organizationId ownerId assignedUserIds formId status").lean();
    if (!lead?.formId) throw new AppError("Enquiry not found", 404);
    await this.requireAssigned(lead, userId, actorRole);
    if (!(await this.canRoute(actorRole)) &&
      (input.assignedRole || (input.ownerId && input.ownerId !== String(lead.ownerId)))) {
      throw new AppError("Only a manager can forward a follow-up to another team or owner", 403);
    }

    const roleUserIds = input.assignedRole
      ? (await userRepository.findActiveByRoleSlugs([input.assignedRole])).map((user) => String(user._id))
      : [];
    if (input.assignedRole && !roleUserIds.length) throw new AppError(`No active users hold the ${input.assignedRole} role`, 422);
    const ownerId = input.ownerId ?? roleUserIds[0] ?? (lead.ownerId ? String(lead.ownerId) : userId);
    if (input.assignedRole && ownerId && !roleUserIds.includes(ownerId)) {
      throw new AppError("The follow-up owner must belong to the selected team", 422);
    }
    const followUp = await FollowUpModel.create({
      leadName: lead.name,
      channel: input.channel,
      dueDate: input.dueDate,
      status: "Open",
      leadId: id,
      assignedRole: input.assignedRole,
      notes: input.notes ?? "",
      ownerId,
      createdBy: userId,
      organizationId: lead.organizationId,
    });

    await leadRepository.update(id, {
      // Qualified marks "we spoke to them and they are real", which is what a
      // follow-up being booked actually means.
      $set: {
        "metadata.enquiryStage": "follow_up",
        ...(lead.status === "New" || lead.status === "Contacted" ? { status: "Qualified" } : {}),
      },
      ...pushActivity("Follow-up scheduled", `${input.channel} on ${input.dueDate}${input.notes ? ` — ${input.notes}` : ""}`, userId),
    });

    if (ownerId && ownerId !== userId) {
      void this.notify([ownerId, ...roleUserIds], {
        type: "enquiry.followup",
        title: "Follow-up assigned to you",
        body: `${lead.name}: ${input.channel} on ${input.dueDate}`,
        leadId: id,
        actorUserId: userId,
      });
    }

    return followUp.toObject();
  }

  /** Hands an existing follow-up to another team or person, per the requirement. */
  async forwardFollowUp(followUpId: string, input: ForwardInput, userId?: string) {
    const existing = await FollowUpModel.findById(followUpId).lean();
    if (!existing) throw new AppError("Follow-up not found", 404);

    const roleUserIds = input.assignedRole
      ? (await userRepository.findActiveByRoleSlugs([input.assignedRole])).map((user) => String(user._id))
      : [];
    if (input.assignedRole && !roleUserIds.length) {
      throw new AppError(`No active users hold the ${input.assignedRole} role`, 422);
    }
    const ownerId = input.ownerId ?? roleUserIds[0];
    if (!ownerId) throw new AppError("Pick a team or a person to forward to", 422);

    const updated = await FollowUpModel.findByIdAndUpdate(
      followUpId,
      {
        $set: {
          ownerId: ownerId as unknown as Types.ObjectId,
          assignedRole: input.assignedRole,
          notes: input.note ? `${existing.notes ? `${existing.notes}\n\n` : ""}Forwarded: ${input.note}` : existing.notes,
        },
      },
      { new: true, runValidators: true },
    ).lean();

    if (existing.leadId) {
      await leadRepository.update(String(existing.leadId), {
        ...pushActivity(
          "Follow-up forwarded",
          `Sent to ${input.assignedRole ?? "a teammate"}${input.note ? ` — ${input.note}` : ""}`,
          userId,
        ),
      });
    }

    void this.notify([ownerId, ...roleUserIds], {
      type: "followup.forwarded",
      title: "Follow-up forwarded to you",
      body: `${existing.leadName}: ${input.note || "Please pick this up."}`,
      leadId: existing.leadId ? String(existing.leadId) : undefined,
      actorUserId: userId,
    });

    return updated;
  }

  /**
   * Emails and/or WhatsApps the customer, logs every attempt, and reports
   * per-channel outcomes instead of one blunt success flag — email can land
   * while WhatsApp is refused for want of an approved template.
   */
  async sendMessage(id: string, input: MessageInput, userId?: string, actorRole?: string) {
    const lead = await LeadModel.findById(id).select("name email phone organizationId ownerId assignedUserIds formId").lean();
    if (!lead?.formId) throw new AppError("Enquiry not found", 404);
    await this.requireAssigned(lead, userId, actorRole);

    const sender = userId ? await userRepository.findById(userId) : null;
    const results: { channel: "email" | "whatsapp"; sent: boolean; error?: string }[] = [];

    if (input.channels.includes("email")) {
      results.push(await this.sendEmail(id, lead, input, sender, userId));
    }
    if (input.channels.includes("whatsapp")) {
      results.push(await this.sendWhatsApp(id, lead, input, userId));
    }

    const delivered = results.filter((result) => result.sent).map((result) => result.channel);
    if (delivered.length) {
      await leadRepository.update(id, {
        ...pushActivity("Message sent", `${delivered.join(" + ")}: ${input.subject ?? input.body.slice(0, 120)}`, userId),
      });
    }

    return { results, anySent: delivered.length > 0 };
  }

  /** Channel availability, so the composer can disable what the server cannot do. */
  async channelStatus() {
    const emailConfigured = await emailService.isConfigured();
    return {
      email: { configured: emailConfigured, reason: emailConfigured ? undefined : "SMTP is not configured on this server" },
      whatsapp: await whatsappService.status(),
    };
  }

  /**
   * Panel-side autofill: given a phone or email a salesperson already has,
   * returns what the CRM already knows. Deliberately NOT exposed publicly —
   * on an open endpoint this would let anyone enumerate the customer list.
   */
  async lookup(query: CrmLookupQuery) {
    const or: Record<string, unknown>[] = [];
    if (query.phone) or.push({ phone: query.phone });
    if (query.email) or.push({ email: query.email });

    const [customer, contact, lead] = await Promise.all([
      CustomerModel.findOne({ $or: or }).populate(ownerPopulate).lean(),
      ContactModel.findOne({ $or: or }).populate(ownerPopulate).lean(),
      LeadModel.findOne({ $or: or }).sort({ createdAt: -1 }).populate(ownerPopulate).lean(),
    ]);

    const previousEnquiries = or.length ? await LeadModel.countDocuments({ $or: or }) : 0;

    return {
      known: Boolean(customer ?? contact ?? lead),
      customer: customer ?? null,
      contact: contact ?? null,
      lastLead: lead ?? null,
      previousEnquiries,
    };
  }

  private async sendEmail(
    leadId: string,
    lead: { name: string; email?: string; organizationId?: Types.ObjectId },
    input: MessageInput,
    sender: { fullName?: string; email?: string } | null,
    userId?: string,
  ) {
    if (!lead.email) {
      await this.logMessage(leadId, "email", "", input, userId, { sent: false, error: "This enquiry has no email address" }, lead.organizationId);
      return { channel: "email" as const, sent: false, error: "This enquiry has no email address" };
    }

    const result = await emailService.sendResult({
      to: lead.email,
      subject: input.subject ?? `Regarding your enquiry`,
      text: input.body,
      html: this.emailHtml(input.body, sender?.fullName),
      replyTo: sender?.email,
    });

    await this.logMessage(leadId, "email", lead.email, input, userId, result, lead.organizationId);
    return { channel: "email" as const, sent: result.sent, error: result.error };
  }

  private async sendWhatsApp(
    leadId: string,
    lead: { name: string; phone?: string; organizationId?: Types.ObjectId },
    input: MessageInput,
    userId?: string,
  ) {
    const result = await whatsappService.sendResult({
      to: lead.phone,
      body: input.body,
      template: input.whatsappTemplate,
      templateParams: [lead.name, input.body],
    });

    await this.logMessage(leadId, "whatsapp", lead.phone ?? "", input, userId, result, lead.organizationId);
    return { channel: "whatsapp" as const, sent: result.sent, error: result.error };
  }

  private async logMessage(
    leadId: string,
    channel: "email" | "whatsapp",
    to: string,
    input: MessageInput,
    userId: string | undefined,
    result: { sent: boolean; error?: string; messageId?: string },
    organizationId?: Types.ObjectId,
  ) {
    try {
      await CrmMessageModel.create({
        leadId,
        organizationId,
        channel,
        to: to || "unknown",
        subject: channel === "email" ? input.subject : undefined,
        body: input.body,
        template: channel === "whatsapp" ? input.whatsappTemplate : undefined,
        status: result.sent ? "sent" : "failed",
        error: result.error?.slice(0, 400),
        providerMessageId: result.messageId,
        sentBy: userId,
      });
    } catch (error) {
      logger.error(error, `Failed to log ${channel} message for enquiry ${leadId}`);
    }
  }

  private emailHtml(body: string, senderName?: string) {
    const escaped = body
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br />");
    const signature = senderName
      ? `<p style="margin:24px 0 0;color:#646b7a;font-size:13px">— ${senderName
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")}</p>`
      : "";
    return `<div style="font:15px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#16181d;max-width:560px">
  <p style="margin:0">${escaped}</p>${signature}
</div>`;
  }

  private describeAssignment(input: AssignInput, teamSize: number) {
    const parts: string[] = [];
    if (input.role) parts.push(`Team: ${input.role} (${teamSize} ${teamSize === 1 ? "person" : "people"})`);
    if (input.ownerId) parts.push("Owner set");
    if (input.note) parts.push(input.note);
    return parts.join(" · ") || "Routed to a teammate";
  }

  /** Never lets a notification problem fail the action the user asked for. */
  private async notify(
    userIds: string[],
    params: { type: string; title: string; body: string; leadId?: string; actorUserId?: string },
  ) {
    const recipients = [...new Set(userIds.filter((id) => id && id !== params.actorUserId))];
    if (!recipients.length) return;
    try {
      await notificationService.dispatch({
        recipientUserIds: recipients,
        type: params.type,
        category: "system",
        priority: "High",
        title: params.title,
        body: params.body,
        actionUrl: "/crm",
        actorUserId: params.actorUserId,
        sourceType: "Lead",
        sourceId: params.leadId,
      });
    } catch (error) {
      logger.error(error, `Failed to notify ${recipients.length} user(s) about ${params.type}`);
    }
  }
}

export const enquiryService = new EnquiryService();
