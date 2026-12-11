import {
  NotificationProviderConfigModel,
  type NotificationChannelManaged,
  type NotificationProviderConfig,
} from "../models/notification-provider-config.model.js";

export class NotificationProviderConfigRepository {
  /** Status only — no secret field, safe to send to the Admin UI. */
  async list() {
    return NotificationProviderConfigModel.find({}).lean();
  }

  async findByChannel(channel: NotificationChannelManaged) {
    return NotificationProviderConfigModel.findOne({ channel }).lean();
  }

  /** Pulls in the encrypted secret field(s); only ever called right before a send. */
  async findByChannelWithSecrets(channel: NotificationChannelManaged) {
    return NotificationProviderConfigModel.findOne({ channel }).select("+smtpPassword +whatsappToken").lean();
  }

  async upsert(channel: NotificationChannelManaged, data: Partial<NotificationProviderConfig>) {
    return NotificationProviderConfigModel.findOneAndUpdate(
      { channel },
      { $set: data },
      { upsert: true, new: true, runValidators: true },
    ).lean();
  }
}

export const notificationProviderConfigRepository = new NotificationProviderConfigRepository();
