import { Inject, Injectable } from '@nestjs/common';
import type { AppConfigService } from '../config/app-config.module.js';
import { EmailChannel } from './email.channel.js';
import { FakePhoneGateway } from './fake-phone.gateway.js';
import {
  NOTIFICATION_CHANNEL_LIST,
  type NotificationChannel,
} from './notification-channel.js';
import { PhoneChannel } from './phone.channel.js';
import type { PhoneGateway } from './phone-gateway.js';
import { TurboSmsGateway } from './turbosms.gateway.js';

function createEmailChannel(config: AppConfigService): EmailChannel {
  return new EmailChannel({
    transport: config.get('SMTP_URL', { infer: true }),
    from: config.get('MAIL_FROM', { infer: true }),
  });
}

/** The provider of the `sms` and `viber` channels, chosen by `SMS_PROVIDER`. */
function createPhoneGateway(config: AppConfigService): PhoneGateway {
  switch (config.get('SMS_PROVIDER', { infer: true })) {
    case 'fake':
      return new FakePhoneGateway(createEmailChannel(config));
    case 'turbosms':
      return new TurboSmsGateway({
        token: config.get('TURBOSMS_TOKEN', { infer: true })!,
        smsSender: config.get('TURBOSMS_SMS_SENDER', { infer: true })!,
        viberSender: config.get('TURBOSMS_VIBER_SENDER', { infer: true }),
        viberTransactional: config.get('TURBOSMS_VIBER_TRANSACTIONAL', {
          infer: true,
        }),
      });
  }
}

/**
 * Builds the channels named by `NOTIFICATION_CHANNELS`, in config order. The
 * config schema guarantees the settings of every named channel (outside
 * production they default to Mailpit).
 */
export function createNotificationChannels(
  config: AppConfigService,
): NotificationChannel[] {
  return config.get('NOTIFICATION_CHANNELS', { infer: true }).map((name) => {
    switch (name) {
      case 'email':
        return createEmailChannel(config);
      case 'sms':
      case 'viber':
        return new PhoneChannel(name, createPhoneGateway(config));
    }
  });
}

/**
 * The enabled notification channels (ADR-5) in the order of
 * `NOTIFICATION_CHANNELS`: a new notification goes to the first one that can
 * reach the customer, a queued one is delivered by the channel of its row.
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
}
