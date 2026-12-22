// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
// The email channel is replaced by a channel that records what it is given.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { type OutboxHandlerContext, OutboxRelay } from '@nestjs/outbox';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import {
  NOTIFICATION_CHANNEL_LIST,
  type NotificationChannel,
  type OutgoingMessage,
  PermanentNotificationError,
} from '../src/notifications/notification-channel.js';
import {
  NOTIFICATION_RETENTION_DAYS,
  NotificationRetention,
} from '../src/notifications/notification-retention.service.js';
import {
  NOTIFICATION_MAX_ATTEMPTS,
  NotificationSender,
} from '../src/notifications/notification-sender.service.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { Notifications } from '../src/notifications/notifications.service.js';

/** Every recipient and dedupe key made here carries the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

/** A channel that records every message; `failures` scripts errors by recipient. */
class CapturingChannel implements NotificationChannel {
  constructor(
    readonly name: 'email' | 'sms' = 'email',
    readonly address: 'email' | 'phone' = 'email',
  ) {}

  readonly sent: OutgoingMessage[] = [];
  /** Recipient of every send attempt, failed ones included. */
  readonly attempts: string[] = [];
  readonly failures = new Map<string, unknown[]>();

  send(message: OutgoingMessage): Promise<void> {
    this.attempts.push(message.to);
    const queue = this.failures.get(message.to);
    if (queue?.length) return Promise.reject(queue.shift());
    this.sent.push(message);
    return Promise.resolve();
  }

  to(recipient: string): OutgoingMessage[] {
    return this.sent.filter((m) => m.to === recipient);
  }

  /**
   * Send attempts to one recipient. Counted per recipient: the relay also
   * delivers what specs running in parallel queued (order emails).
   */
  callsTo(recipient: string): number {
    return this.attempts.filter((to) => to === recipient).length;
  }
}

/** The handler context the outbox gives, without the relay. */
const handlerContext = {
  processInTransaction: async (_tx: Transaction, work: () => unknown) => ({
    duplicate: false,
    result: await work(),
  }),
} as unknown as OutboxHandlerContext<Transaction>;

// Delivery goes through the outbox relay, which polls every second.
vi.setConfig({ testTimeout: 30_000 });

describe('Notifications (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let counter = 0;
  const channel = new CapturingChannel();
  const phones = new CapturingChannel('sms', 'phone');
  /** Phone numbers used here, E.164: random, so no other run has them. */
  const numbers: string[] = [];
  const phoneNumber = () => {
    const number = `+38067${String(randomInt(10_000_000)).padStart(7, '0')}`;
    numbers.push(number);
    return number;
  };
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};
  const emails: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const recipient = () => `${unique()}@example.com`;
  const as = (who: string) => ({
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
  });

  const staff = async (who: string, role: StaffRole, locale?: string) => {
    const email = `e2e-notifications-${who}-${randomUUID()}@example.com`;
    const user = await app.get(UsersService).create({
      email,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
    });
    if (locale) {
      await db.update(users).set({ locale }).where(eq(users.id, user.id));
    }
    userIds.push(user.id);
    // The API stores the address lower-cased.
    emails[who] = user.email;
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const enqueue = (to: string, extra: { dedupeKey?: string } = {}) =>
    db.transaction((tx) =>
      app.get(Notifications).enqueue(tx, {
        template: 'staff.test',
        to: { email: to },
        locale: 'en',
        variables: { name: 'Olena' },
        ...extra,
      }),
    );

  const rowsOf = (to: string) =>
    db.select().from(notifications).where(eq(notifications.recipient, to));

  /** A pending row without an outbox message, for driving the handler directly. */
  const pendingRow = async (to: string, attempts = 0) => {
    const [row] = await db
      .insert(notifications)
      .values({
        channel: 'email',
        template: 'staff.test',
        locale: 'en',
        recipient: to,
        variables: { name: 'Olena' },
        attempts,
      })
      .returning();
    return row!;
  };
  const handle = (id: string) =>
    app.get(NotificationSender).handle({ notificationId: id }, handlerContext);

  /** Runs the relay until `done` holds (the app's own relay races ours). */
  const untilDone = async (done: () => Promise<boolean>) => {
    const relay = app.get(OutboxRelay);
    for (let i = 0; i < 40; i++) {
      await relay.runOnce();
      if (await done()) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('The outbox did not deliver in time');
  };
  const untilSent = (to: string) =>
    untilDone(async () => (await rowsOf(to))[0]?.status === 'sent');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_CHANNEL_LIST)
      .useValue([channel, phones])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    await staff('owner', 'owner', 'uk');
    await staff('ownerEn', 'owner', 'en');
    await staff('admin', 'admin');
  });

  afterAll(async () => {
    if (!app) return;
    await db
      .delete(notifications)
      .where(like(notifications.recipient, `${TAG}-%`));
    await db
      .delete(notifications)
      .where(
        inArray(notifications.recipient, [
          ...Object.values(emails),
          ...numbers,
        ]),
      );
    if (userIds.length) {
      for (const id of userIds) await app.get(SessionStore).revokeAll(id);
      await db.delete(users).where(inArray(users.id, userIds));
    }
    await app.close();
  });

  describe('POST /notifications/test', () => {
    it('sends the test mail to the user in their language, as html and text', async () => {
      const res = await as('owner').post('/notifications/test').expect(202);
      expect(res.body).toEqual({ queued: true });
      await untilSent(emails.owner!);

      const [message] = channel.to(emails.owner!);
      expect(message).toBeDefined();
      expect(message!.subject).toBe('Тестовий лист від Flower Network');
      expect(message!.text).toContain('Вітаємо, E2E owner!');
      expect(message!.html).toContain('<html');
      expect(message!.html).toContain('E2E owner');
      const [row] = await rowsOf(emails.owner!);
      expect(row).toMatchObject({
        status: 'sent',
        channel: 'email',
        template: 'staff.test',
        locale: 'uk',
        attempts: 0,
      });
      expect(row!.sentAt).toBeInstanceOf(Date);
    });

    it('renders in English for an English user', async () => {
      await as('ownerEn').post('/notifications/test').expect(202);
      await untilSent(emails.ownerEn!);
      expect(channel.to(emails.ownerEn!)[0]!.subject).toBe(
        'Test email from Flower Network',
      );
    });

    it('sends to the address in the body instead', async () => {
      const to = recipient();
      await as('owner').post('/notifications/test', { email: to }).expect(202);
      await untilSent(to);
      expect(channel.to(to)).toHaveLength(1);
    });

    it('is refused without settings:manage and without a session', async () => {
      await as('admin').post('/notifications/test').expect(403);
      await request(app.getHttpServer())
        .post('/notifications/test')
        .expect(401);
    });

    it('rejects an invalid address', async () => {
      await as('owner')
        .post('/notifications/test', { email: 'not-an-email' })
        .expect(400);
    });

    it('sends the short text to a phone typed in the national form', async () => {
      const number = phoneNumber();
      const res = await as('owner')
        .post('/notifications/test', { phone: `0${number.slice(4)}` })
        .expect(202);
      expect(res.body).toEqual({ queued: true });
      await untilSent(number);

      const [message] = phones.to(number);
      expect(message!.shortText).toBe(
        'Тест Flower Network: повідомлення на телефон працюють.',
      );
      const [row] = await rowsOf(number);
      expect(row).toMatchObject({ channel: 'sms', status: 'sent' });
    });

    it('rejects a landline, and an email together with a phone', async () => {
      await as('owner')
        .post('/notifications/test', { phone: '+380 44 123 45 67' })
        .expect(400);
      await as('owner')
        .post('/notifications/test', {
          email: recipient(),
          phone: phoneNumber(),
        })
        .expect(400);
    });
  });

  describe('enqueue', () => {
    it('uses one channel: the email when there is one, else the phone', async () => {
      const to = recipient();
      const both = phoneNumber();
      const only = phoneNumber();
      for (const contact of [
        { email: to, phone: both },
        { email: null, phone: only },
      ]) {
        await db.transaction((tx) =>
          app.get(Notifications).enqueue(tx, {
            template: 'staff.test',
            to: contact,
            locale: 'en',
            variables: { name: 'Olena' },
          }),
        );
      }
      await untilSent(to);
      await untilSent(only);
      expect(channel.to(to)).toHaveLength(1);
      expect(phones.to(only)).toHaveLength(1);
      expect(await rowsOf(both)).toEqual([]);
    });

    it('sends once for a dedupe key used twice', async () => {
      const to = recipient();
      const key = `${unique()}:ready`;
      const first = await enqueue(to, { dedupeKey: key });
      const second = await enqueue(to, { dedupeKey: key });
      expect(first).not.toBeNull();
      expect(second).toBeNull();
      await untilSent(to);
      // Give a stray second message the time to show up.
      await app.get(OutboxRelay).runOnce();
      expect(await rowsOf(to)).toHaveLength(1);
      expect(channel.to(to)).toHaveLength(1);
    });

    it('records nothing when the caller transaction rolls back', async () => {
      const to = recipient();
      await expect(
        db.transaction(async (tx) => {
          await app.get(Notifications).enqueue(tx, {
            template: 'staff.test',
            to: { email: to },
            locale: 'en',
            variables: { name: 'Olena' },
          });
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await rowsOf(to)).toHaveLength(0);
    });

    it('rejects variables that do not match the template', async () => {
      const to = recipient();
      await expect(
        db.transaction((tx) =>
          app.get(Notifications).enqueue(tx, {
            template: 'staff.test',
            to: { email: to },
            locale: 'en',
            variables: {} as { name: string },
          }),
        ),
      ).rejects.toThrow(/Invalid variables/);
      expect(await rowsOf(to)).toHaveLength(0);
    });

    it('falls back to English for a locale without a catalog', async () => {
      const to = recipient();
      await db.transaction((tx) =>
        app.get(Notifications).enqueue(tx, {
          template: 'staff.test',
          to: { email: to },
          locale: 'xx-YY',
          variables: { name: 'Olena' },
        }),
      );
      await untilSent(to);
      // The network default locale (settings) comes first, English last.
      expect(channel.to(to)[0]!.subject).toMatch(
        /^(Test email from Flower Network|Тестовий лист від Flower Network)$/,
      );
    });
  });

  describe('delivery errors', () => {
    it('keeps the row pending on a transient error, counts it, and sends on the retry', async () => {
      const to = recipient();
      const row = await pendingRow(to);
      channel.failures.set(to, [
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
        Object.assign(new Error('try later'), { responseCode: 451 }),
      ]);

      await expect(handle(row.id)).rejects.toThrow('ECONNREFUSED');
      await expect(handle(row.id)).rejects.toThrow('Delivery failed');
      const [pending] = await rowsOf(to);
      expect(pending).toMatchObject({ status: 'pending', attempts: 2 });
      expect(pending!.lastError).toContain('try later');
      expect(pending!.sentAt).toBeNull();

      await handle(row.id);
      const [sent] = await rowsOf(to);
      expect(sent).toMatchObject({ status: 'sent', attempts: 2 });
      expect(channel.to(to)).toHaveLength(1);
    });

    it('marks the row failed on the last attempt without rethrowing', async () => {
      const to = recipient();
      const row = await pendingRow(to, NOTIFICATION_MAX_ATTEMPTS - 1);
      channel.failures.set(to, [new Error('still down')]);
      await handle(row.id);
      expect(await rowsOf(to)).toEqual([
        expect.objectContaining({
          status: 'failed',
          attempts: NOTIFICATION_MAX_ATTEMPTS,
        }),
      ]);
    });

    it.each([
      [
        'a channel permanent error',
        () => new PermanentNotificationError('rejected'),
      ],
      [
        'an SMTP 5xx answer',
        () => Object.assign(new Error('no such user'), { responseCode: 550 }),
      ],
    ])(
      'marks the row failed at once on %s and does not retry',
      async (_label, error) => {
        const to = recipient();
        const row = await pendingRow(to);
        channel.failures.set(to, [error()]);
        const before = channel.callsTo(to);
        await handle(row.id);
        const [failed] = await rowsOf(to);
        expect(failed).toMatchObject({ status: 'failed', attempts: 1 });
        expect(failed!.lastError).toBeTruthy();
        expect(channel.callsTo(to) - before).toBe(1);
        // A repeated message for a settled row does nothing.
        await handle(row.id);
        expect(channel.callsTo(to) - before).toBe(1);
      },
    );

    it('fails a row whose template is unknown', async () => {
      const to = recipient();
      const [row] = await db
        .insert(notifications)
        .values({
          channel: 'email',
          template: 'no.such',
          locale: 'en',
          recipient: to,
          variables: {},
        })
        .returning();
      await handle(row!.id);
      expect((await rowsOf(to))[0]).toMatchObject({ status: 'failed' });
    });

    it('retries a phone message the provider refused, without the number in the errors', async () => {
      const number = phoneNumber();
      const [row] = await db
        .insert(notifications)
        .values({
          channel: 'sms',
          template: 'staff.test',
          locale: 'en',
          recipient: number,
          variables: { name: 'Olena' },
        })
        .returning();
      phones.failures.set(number, [
        Object.assign(new Error('TurboSMS did not accept the message: 203'), {
          code: 'TURBOSMS_203',
        }),
      ]);
      await expect(handle(row!.id)).rejects.toThrow(
        'Delivery failed (Error TURBOSMS_203)',
      );
      const [pending] = await rowsOf(number);
      expect(pending).toMatchObject({ status: 'pending', attempts: 1 });
      expect(pending!.lastError).toContain('TURBOSMS_203');
      expect(pending!.lastError).not.toContain(number.slice(1));
      await handle(row!.id);
      expect((await rowsOf(number))[0]!.status).toBe('sent');
    });

    it('does not rethrow the SMTP message, which may quote the address', async () => {
      const to = recipient();
      const row = await pendingRow(to);
      channel.failures.set(to, [
        Object.assign(new Error(`451 <${to}> try later`), {
          responseCode: 451,
        }),
      ]);
      const error = await handle(row.id).catch((e: unknown) => e as Error);
      expect((error as Error).message).not.toContain(to);
      expect((await rowsOf(to))[0]!.lastError).toContain('try later');
    });

    it('completes without sending when the row is deleted before the relay runs', async () => {
      const to = recipient();
      await enqueue(to);
      await db.delete(notifications).where(eq(notifications.recipient, to));
      // Deliver the queued message the way the relay does.
      const relay = app.get(OutboxRelay);
      for (let i = 0; i < 5; i++) {
        await relay.runOnce();
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(channel.callsTo(to)).toBe(0);
    });

    it('retries later when another delivery holds the row lock', async () => {
      const to = recipient();
      const row = await pendingRow(to);
      const before = channel.callsTo(to);
      let error: unknown;
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(notifications)
          .where(eq(notifications.id, row.id))
          .for('update');
        error = await handle(row.id).catch((e: unknown) => e);
      });
      // Not completed: the outbox redelivers, so a failing holder cannot strand the row.
      expect(error).toBeInstanceOf(Error);
      expect(channel.callsTo(to)).toBe(before);
      const [after] = await rowsOf(to);
      expect(after!.status).toBe('pending');
      expect(after!.attempts).toBe(0);
    });

    it('does not send a row that is already sent', async () => {
      const to = recipient();
      const row = await pendingRow(to);
      await handle(row.id);
      const calls = channel.callsTo(to);
      await handle(row.id);
      expect(channel.callsTo(to)).toBe(calls);
    });
  });

  describe('retention', () => {
    it('deletes rows older than the retention period only', async () => {
      const oldTo = recipient();
      const freshTo = recipient();
      const old = await pendingRow(oldTo);
      await pendingRow(freshTo);
      const now = new Date();
      await db
        .update(notifications)
        .set({
          createdAt: new Date(
            now.getTime() - (NOTIFICATION_RETENTION_DAYS + 1) * 86_400_000,
          ),
        })
        .where(eq(notifications.id, old.id));
      const deleted = await app.get(NotificationRetention).deleteOld(now);
      expect(deleted).toBeGreaterThanOrEqual(1);
      expect(await rowsOf(oldTo)).toHaveLength(0);
      expect(await rowsOf(freshTo)).toHaveLength(1);
    });
  });
});

describe('Notifications switched off (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_CHANNEL_LIST)
      .useValue([])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('records nothing and says so', async () => {
    const db = app.get<Database>(DATABASE);
    const to = `${TAG}-off@example.com`;
    const id = await db.transaction((tx) =>
      app.get(Notifications).enqueue(tx, {
        template: 'staff.test',
        to: { email: to, phone: '067 123 45 67' },
        locale: 'en',
        variables: { name: 'Olena' },
      }),
    );
    expect(id).toBeNull();
    expect(
      await db
        .select()
        .from(notifications)
        .where(eq(notifications.recipient, to)),
    ).toHaveLength(0);
  });
});
