import type { Outbox } from '@nestjs/outbox';
import type { Transaction } from '../database/database.module.js';
import { NotificationChannels } from './notification-channels.js';
import { InvalidNotificationError } from './notification-templates.js';
import { Notifications } from './notifications.service.js';

const channels = new NotificationChannels([
  { name: 'email', send: () => Promise.resolve() },
]);
const tx = {
  insert: vi.fn(() => {
    throw new Error('must not insert');
  }),
} as unknown as Transaction;
const service = new Notifications({} as Outbox<Transaction>, channels);

const input = {
  template: 'staff.test' as const,
  recipient: 'olena@example.com',
  locale: 'en',
  variables: { name: 'Olena' },
};

describe('Notifications.enqueue validation', () => {
  it.each([
    ['not an address', { recipient: 'not an address' }],
    ['two addresses', { recipient: 'a@example.com, b@example.com' }],
    [
      'a header injection',
      { recipient: 'a@example.com\r\nBcc: b@example.com' },
    ],
    ['an empty locale', { locale: '' }],
    ['a long recipient', { recipient: `${'a'.repeat(250)}@example.com` }],
  ])('rejects %s before touching the database', async (_label, patch) => {
    await expect(service.enqueue(tx, { ...input, ...patch })).rejects.toThrow(
      InvalidNotificationError,
    );
  });
});
