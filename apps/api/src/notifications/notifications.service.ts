import { Inject, Injectable, Logger } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { Transaction } from '../database/database.module.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { NotificationChannels } from './notification-channels.js';
import { NOTIFICATIONS_REQUESTED_TOPIC } from './notification-channel.js';
import { z } from 'zod';
import {
  InvalidNotificationError,
  type NotificationTemplateId,
  type NotificationVariables,
  parseVariables,
} from './notification-templates.js';
import { notifications } from './notifications.schema.js';

export interface EnqueueInput<T extends NotificationTemplateId> {
  template: T;
  /** Address on the default channel (an email address for `email`), at most 254 characters. */
  recipient: string;
  /** BCP 47 tag; unsupported ones fall back at render time. */
  locale: string;
  variables: NotificationVariables<T>;
  /** The order it is about: the row goes away with the order. */
  orderId?: string;
  /** Makes the call idempotent: a second enqueue with the same key records nothing. */
  dedupeKey?: string;
}

const recipientSchema = z.email().max(254);
const localeSchema = z.string().min(2).max(35);

export interface NotificationRequestedPayload {
  notificationId: string;
}

/**
 * The way other modules send a message (NTF-01). `enqueue` runs in the
 * caller's transaction, so the message exists exactly when the business
 * change that asked for it does; delivery happens afterwards, from the outbox.
 */
@Injectable()
export class Notifications {
  private readonly logger = new Logger(Notifications.name);

  constructor(
    @Inject(Outbox) private readonly outbox: AppOutbox,
    private readonly channels: NotificationChannels,
  ) {}

  /**
   * Validates the variables, recipient and locale (throws `InvalidNotificationError`: a bug of the
   * caller), records a `pending` notification on the default channel and
   * queues its delivery. Returns the notification id, or null when nothing
   * was recorded: notifications are off, or the `dedupeKey` was used before.
   */
  async enqueue<T extends NotificationTemplateId>(
    tx: Transaction,
    input: EnqueueInput<T>,
  ): Promise<string | null> {
    const variables = parseVariables(input.template, input.variables);
    // Only email exists today; a channel with other addresses validates its own.
    if (!recipientSchema.safeParse(input.recipient).success) {
      throw new InvalidNotificationError('Invalid recipient address');
    }
    if (!localeSchema.safeParse(input.locale).success) {
      throw new InvalidNotificationError('Invalid locale');
    }
    const channel = this.channels.default();
    if (!channel) return null;
    const [row] = await tx
      .insert(notifications)
      .values({
        channel: channel.name,
        template: input.template,
        locale: input.locale,
        recipient: input.recipient,
        variables,
        orderId: input.orderId,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning({ id: notifications.id });
    if (!row) {
      this.logger.debug(`Notification skipped, dedupe key already used`);
      return null;
    }
    const payload: NotificationRequestedPayload = { notificationId: row.id };
    await this.outbox.add(tx, {
      topic: NOTIFICATIONS_REQUESTED_TOPIC,
      key: row.id,
      payload,
    });
    return row.id;
  }
}
