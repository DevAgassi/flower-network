import type { Outbox } from '@nestjs/outbox';
import type { Transaction } from '../database/database.module.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { AddressKind } from './notification-channel.js';
import { NotificationChannels } from './notification-channels.js';
import { InvalidNotificationError } from './notification-templates.js';
import { type EnqueueInput, Notifications } from './notifications.service.js';

const ADDRESS: Record<string, AddressKind> = {
  email: 'email',
  sms: 'phone',
  viber: 'phone',
};

/** The service with the named channels, on a transaction that records inserts. */
function setup(names: string[]) {
  const rows: { channel: string; recipient: string }[] = [];
  const tx = {
    insert: () => ({
      values: (row: { channel: string; recipient: string }) => {
        rows.push(row);
        return {
          onConflictDoNothing: () => ({
            returning: () => Promise.resolve([{ id: 'n1' }]),
          }),
        };
      },
    }),
  } as unknown as Transaction;
  const read = vi
    .fn()
    .mockResolvedValue({ country: 'UA', timeZone: 'Europe/Kyiv' });
  const add = vi.fn().mockResolvedValue(undefined);
  const service = new Notifications(
    { add } as unknown as Outbox<Transaction>,
    new NotificationChannels(
      names.map((name) => ({
        name,
        address: ADDRESS[name]!,
        send: () => Promise.resolve(),
      })),
    ),
    { read } as unknown as SettingsService,
  );
  return { service, tx, rows, read, add };
}

const input: EnqueueInput<'staff.test'> = {
  template: 'staff.test',
  to: { email: 'olena@example.com' },
  locale: 'en',
  variables: { name: 'Olena' },
};

describe('Notifications.enqueue validation', () => {
  it.each([
    ['not an address', { to: { email: 'not an address' } }],
    ['two addresses', { to: { email: 'a@example.com, b@example.com' } }],
    [
      'a header injection',
      { to: { email: 'a@example.com\r\nBcc: b@example.com' } },
    ],
    ['an empty locale', { locale: '' }],
    ['a long recipient', { to: { email: `${'a'.repeat(250)}@example.com` } }],
  ])('rejects %s before touching the database', async (_label, patch) => {
    const { service, tx, rows } = setup(['email']);
    await expect(service.enqueue(tx, { ...input, ...patch })).rejects.toThrow(
      InvalidNotificationError,
    );
    expect(rows).toEqual([]);
  });
});

describe('Notifications.enqueue channel choice', () => {
  const email = 'olena@example.com';
  const phone = '067 123-45-67';
  const PHONE = '+380671234567';

  it.each([
    ['email first', ['email', 'sms'], { email, phone }, ['email', email]],
    ['no email', ['email', 'sms'], { email: null, phone }, ['sms', PHONE]],
    ['phone first', ['viber', 'email'], { email, phone }, ['viber', PHONE]],
    ['no phone', ['sms', 'email'], { email, phone: null }, ['email', email]],
    [
      'a landline',
      ['sms', 'email'],
      { email, phone: '044 123 45 67' },
      ['email', email],
    ],
    ['two phone channels', ['sms', 'viber'], { phone }, ['sms', PHONE]],
  ])('picks one channel: %s', async (_label, names, to, expected) => {
    const { service, tx, rows, add } = setup(names);
    expect(await service.enqueue(tx, { ...input, to })).toBe('n1');
    expect(rows.map((row) => [row.channel, row.recipient])).toEqual([expected]);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['notifications are off', [], { email, phone }],
    ['there is no channel for the phone', ['email'], { phone }],
    ['there is no channel for the email', ['sms'], { email }],
    ['the number is unusable', ['sms'], { phone: '12345' }],
    ['there is no contact', ['email', 'sms'], {}],
  ])('records nothing when %s', async (_label, names, to) => {
    const { service, tx, rows, add } = setup(names);
    expect(await service.enqueue(tx, { ...input, to })).toBeNull();
    expect(rows).toEqual([]);
    expect(add).not.toHaveBeenCalled();
  });

  it('does not send a template without a short text to a phone', async () => {
    const { service, tx, rows } = setup(['sms', 'email']);
    const receipt: EnqueueInput<'order.fiscal_receipt'> = {
      template: 'order.fiscal_receipt',
      to: { email, phone },
      locale: 'en',
      variables: {
        number: 'R123456789',
        name: 'Olena',
        orderUrl: 'https://shop.example.com/x',
        fiscalNumber: 'TEST-1',
        registeredAt: '2026-12-22T10:00:00Z',
        total: '12000',
        currency: 'UAH',
        lines: [{ name: 'Rose', quantity: 1, amount: '12000' }],
        timeZone: 'Europe/Kyiv',
      },
    };
    await service.enqueue(tx, receipt);
    expect(rows.map((row) => row.channel)).toEqual(['email']);
    expect(await service.enqueue(tx, { ...receipt, to: { phone } })).toBeNull();
  });

  it('knows which addresses the enabled channels reach', () => {
    const { service } = setup(['viber']);
    expect(service.reaches('phone')).toBe(true);
    expect(service.reaches('email')).toBe(false);
  });

  it('reads the network country on the transaction, and only for a phone', async () => {
    const { service, tx, read } = setup(['email', 'sms']);
    await service.enqueue(tx, { ...input, to: { email, phone } });
    expect(read).not.toHaveBeenCalled();
    await service.enqueue(tx, { ...input, to: { phone } });
    expect(read).toHaveBeenCalledExactlyOnceWith(tx);
  });
});

describe('Notifications.enqueue quiet hours', () => {
  const to = { phone: '067 123-45-67' };
  // 23:00 in Kyiv; the quiet hours end at 06:00Z.
  const NIGHT = new Date('2026-12-05T21:00:00.000Z');
  const MORNING = new Date('2026-12-06T06:00:00.000Z');
  const cancelled: EnqueueInput<'order.cancelled'> = {
    template: 'order.cancelled',
    to,
    locale: 'en',
    variables: {
      number: 'R1',
      name: 'Olena',
      orderUrl: 'https://shop.example.com/x',
      reason: 'store',
    },
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NIGHT });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a phone message that can wait until the morning', async () => {
    const { service, tx, add } = setup(['sms']);
    await service.enqueue(tx, cancelled);
    expect(add.mock.calls[0]![1]).toMatchObject({ availableAt: MORNING });
  });

  it('sends emails, urgent messages and daytime messages at once', async () => {
    const { service, tx, add } = setup(['email', 'sms']);
    await service.enqueue(tx, {
      ...cancelled,
      to: { email: 'olena@example.com' },
    });
    await service.enqueue(tx, { ...input, to });
    vi.setSystemTime(MORNING);
    await service.enqueue(tx, cancelled);
    expect(add).toHaveBeenCalledTimes(3);
    for (const [, message] of add.mock.calls) {
      expect(message).not.toHaveProperty('availableAt');
    }
  });

  it('passes over the phone when the message would come too late', async () => {
    const late = { ...cancelled, expiresAt: MORNING };
    const phoneOnly = setup(['sms']);
    expect(await phoneOnly.service.enqueue(phoneOnly.tx, late)).toBeNull();
    const both = setup(['sms', 'email']);
    await both.service.enqueue(both.tx, {
      ...late,
      to: { ...to, email: 'olena@example.com' },
    });
    expect(both.rows.map((row) => row.channel)).toEqual(['email']);
    const inTime = setup(['sms']);
    await inTime.service.enqueue(inTime.tx, {
      ...cancelled,
      expiresAt: new Date(MORNING.getTime() + 1),
    });
    expect(inTime.rows).toHaveLength(1);
  });
});
