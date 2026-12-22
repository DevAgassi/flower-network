// The second contact of an account and joining two accounts (IAM-09). The cart
// and the orders of a joined account: account-cart.e2e-spec.ts.
// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { desc, eq, inArray, or } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAX_SAVED_ENTRIES } from '../src/customers/address-book.contract.js';
import { sendEmailKey } from '../src/customers/customer-auth-limiter.js';
import {
  type CustomerLogin,
  CustomerLinks,
} from '../src/customers/customer-links.js';
import {
  customerSessionKey,
  CustomerSessionStore,
  RECENT_SIGN_IN_SECONDS,
} from '../src/customers/customer-session.store.js';
import {
  customerAddresses,
  customerRecipients,
  customers,
} from '../src/customers/customers.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  type AddressKind,
  NOTIFICATION_CHANNEL_LIST,
  type NotificationChannel,
} from '../src/notifications/notification-channel.js';
import { notifications } from '../src/notifications/notifications.schema.js';
import { REDIS } from '../src/redis/redis.module.js';

/** A channel that accepts everything and sends nothing. */
const silent = (name: string, address: AddressKind): NotificationChannel => ({
  name,
  address,
  send: async () => {},
});

describe('Contacts of a customer account (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let redis: Redis;
  const emails = new Set<string>();
  const phones = new Set<string>();
  const customerIds = new Set<string>();

  const newEmail = () => {
    const email = `e2e-contact-${randomUUID()}@example.com`;
    emails.add(email);
    return email;
  };
  const newPhone = () => {
    const phone = `+38068${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
    phones.add(phone);
    return phone;
  };

  const http = () => request(app.getHttpServer());
  /** The token of a new sign-in link, as if it came in the message. */
  const linkTo = (login: CustomerLogin) => app.get(CustomerLinks).create(login);

  const as = (id: string, token: string) => {
    const auth = { 'X-Customer-Token': token };
    return {
      id,
      token,
      /** The token of a link that this account sent to the new contact. */
      link: (login: CustomerLogin) =>
        app.get(CustomerLinks).create(login, { addTo: id }),
      ask: (body: object) =>
        http().post('/customer-auth/link').set(auth).send(body),
      close: () => http().delete('/customers/me').set(auth),
      me: () => http().get('/customers/me').set(auth),
      patch: (body: object) =>
        http().patch('/customers/me').set(auth).send(body),
      access: () => http().get('/customers/me/contacts').set(auth),
      add: (link: string, join?: boolean) =>
        http()
          .post('/customers/me/contacts')
          .set(auth)
          .send({ token: link, ...(join === undefined ? {} : { join }) }),
      remove: (kind: string) =>
        http().delete(`/customers/me/contacts/${kind}`).set(auth),
      save: (list: 'addresses' | 'recipients', body: object) =>
        http().post(`/customers/me/${list}`).set(auth).send(body).expect(201),
      list: async (list: 'addresses' | 'recipients') =>
        (await http().get(`/customers/me/${list}`).set(auth).expect(200)).body
          .items as Record<string, unknown>[],
    };
  };

  /** Signs in through the API with a link to the contact. */
  const signIn = async (login: CustomerLogin) => {
    const { body } = await http()
      .post('/customer-auth/verify')
      .send({ token: await linkTo(login) })
      .expect(201);
    customerIds.add(body.customer.id);
    return as(body.customer.id, body.token);
  };

  /** Makes a session look older than a recent sign-in. */
  const age = (token: string) =>
    redis.hset(
      customerSessionKey(createHash('sha256').update(token).digest('hex')),
      { createdAt: String(Date.now() - RECENT_SIGN_IN_SECONDS * 1000 - 1000) },
    );

  const rowsOf = (email: string, phone: string) =>
    db
      .select()
      .from(customers)
      .where(
        or(eq(customers.email, email), eq(customers.verifiedPhone, phone)),
      );

  const messagesTo = (recipient: string) =>
    db
      .select({
        template: notifications.template,
        variables: notifications.variables,
      })
      .from(notifications)
      .where(eq(notifications.recipient, recipient))
      .orderBy(desc(notifications.id));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_CHANNEL_LIST)
      .useValue([silent('email', 'email'), silent('viber', 'phone')])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    redis = app.get(REDIS);
  });

  afterAll(async () => {
    if (!app) return;
    for (const id of customerIds) {
      await app.get(CustomerSessionStore).revokeAll(id);
    }
    const contacts = [...emails, ...phones];
    if (contacts.length) {
      await db
        .delete(notifications)
        .where(inArray(notifications.recipient, contacts));
    }
    if (emails.size) {
      await db.delete(customers).where(inArray(customers.email, [...emails]));
      await redis.del(...[...emails].map(sendEmailKey));
    }
    if (phones.size) {
      await db
        .delete(customers)
        .where(inArray(customers.verifiedPhone, [...phones]));
    }
    await app.close();
  });

  describe('adding', () => {
    it('adds a phone to an email account; both sign in to it', async () => {
      const email = newEmail();
      const phone = newPhone();
      const me = await signIn({ email });
      expect((await me.access().expect(200)).body).toEqual({
        canAdd: true,
        canRemove: false,
      });

      const link = await me.link({ phone });
      const { body } = await me.add(link).expect(200);
      // Like a new account by phone, the empty contact phone is filled.
      expect(body).toMatchObject({
        id: me.id,
        email,
        verifiedPhone: phone,
        phone,
      });
      expect((await me.access().expect(200)).body).toEqual({
        canAdd: false,
        canRemove: true,
      });
      expect((await signIn({ phone })).id).toBe(me.id);
      expect((await signIn({ email })).id).toBe(me.id);

      expect((await messagesTo(email))[0]).toMatchObject({
        template: 'customer.contact_changed',
        variables: { change: 'added', contact: 'phone' },
      });
      // Spent.
      await me.add(link).expect(404);
    });

    it('adds an email to a phone account and sends no SMS about it', async () => {
      const email = newEmail();
      const phone = newPhone();
      const me = await signIn({ phone });
      await me.patch({ phone: '+380 44 111 22 33' }).expect(200);
      const { body } = await me.add(await me.link({ email })).expect(200);
      expect(body).toMatchObject({
        email,
        verifiedPhone: phone,
        phone: '+380 44 111 22 33',
      });
      expect(await messagesTo(phone)).toEqual([]);
      expect(await messagesTo(email)).toEqual([]);
    });

    it('accepts a contact the account already has', async () => {
      const email = newEmail();
      const me = await signIn({ email });
      const { body } = await me.add(await me.link({ email })).expect(200);
      expect(body.id).toBe(me.id);
      expect(await messagesTo(email)).toEqual([]);
    });

    it('takes a link only from the account that asked for it', async () => {
      const mine = await signIn({ phone: newPhone() });
      const stranger = await signIn({ email: newEmail() });
      // A stranger's link to their own mailbox, opened by the owner of an
      // account, must not give the account away; neither a sign-in link.
      for (const link of [
        await stranger.link({ email: newEmail() }),
        await linkTo({ email: newEmail() }),
      ]) {
        for (const join of [undefined, true]) {
          const { body } = await mine.add(link, join).expect(403);
          expect(body.code).toBe('link_of_other_account');
        }
      }
      expect((await mine.me().expect(200)).body.email).toBeNull();
    });

    it('needs a session, a recent sign-in and a live link', async () => {
      const email = newEmail();
      const phone = newPhone();
      const me = await signIn({ email });
      const link = await me.link({ phone });
      await http()
        .post('/customers/me/contacts')
        .send({ token: link })
        .expect(401);

      await me.add('x'.repeat(43)).expect(404);
      await me.add('short').expect(400);

      await age(me.token);
      expect((await me.access().expect(200)).body.canAdd).toBe(false);
      const refused = await me.add(link).expect(403);
      expect(refused.body.code).toBe('recent_sign_in_required');
      // The refusals spent nothing: the same link works after a new sign-in.
      await (await signIn({ email })).add(link).expect(200);
    });

    it('refuses a second contact of the same kind', async () => {
      const me = await signIn({ email: newEmail() });
      const link = await me.link({ email: newEmail() });
      const { body } = await me.add(link).expect(409);
      expect(body.code).toBe('contact_kind_taken');
    });

    it('spends a link once, also in two requests at the same time', async () => {
      const me = await signIn({ email: newEmail() });
      const link = await me.link({ phone: newPhone() });
      const statuses = (await Promise.all([me.add(link), me.add(link)])).map(
        (r) => r.status,
      );
      expect(statuses.sort()).toEqual([200, 404]);
    });

    it('gives a contact to one of two accounts that add it at once', async () => {
      const [a, b] = [
        await signIn({ email: newEmail() }),
        await signIn({ email: newEmail() }),
      ];
      const phone = newPhone();
      const [toA, toB] = [await a.link({ phone }), await b.link({ phone })];
      const statuses = (await Promise.all([a.add(toA), b.add(toB)])).map(
        (r) => r.status,
      );
      expect(statuses.sort()).toEqual([200, 409]);
    });

    it('survives a first sign-in with the same contact at the same time', async () => {
      for (let i = 0; i < 5; i++) {
        const email = newEmail();
        const phone = newPhone();
        const me = await signIn({ email });
        const link = await me.link({ phone });
        const [added, other] = await Promise.all([
          me.add(link),
          signIn({ phone }),
        ]);
        if (added.status === 200) {
          expect(other.id).toBe(me.id);
        } else {
          expect(added.status).toBe(409);
          expect(added.body.code).toBe('other_account');
          expect(other.id).not.toBe(me.id);
        }
        await other.me().expect(200);
      }
    });
  });

  describe('the link', () => {
    it.each([
      ['contact', 'customer.contact_link', '/uk/account/contact/confirm'],
      ['sign_in', 'customer.sign_in_link', '/uk/account/sign-in/confirm'],
    ])('with purpose %s opens its page', async (purpose, template, path) => {
      const email = newEmail();
      const me = await signIn({ phone: newPhone() });
      await me.ask({ email, purpose, locale: 'uk' }).expect(202);
      const [message] = await messagesTo(email);
      expect(message!.template).toBe(template);
      const url = new URL((message!.variables as { url: string }).url);
      expect(url.pathname).toBe(path);

      // Either link signs in: using up the limit with one kind must not keep
      // the owner of the contact out.
      const { body } = await http()
        .post('/customer-auth/verify')
        .send({ token: url.hash.slice(1) })
        .expect(201);
      customerIds.add(body.customer.id);
    });

    it('adds the contact to the account that asked for it', async () => {
      const email = newEmail();
      const me = await signIn({ phone: newPhone() });
      await me.ask({ email, purpose: 'contact' }).expect(202);
      const [message] = await messagesTo(email);
      const { url } = message!.variables as { url: string };
      const { body } = await me.add(new URL(url).hash.slice(1)).expect(200);
      expect(body).toMatchObject({ id: me.id, email });
    });

    it('needs a recent session for the purpose contact', async () => {
      const email = newEmail();
      const body = { email, purpose: 'contact' };
      await http().post('/customer-auth/link').send(body).expect(401);
      const me = await signIn({ phone: newPhone() });
      await age(me.token);
      const refused = await me.ask(body).expect(403);
      expect(refused.body.code).toBe('recent_sign_in_required');
      expect(await messagesTo(email)).toEqual([]);
      // A sign-in link needs none, whatever session comes with the request.
      await me.ask({ email }).expect(202);
    });
  });

  describe('joining', () => {
    const home = {
      address: 'Khreshchatyk 1',
      latitude: 50.45,
      longitude: 30.52,
    };
    const work = { address: 'Velyka 7', latitude: 50.44, longitude: 30.51 };

    it('asks first, then moves everything into the signed-in account', async () => {
      const email = newEmail();
      const phone = newPhone();
      const me = await signIn({ email });
      await me.patch({ name: 'Olena' }).expect(200);
      await me.save('addresses', home);
      await me.save('recipients', { name: 'Iryna', phone: '067 111 11 11' });

      const other = await signIn({ phone });
      await other.patch({ name: 'O.', locale: 'uk' }).expect(200);
      await other.save('addresses', { ...home, label: 'Home' });
      await other.save('addresses', work);
      await other.save('recipients', { name: 'iryna', phone: '0671111111' });
      await other.save('recipients', { name: 'Taras', phone: '0672222222' });

      const link = await me.link({ phone });
      const asked = await me.add(link).expect(409);
      expect(asked.body.code).toBe('other_account');
      await other.me().expect(200);

      const { body } = await me.add(link, true).expect(200);
      expect(body).toEqual({
        id: me.id,
        email,
        verifiedPhone: phone,
        name: 'Olena',
        phone,
        locale: 'uk',
      });
      await other.me().expect(401);
      expect((await rowsOf(email, phone)).map((c) => c.id)).toEqual([me.id]);

      const addresses = await me.list('addresses');
      expect(addresses).toHaveLength(2);
      expect(addresses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ ...home, label: 'Home' }),
          expect.objectContaining(work),
        ]),
      );
      expect((await me.list('recipients')).map((r) => r.name).sort()).toEqual([
        'Iryna',
        'Taras',
      ]);
      expect((await messagesTo(email))[0]).toMatchObject({
        variables: { change: 'joined', contact: 'phone' },
      });
      expect((await signIn({ phone })).id).toBe(me.id);
    });

    it('refuses an account with both contacts, even with join', async () => {
      const phone = newPhone();
      const other = await signIn({ email: newEmail() });
      await other.add(await other.link({ phone })).expect(200);

      const me = await signIn({ email: newEmail() });
      const link = await me.link({ phone });
      for (const join of [undefined, true]) {
        const { body } = await me.add(link, join).expect(409);
        expect(body.code).toBe('accounts_conflict');
      }
      // The way out: the other account gives up its email.
      await other.remove('email').expect(204);
      await me.add(link, true).expect(200);
    });

    it('changes nothing when the address book would overflow', async () => {
      const phone = newPhone();
      const me = await signIn({ email: newEmail() });
      const other = await signIn({ phone });
      const fill = (customerId: string, count: number) =>
        db.insert(customerRecipients).values(
          Array.from({ length: count }, (_, i) => ({
            customerId,
            name: `${customerId} ${i}`,
            phone: '0671234567',
          })),
        );
      await fill(me.id, MAX_SAVED_ENTRIES - 1);
      await fill(other.id, 2);
      await other.save('addresses', home);

      const link = await me.link({ phone });
      const { body } = await me.add(link, true).expect(409);
      expect(body.code).toBe('address_book_full');
      expect(await other.list('addresses')).toHaveLength(1);
      expect(await other.list('recipients')).toHaveLength(2);

      await db
        .delete(customerRecipients)
        .where(eq(customerRecipients.name, `${other.id} 0`));
      await me.add(link, true).expect(200);
      expect(await me.list('recipients')).toHaveLength(MAX_SAVED_ENTRIES);
    });

    it('leaves one account when both join each other at the same time', async () => {
      for (let i = 0; i < 5; i++) {
        const email = newEmail();
        const phone = newPhone();
        const a = await signIn({ email });
        const b = await signIn({ phone });
        await a.save('addresses', home);
        await b.save('addresses', work);
        const [toPhone, toEmail] = [
          await a.link({ phone }),
          await b.link({ email }),
        ];
        const statuses = (
          await Promise.all([a.add(toPhone, true), b.add(toEmail, true)])
        ).map((r) => r.status);
        // The account of the slower one is gone, and its session with it.
        expect(statuses.sort()).toEqual([200, 401]);

        const rows = await rowsOf(email, phone);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ email, verifiedPhone: phone });
        expect(
          await db
            .select()
            .from(customerAddresses)
            .where(eq(customerAddresses.customerId, rows[0]!.id)),
        ).toHaveLength(2);
      }
    });
  });

  /** An account with both contacts and a session by each. */
  const withBoth = async () => {
    const email = newEmail();
    const phone = newPhone();
    const byEmail = await signIn({ email });
    await byEmail.add(await byEmail.link({ phone })).expect(200);
    return { email, phone, byEmail, byPhone: await signIn({ phone }) };
  };

  describe('deleting an account with both contacts', () => {
    it('needs a recent sign-in by the email', async () => {
      const { byEmail, byPhone } = await withBoth();
      await age(byEmail.token);
      for (const session of [byPhone, byEmail]) {
        const { body } = await session.close().expect(403);
        expect(body.code).toBe('recent_email_sign_in_required');
      }
      const { email } = (await byEmail.me().expect(200)).body;
      await (await signIn({ email })).close().expect(204);
      await byPhone.me().expect(401);
    });

    it('is refused to a phone that is being removed at the same time', async () => {
      for (let i = 0; i < 5; i++) {
        const { byEmail, byPhone } = await withBoth();
        const [removed, closed] = await Promise.all([
          byEmail.remove('phone'),
          byPhone.close(),
        ]);
        expect(removed.status).toBe(204);
        expect([401, 403]).toContain(closed.status);
        await byEmail.me().expect(200);
      }
    });
  });

  describe('removing', () => {
    it('is not undone by the removed phone at the same time', async () => {
      for (let i = 0; i < 5; i++) {
        const { phone, byEmail, byPhone } = await withBoth();
        const link = await byPhone.link({ phone });
        const [removed] = await Promise.all([
          byEmail.remove('phone'),
          byPhone.add(link),
        ]);
        expect(removed.status).toBe(204);
        const { body } = await byEmail.me().expect(200);
        expect(body.verifiedPhone).toBeNull();
      }
    });

    it('removes the phone, ends the other sessions and frees the number', async () => {
      const { email, phone, byEmail, byPhone } = await withBoth();
      await byEmail.remove('phone').expect(204);
      const { body } = await byEmail.me().expect(200);
      // The contact phone of the profile stays: it is no login.
      expect(body).toMatchObject({ email, verifiedPhone: null, phone });
      await byPhone.me().expect(401);
      expect((await messagesTo(email))[0]).toMatchObject({
        variables: { change: 'removed', contact: 'phone' },
      });
      expect((await signIn({ phone })).id).not.toBe(byEmail.id);
      // Again: nothing left to remove.
      await byEmail.remove('phone').expect(204);
    });

    it('needs a recent sign-in by the email, for either contact', async () => {
      const { byEmail, byPhone } = await withBoth();
      expect((await byPhone.access().expect(200)).body.canRemove).toBe(false);
      await age(byEmail.token);
      for (const session of [byPhone, byEmail]) {
        for (const kind of ['email', 'phone']) {
          const { body } = await session.remove(kind).expect(403);
          expect(body.code).toBe('recent_email_sign_in_required');
        }
      }
      await byPhone.me().expect(200);
    });

    it('keeps the last contact', async () => {
      const me = await signIn({ email: newEmail() });
      const { body } = await me.remove('email').expect(409);
      expect(body.code).toBe('last_contact');
      await me.remove('fax').expect(400);
    });
  });
});
