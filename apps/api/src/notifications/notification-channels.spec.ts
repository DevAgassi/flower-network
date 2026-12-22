import { EmailChannel } from './email.channel.js';
import {
  createNotificationChannels,
  NotificationChannels,
} from './notification-channels.js';
import type { NotificationChannel } from './notification-channel.js';
import type { AppConfigService } from '../config/app-config.module.js';
import { PhoneChannel } from './phone.channel.js';

const channel = (name: string): NotificationChannel => ({
  name,
  address: 'email',
  send: () => Promise.resolve(),
});

describe('NotificationChannels', () => {
  it('is empty when notifications are off', () => {
    const channels = new NotificationChannels([]);
    expect(channels.enabled()).toEqual([]);
    expect(channels.get('email')).toBeUndefined();
  });

  it('keeps config order and finds by name', () => {
    const channels = new NotificationChannels([
      channel('sms'),
      channel('email'),
    ]);
    expect(channels.enabled().map((c) => c.name)).toEqual(['sms', 'email']);
    expect(channels.get('sms')?.name).toBe('sms');
  });

  it('builds the channels named by the config', () => {
    const values: Record<string, unknown> = {
      NOTIFICATION_CHANNELS: ['email'],
      SMTP_URL: 'smtp://localhost:1025',
      MAIL_FROM: 'a@example.com',
    };
    const config = { get: (key: string) => values[key] } as AppConfigService;
    const [built] = createNotificationChannels(config);
    expect(built).toBeInstanceOf(EmailChannel);
    values.NOTIFICATION_CHANNELS = [];
    expect(createNotificationChannels(config)).toEqual([]);
  });

  it.each(['fake', 'turbosms'])(
    'builds the phone channels over the %s provider',
    (provider) => {
      const values: Record<string, unknown> = {
        NOTIFICATION_CHANNELS: ['viber', 'sms'],
        SMS_PROVIDER: provider,
        SMTP_URL: 'smtp://localhost:1025',
        MAIL_FROM: 'a@example.com',
        TURBOSMS_TOKEN: 'token',
        TURBOSMS_SMS_SENDER: 'Flowers',
        TURBOSMS_VIBER_SENDER: 'Flowers',
        TURBOSMS_VIBER_TRANSACTIONAL: false,
      };
      const built = createNotificationChannels({
        get: (key: string) => values[key],
      } as AppConfigService);
      expect(built.map((c) => c.name)).toEqual(['viber', 'sms']);
      expect(built.every((c) => c instanceof PhoneChannel)).toBe(true);
    },
  );
});
