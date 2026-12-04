import { EmailChannel } from './email.channel.js';
import {
  createNotificationChannels,
  NotificationChannels,
} from './notification-channels.js';
import type { NotificationChannel } from './notification-channel.js';
import type { AppConfigService } from '../config/app-config.module.js';

const channel = (name: string): NotificationChannel => ({
  name,
  send: () => Promise.resolve(),
});

describe('NotificationChannels', () => {
  it('is empty when notifications are off', () => {
    const channels = new NotificationChannels([]);
    expect(channels.default()).toBeUndefined();
    expect(channels.get('email')).toBeUndefined();
  });

  it('keeps config order and finds by name', () => {
    const channels = new NotificationChannels([
      channel('email'),
      channel('sms'),
    ]);
    expect(channels.default()?.name).toBe('email');
    expect(channels.get('sms')?.name).toBe('sms');
    expect(channels.enabled()).toHaveLength(2);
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
});
