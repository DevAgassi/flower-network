import { Inject, Injectable } from '@nestjs/common';
import type { AppConfigService } from '../config/app-config.module.js';
import { EmailChannel } from './email.channel.js';
import {
  NOTIFICATION_CHANNEL_LIST,
  type NotificationChannel,
} from './notification-channel.js';

/**
 * Builds the channels named by `NOTIFICATION_CHANNELS`, in config order. The
 * config schema guarantees `SMTP_URL` and `MAIL_FROM` (they default outside
 * production).
 */
export function createNotificationChannels(
  config: AppConfigService,
): NotificationChannel[] {
  return config.get('NOTIFICATION_CHANNELS', { infer: true }).map((name) => {
    switch (name) {
      case 'email':
        return new EmailChannel({
          transport: config.get('SMTP_URL', { infer: true }),
          from: config.get('MAIL_FROM', { infer: true }),
        });
    }
  });
}

/**
 * The enabled notification channels by name (ADR-5). The first in
 * `NOTIFICATION_CHANNELS` is the default for new notifications; the others
 * stay reachable by name so rows already queued on them are still delivered.
 */
@Injectable()
export class NotificationChannels {
  constructor(
    @Inject(NOTIFICATION_CHANNEL_LIST)
    private readonly list: NotificationChannel[],
  ) {}

  enabled(): readonly NotificationChannel[] {
    return this.list;
  }

  get(name: string): NotificationChannel | undefined {
    return this.list.find((c) => c.name === name);
  }

  /** The channel new notifications go to; undefined when notifications are off. */
  default(): NotificationChannel | undefined {
    return this.list[0];
  }
}
