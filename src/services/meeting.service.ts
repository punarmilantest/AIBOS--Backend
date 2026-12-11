import type { Types } from "mongoose";
import { meetingRepository } from "../repositories/meeting.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { notificationService } from "./notification.service.js";
import { permissionService } from "./permission.service.js";

/** Admins (full access or meeting.view_all) see every meeting; everyone else only meetings they organize or attend. */
async function seesAllMeetings(actorRole?: string) {
  if (!actorRole) return true;
  const permissions = await permissionService.resolveEffectivePermissions(actorRole);
  return permissions.hasFullAccess || permissions.permissionKeys.has("meeting.view_all");
}

const ids = (values?: unknown[]) => (values ?? []).map((value) => String(value));
const when = (date?: Date | string) => (date ? new Date(date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");

/** Notifies meeting attendees (never the person who made the change). Failures never block the meeting itself. */
async function notifyAttendees(recipients: string[], actorId: string | undefined, title: string, body: string, meetingId: string) {
  const to = recipients.filter((id) => id && id !== actorId);
  if (!to.length) return;
  await notificationService
    .dispatch({ recipientUserIds: to, type: "meeting", category: "reminder", priority: "High", title, body, actorUserId: actorId, actionUrl: "/meetings", sourceType: "meeting", sourceId: meetingId })
    .catch(() => undefined);
}
import type { CreateMeetingInput, ListMeetingsQuery, UpdateMeetingInput } from "../validation/meeting.validation.js";

export class MeetingService {
  async create(input: CreateMeetingInput, userId?: string) {
    const actor = userId ? await userRepository.findById(userId) : null;

    const meeting = await meetingRepository.create({
      attendeeIds: (input.attendeeIds ?? []) as unknown as Types.ObjectId[],
      title: input.title,
      startTime: input.startTime,
      endTime: input.endTime,
      status: input.status ?? "Scheduled",
      link: input.link,
      source: "manual",
      organizerId: userId as unknown as Types.ObjectId,
      organizerName: actor?.fullName ?? "Unknown",
      organizationId: actor?.organizationId,
      createdBy: userId as unknown as Types.ObjectId,
    });
    await notifyAttendees(input.attendeeIds ?? [], userId, `Meeting scheduled: ${input.title}`, `${actor?.fullName ?? "Someone"} invited you for ${when(input.startTime)}.${input.link ? ` Link: ${input.link}` : ""}`, String((meeting as { _id?: unknown })._id));
    return meeting;
  }

  async list(query: ListMeetingsQuery, userId?: string, actorRole?: string) {
    const restricted = !(await seesAllMeetings(actorRole));
    if (restricted && !userId) throw new AppError("Authentication required", 401);
    return meetingRepository.list({ ...query, visibleTo: restricted ? userId : undefined });
  }

  async getById(id: string, userId?: string, actorRole?: string) {
    const meeting = await meetingRepository.findById(id);
    if (!meeting) {
      throw new AppError("Meeting not found", 404);
    }
    if (!(await seesAllMeetings(actorRole))) {
      const mine = [meeting.organizerId, meeting.createdBy, ...ids(meeting.attendeeIds)].some((value) => value && String(value) === userId);
      if (!mine) throw new AppError("Meeting not found", 404);
    }
    return meeting;
  }

  async update(id: string, input: UpdateMeetingInput, userId?: string) {
    const before = await meetingRepository.findById(id);
    const meeting = await meetingRepository.update(id, input);
    if (!meeting || !before) {
      throw new AppError("Meeting not found", 404);
    }
    const previous = ids(before.attendeeIds);
    const current = ids(meeting.attendeeIds);
    const added = current.filter((attendee) => !previous.includes(attendee));
    const existing = current.filter((attendee) => previous.includes(attendee));
    await notifyAttendees(added, userId, `Meeting scheduled: ${meeting.title}`, `You were invited for ${when(meeting.startTime)}.${meeting.link ? ` Link: ${meeting.link}` : ""}`, id);
    if (meeting.status === "Cancelled" && before.status !== "Cancelled") {
      await notifyAttendees(existing, userId, `Meeting cancelled: ${meeting.title}`, `The meeting on ${when(meeting.startTime)} was cancelled.`, id);
    } else if (String(before.startTime) !== String(meeting.startTime) || before.link !== meeting.link || before.title !== meeting.title) {
      await notifyAttendees(existing, userId, `Meeting updated: ${meeting.title}`, `Now on ${when(meeting.startTime)}.${meeting.link ? ` Link: ${meeting.link}` : ""}`, id);
    }
    return meeting;
  }

  async delete(id: string, userId?: string) {
    const before = await meetingRepository.findById(id);
    const meeting = await meetingRepository.delete(id);
    if (!meeting) {
      throw new AppError("Meeting not found", 404);
    }
    if (before) await notifyAttendees(ids(before.attendeeIds), userId, `Meeting cancelled: ${before.title}`, `The meeting on ${when(before.startTime)} was cancelled.`, id);
    return { deleted: true };
  }
}

export const meetingService = new MeetingService();
