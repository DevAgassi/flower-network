// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAX_SAVED_ENTRIES } from '../src/customers/address-book.contract.js';
import { CustomerSessionStore } from '../src/customers/customer-session.store.js';
import {
  customerAddresses,
  customerRecipients,
  customers,
} from '../src/customers/customers.schema.js';
import { CustomersService } from '../src/customers/customers.service.js';
import { DATABASE, type Database } from '../src/database/database.module.js';

const HOME = {
  label: 'Home',
  address: 'Khreshchatyk 1, flat 5',
  latitude: 50.4501,
  longitude: 30.5234,
};
const MUM = { name: 'Olena K', phone: '+380 50 123 45 67' };
const UNKNOWN = '0193a1b2-0000-7000-8000-000000000000';

describe('Customer address book (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const customerIds: string[] = [];

  const newCustomer = async () => {
    const { id } = await app
      .get(CustomersService)
      .signIn({ email: `e2e-book-${randomUUID()}@example.com` });
    customerIds.push(id);
    const { token } = await app.get(CustomerSessionStore).create(id, 'email');
    const send = (
      method: 'get' | 'post' | 'put' | 'delete',
      url: string,
      body?: object,
    ) =>
      request(app.getHttpServer())
        [method](`/customers/me${url}`)
        .set('X-Customer-Token', token)
        .send(body);
    return {
      id,
      get: (url: string) => send('get', url),
      post: (url: string, body: object) => send('post', url, body),
      put: (url: string, body: object) => send('put', url, body),
      delete: (url: string) => send('delete', url),
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
  });

  afterAll(async () => {
    if (!app) return;
    for (const id of customerIds) {
      await app.get(CustomerSessionStore).revokeAll(id);
    }
    if (customerIds.length) {
      // The entries go with their customer (ON DELETE CASCADE).
      await db.delete(customers).where(inArray(customers.id, customerIds));
    }
    await app.close();
  });

  it('needs a customer session', async () => {
    for (const list of ['addresses', 'recipients']) {
      const url = `/customers/me/${list}`;
      const http = request(app.getHttpServer());
      await http.get(url).expect(401);
      await http.post(url).send({}).expect(401);
      await http.put(`${url}/${UNKNOWN}`).send({}).expect(401);
      await http.delete(`${url}/${UNKNOWN}`).expect(401);
    }
  });

  describe('addresses', () => {
    it('saves, lists newest first, replaces and deletes', async () => {
      const me = await newCustomer();
      expect((await me.get('/addresses').expect(200)).body).toEqual({
        items: [],
      });

      const home = await me.post('/addresses', HOME).expect(201);
      expect(home.body).toEqual({ id: expect.any(String), ...HOME });
      const { label: _label, ...unnamed } = HOME;
      const work = await me
        .post('/addresses', { ...unnamed, address: '  Volodymyrska 60 ' })
        .expect(201);
      expect(work.body).toMatchObject({
        label: null,
        address: 'Volodymyrska 60',
      });
      const list = await me.get('/addresses').expect(200);
      expect(list.body.items).toEqual([work.body, home.body]);

      // The whole entry is replaced: no label in the body clears it.
      const moved = { address: 'Sichovykh 7', latitude: -10.5, longitude: 20 };
      const replaced = await me
        .put(`/addresses/${home.body.id.toUpperCase()}`, moved)
        .expect(200);
      expect(replaced.body).toEqual({
        id: home.body.id,
        label: null,
        ...moved,
      });

      await me.delete(`/addresses/${work.body.id}`).expect(204);
      await me.delete(`/addresses/${work.body.id}`).expect(404);
      const left = await me.get('/addresses').expect(200);
      expect(left.body.items).toEqual([replaced.body]);
    });

    it('returns the saved entry for the same text and point, with a newly given label', async () => {
      const me = await newCustomer();
      const first = await me.post('/addresses', HOME).expect(201);
      const { label: _label, ...unnamed } = HOME;

      const again = await me
        .post('/addresses', {
          ...unnamed,
          address: 'khreshchatyk 1,  FLAT 5',
        })
        .expect(201);
      expect(again.body).toEqual(first.body);

      const renamed = await me
        .post('/addresses', { ...HOME, label: 'Mum' })
        .expect(201);
      expect(renamed.body).toEqual({ ...first.body, label: 'Mum' });

      // Another point is another address.
      await me.post('/addresses', { ...HOME, latitude: 50.46 }).expect(201);
      const list = await me.get('/addresses').expect(200);
      expect(list.body.items).toHaveLength(2);
    });

    it('rejects invalid entries', async () => {
      const me = await newCustomer();
      const { id } = (await me.post('/addresses', HOME).expect(201)).body;
      const { latitude: _latitude, ...noPoint } = HOME;
      for (const body of [
        {},
        noPoint,
        { ...HOME, address: '   ' },
        { ...HOME, address: 'x'.repeat(501) },
        { ...HOME, label: '' },
        { ...HOME, label: 'x'.repeat(101) },
        { ...HOME, latitude: 90.1 },
        { ...HOME, longitude: '30' },
      ]) {
        await me.post('/addresses', body).expect(400);
        await me.put(`/addresses/${id}`, body).expect(400);
      }
      await me.put('/addresses/not-a-uuid', HOME).expect(400);
      await me.delete('/addresses/not-a-uuid').expect(400);
    });
  });

  describe('recipients', () => {
    it('saves, lists newest first, replaces and deletes', async () => {
      const me = await newCustomer();
      const mum = await me.post('/recipients', MUM).expect(201);
      expect(mum.body).toEqual({ id: expect.any(String), ...MUM });
      const boss = await me
        .post('/recipients', { name: 'Boss', phone: '0441234567' })
        .expect(201);
      const list = await me.get('/recipients').expect(200);
      expect(list.body.items).toEqual([boss.body, mum.body]);

      const changed = { name: 'Olena Koval', phone: '+380 67 000 00 01' };
      const replaced = await me
        .put(`/recipients/${mum.body.id}`, changed)
        .expect(200);
      expect(replaced.body).toEqual({ id: mum.body.id, ...changed });

      await me.delete(`/recipients/${boss.body.id}`).expect(204);
      await me.delete(`/recipients/${boss.body.id}`).expect(404);
      const left = await me.get('/recipients').expect(200);
      expect(left.body.items).toEqual([replaced.body]);
    });

    it('returns the saved entry for the same name and phone digits', async () => {
      const me = await newCustomer();
      const first = await me.post('/recipients', MUM).expect(201);
      const again = await me
        .post('/recipients', { name: 'olena k', phone: '+380(50)123-45-67' })
        .expect(201);
      expect(again.body).toEqual(first.body);
    });

    it('rejects invalid entries', async () => {
      const me = await newCustomer();
      for (const body of [
        {},
        { ...MUM, name: ' ' },
        { ...MUM, name: 'x'.repeat(201) },
        { ...MUM, phone: 'call me' },
        { name: MUM.name },
      ]) {
        await me.post('/recipients', body).expect(400);
      }
    });
  });

  it("answers 404 for another customer's entries and leaves them alone", async () => {
    const [owner, stranger] = [await newCustomer(), await newCustomer()];
    const address = (await owner.post('/addresses', HOME).expect(201)).body;
    const recipient = (await owner.post('/recipients', MUM).expect(201)).body;

    await stranger.put(`/addresses/${address.id}`, HOME).expect(404);
    await stranger.delete(`/addresses/${address.id}`).expect(404);
    await stranger.put(`/recipients/${recipient.id}`, MUM).expect(404);
    await stranger.delete(`/recipients/${recipient.id}`).expect(404);
    for (const list of ['/addresses', '/recipients']) {
      expect((await stranger.get(list).expect(200)).body.items).toEqual([]);
    }

    expect((await owner.get('/addresses').expect(200)).body.items).toEqual([
      address,
    ]);
    expect((await owner.get('/recipients').expect(200)).body.items).toEqual([
      recipient,
    ]);
  });

  it('keeps the limit and saves a double click once, under parallel requests', async () => {
    const me = await newCustomer();
    await db.insert(customerAddresses).values(
      Array.from({ length: MAX_SAVED_ENTRIES - 1 }, (_, i) => ({
        ...HOME,
        customerId: me.id,
        address: `Street ${i}`,
      })),
    );
    await db.insert(customerRecipients).values(
      Array.from({ length: MAX_SAVED_ENTRIES - 2 }, (_, i) => ({
        customerId: me.id,
        name: `Recipient ${i}`,
        phone: MUM.phone,
      })),
    );

    // One place left: of several different addresses only one gets in.
    const added = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        me.post('/addresses', { ...HOME, address: `Parallel ${i}` }),
      ),
    );
    expect(added.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([
      201, 409, 409, 409, 409,
    ]);
    expect((await me.get('/addresses').expect(200)).body.items).toHaveLength(
      MAX_SAVED_ENTRIES,
    );
    // A full list still answers for an address it holds.
    await me.post('/addresses', { ...HOME, address: 'Street 0' }).expect(201);

    // Two places left, but the same recipient takes only one.
    const same = await Promise.all(
      Array.from({ length: 5 }, () => me.post('/recipients', MUM)),
    );
    expect(same.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(same.map((r) => r.body.id)).size).toBe(1);
    expect((await me.get('/recipients').expect(200)).body.items).toHaveLength(
      MAX_SAVED_ENTRIES - 1,
    );

    // The last place: of several different recipients only one gets in.
    const others = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        me.post('/recipients', { ...MUM, name: `Parallel ${i}` }),
      ),
    );
    expect(others.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([
      201, 409, 409, 409, 409,
    ]);
    expect((await me.get('/recipients').expect(200)).body.items).toHaveLength(
      MAX_SAVED_ENTRIES,
    );
  });

  it('goes with the account', async () => {
    const me = await newCustomer();
    await me.post('/addresses', HOME).expect(201);
    await me.post('/recipients', MUM).expect(201);

    await me.delete('').expect(204);

    expect(
      await db
        .select()
        .from(customerAddresses)
        .where(eq(customerAddresses.customerId, me.id)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(customerRecipients)
        .where(eq(customerRecipients.customerId, me.id)),
    ).toEqual([]);
    await me.get('/addresses').expect(401);
  });
});
