import { meetingService } from "../services/meeting.service.js";
import { jsonController } from "../utils/controller.js";
import type { ListMeetingsQuery } from "../validation/meeting.validation.js";

export class MeetingController {
  list = jsonController(200, "Meetings fetched successfully", ({ req }) =>
    meetingService.list(req.query as unknown as ListMeetingsQuery, req.user?.id, req.user?.role),
  );

  create = jsonController(201, "Meeting created successfully", ({ req }) =>
    meetingService.create(req.body, req.user?.id),
  );

  getById = jsonController(200, "Meeting fetched successfully", ({ req }) =>
    meetingService.getById(req.params.id, req.user?.id, req.user?.role),
  );

  update = jsonController(200, "Meeting updated successfully", ({ req }) =>
    meetingService.update(req.params.id, req.body, req.user?.id),
  );

  delete = jsonController(200, "Meeting deleted successfully", ({ req }) =>
    meetingService.delete(req.params.id, req.user?.id),
  );
}

export const meetingController = new MeetingController();
