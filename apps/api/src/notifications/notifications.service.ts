import { Inject, Injectable, Logger } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { Transaction } from '../database/database.module.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { NotificationChannels } from './notification-channels.js';
import {
  type AddressKind,
  NOTIFICATIONS_REQUESTED_TOPIC,
} from './notification-channel.js';
import { z } from 'zod';
import { SettingsService } from '../settings/settings.service.js';
import {
  InvalidNotificationError,
  type NotificationTemplateId,
  type NotificationVariables,
  parseVariables,
  phoneTiming,
} from './notification-templates.js';
import { notifications } from './notifications.schema.js';
import { toMobileNumber } from './phone-number.js';
import { nextDaytime } from './quiet-hours.js';

/** Where a person can be reached; what is unknown is left out or null. */
export interface NotificationContact {
  /** One email address, at most 254 characters. */
  email?: string | null;
  /** A phone number as the person typed it. */
  phone?: string | null;
}

export interface EnqueueInput<T extends NotificationTemplateId> {
  template: T;
  /** The message goes to one of these, over one channel. */
  to: NotificationContact;
  /** BCP 47 tag; unsupported ones fall back at render time. */
  locale: string;
  variables: NotificationVariables<T>;
  /** The order it is about: the row goes away with the order. */
  orderId?: string;
  /**
   * From this time on the message is wrong (a pickup deadline). A phone
   * message that the quiet hours would hold until then is not sent.
   */
  expiresAt?: Date;
  /** Makes the call idempotent: a second enqueue with the same key records nothing. */
  dedupeKey?: string;
}

const emailSchema = z.email().max(254);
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
    private readonly settings: SettingsService,
  ) {}

  /** Whether an enabled channel delivers to this kind of address. */
  reaches(address: AddressKind): boolean {
    return this.channels.enabled().some((c) => c.address === address);
  }

  /**
   * Validates the variables, email and locale (throws
   * `InvalidNotificationError`: a bug of the caller), records a `pending`
   * notification on the first enabled channel that can reach the contact and
   * queues its delivery. Returns the notification id, or null when nothing
   * was recorded: no channel reaches the contact, notifications are off, or
   * the `dedupeKey` was used before.
   */
  async enqueue<T extends NotificationTemplateId>(
    tx: Transaction,
    input: EnqueueInput<T>,
  ): Promise<string | null> {
    const variables = parseVariables(input.template, input.variables);
    // Emails are validated before they are stored. A phone number is kept as
    // typed, so an unusable one is no bug: `route` passes over it.
    if (input.to.email && !emailSchema.safeParse(input.to.email).success) {
      throw new InvalidNotificationError('Invalid recipient address');
    }
    if (!localeSchema.safeParse(input.locale).success) {
      throw new InvalidNotificationError('Invalid locale');
    }
    const route = await this.route(tx, input);
    if (!route) {
      this.logger.debug(
        `Notification ${input.template} skipped: no channel reaches the contact`,
      );
      return null;
    }
    const [row] = await tx
      .insert(notifications)
      .values({
        channel: route.channel,
        template: input.template,
        locale: input.locale,
        recipient: route.recipient,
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
      ...(route.sendAt && { availableAt: route.sendAt }),
    });
    return row.id;
  }

  /** The first enabled channel with an address of the contact and a text. */
  private async route(
    tx: Transaction,
    {
      template,
      to,
      expiresAt,
    }: {
      template: NotificationTemplateId;
      to: NotificationContact;
      expiresAt?: Date;
    },
  ): Promise<{ channel: string; recipient: string; sendAt?: Date } | null> {
    const timing = phoneTiming(template);
    for (const channel of this.channels.enabled()) {
      if (channel.address === 'email') {
        if (to.email) return { channel: channel.name, recipient: to.email };
      } else if (to.phone && timing) {
        const { country, timeZone } = await this.settings.read(tx);
        const recipient = toMobileNumber(to.phone, country);
        if (!recipient) continue;
        const now = new Date();
        const sendAt = timing === 'daytime' ? nextDaytime(now, timeZone) : now;
        if (sendAt <= now) return { channel: channel.name, recipient };
        if (expiresAt && sendAt >= expiresAt) continue;
        return { channel: channel.name, recipient, sendAt };
      }
    }
    return null;
  }
}
