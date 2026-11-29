// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { suppliers } from '../src/procurement/procurement.schema.js';

const PREFIX = 'E2E supplier';

interface SupplierBody {
  id: string;
  name: string;
  status: string;
  taxId: string | null;
  [key: string]: unknown;
}

interface Page {
  items: SupplierBody[];
  nextCursor: string | null;
}

describe('Suppliers (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;
  // Unique per run, so other data and parallel runs do not interfere.
  const run = randomUUID().slice(0, 8);

  const name = (label: string) => `${PREFIX} ${run} ${label}`;
  const taxId = (length = 8) =>
    Array.from({ length }, () => randomInt(10)).join('');
  const supplier = (label: string, extra: object = {}) => ({
    name: name(label),
    taxId: taxId(),
    contactName: 'Olena',
    phone: '+380 44 123 45 67',
    email: 'orders@example.com',
    address: 'Kyiv, Floral st. 1',
    note: 'Deliveries on Tuesdays',
    ...extra,
  });
  const as = (role: StaffRole) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[role]}`),
    post: (url: string, body: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send(body),
  });
  const create = async (
    label: string,
    extra: object = {},
  ): Promise<SupplierBody> =>
    (await as('owner').post('/suppliers', supplier(label, extra)).expect(201))
      .body as SupplierBody;
  const list = async (query: string): Promise<Page> =>
    (await as('admin').get(`/suppliers?${query}`).expect(200)).body as Page;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    for (const role of ['owner', 'admin', 'florist', 'courier'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-sup-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  });

  afterAll(async () => {
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    await db.delete(users).where(inArray(users.id, userIds));
    await db.delete(suppliers).where(like(suppliers.name, `${PREFIX} ${run}%`));
    await app.close();
  });

  it('lets owner and admin create, read, change and clear fields of a supplier', async () => {
    const body = supplier('Crud');
    const created = (await as('owner').post('/suppliers', body).expect(201))
      .body as SupplierBody;
    expect(created).toMatchObject({ ...body, status: 'active' });

    const adminBody = supplier('Crud admin', { taxId: taxId(10) });
    const byAdmin = (
      await as('admin').post('/suppliers', adminBody).expect(201)
    ).body as SupplierBody;
    expect(byAdmin.taxId).toBe(adminBody.taxId);

    for (const role of ['owner', 'admin'] as const) {
      const { body: got } = await as(role)
        .get(`/suppliers/${created.id}`)
        .expect(200);
      expect(got).toMatchObject({ id: created.id, name: body.name });
    }

    const { body: changed } = await as('admin')
      .patch(`/suppliers/${created.id}`, {
        contactName: 'Ivan',
        taxId: null,
        note: null,
      })
      .expect(200);
    expect(changed).toMatchObject({
      contactName: 'Ivan',
      taxId: null,
      note: null,
      phone: body.phone,
    });
    await as('owner')
      .patch(`/suppliers/${byAdmin.id}`, { name: name('Renamed') })
      .expect(200);
  });

  it('gives florist and courier 403 on every route', async () => {
    const { id } = await create('Forbidden');
    for (const role of ['florist', 'courier'] as const) {
      await as(role).get('/suppliers').expect(403);
      await as(role).get(`/suppliers/${id}`).expect(403);
      await as(role).post('/suppliers', supplier('Denied')).expect(403);
      await as(role).patch(`/suppliers/${id}`, { note: 'x' }).expect(403);
    }
  });

  it('rejects a duplicate name (any case) or tax id with 409, on POST and PATCH', async () => {
    const first = await create('Duplicate');
    const other = await create('Other');

    await as('admin')
      .post('/suppliers', supplier('x', { name: first.name.toUpperCase() }))
      .expect(409)
      .expect(({ body }) =>
        expect((body as { message: string }).message).toBe(
          'A supplier with this name already exists',
        ),
      );
    await as('admin')
      .post('/suppliers', supplier('Same tax', { taxId: first.taxId }))
      .expect(409)
      .expect(({ body }) =>
        expect((body as { message: string }).message).toBe(
          'A supplier with this tax id already exists',
        ),
      );
    await as('admin')
      .patch(`/suppliers/${other.id}`, { name: first.name.toLowerCase() })
      .expect(409);
    await as('admin')
      .patch(`/suppliers/${other.id}`, { taxId: first.taxId })
      .expect(409);

    // Keeping its own name and tax id is not a conflict.
    await as('admin')
      .patch(`/suppliers/${first.id}`, {
        name: first.name.toUpperCase(),
        taxId: first.taxId,
      })
      .expect(200);
    // Suppliers without a tax id do not collide with each other.
    await create('No tax a', { taxId: undefined });
    await create('No tax b', { taxId: undefined });
  });

  it('rejects invalid input with 400 and an empty patch', async () => {
    const { id } = await create('Validation');
    const bad = [
      { taxId: '1234567' },
      { taxId: '123456789' },
      { taxId: '12345678901' },
      { taxId: '1234567a' },
      { phone: 'call me' },
      { email: 'not-an-email' },
      { name: '   ' },
    ];
    for (const extra of bad) {
      await as('admin').post('/suppliers', supplier('Bad', extra)).expect(400);
      await as('admin').patch(`/suppliers/${id}`, extra).expect(400);
    }
    await as('admin').patch(`/suppliers/${id}`, {}).expect(400);
    await as('admin').get('/suppliers/not-a-uuid').expect(400);
  });

  it('returns 404 for an unknown id', async () => {
    await as('admin').get(`/suppliers/${randomUUID()}`).expect(404);
    await as('admin')
      .patch(`/suppliers/${randomUUID()}`, { note: 'x' })
      .expect(404);
  });

  it('archives and restores; the default list hides archived suppliers', async () => {
    const { id } = await create('Archive');
    const query = `q=${encodeURIComponent(name('Archive'))}`;

    const { body: archived } = await as('admin')
      .patch(`/suppliers/${id}`, { status: 'archived' })
      .expect(200);
    expect((archived as SupplierBody).status).toBe('archived');
    expect((await list(query)).items).toEqual([]);
    expect(
      (await list(`${query}&includeArchived=true`)).items.map((s) => s.id),
    ).toEqual([id]);
    await as('admin').get(`/suppliers/${id}`).expect(200);

    await as('admin')
      .patch(`/suppliers/${id}`, { status: 'active' })
      .expect(200);
    expect((await list(query)).items.map((s) => s.id)).toEqual([id]);
  });

  it('searches by name and by tax id, treating % and _ literally', async () => {
    const a = await create('Search alpha');
    await create('Search beta');

    const byName = await list(`q=${encodeURIComponent(name('search ALPHA'))}`);
    expect(byName.items.map((s) => s.id)).toEqual([a.id]);

    const byTax = await list(`q=${a.taxId}`);
    expect(byTax.items.map((s) => s.id)).toEqual([a.id]);

    // Unescaped, "%" would match everything and "E2E_supplier" the prefix.
    expect((await list(`q=${encodeURIComponent('%')}`)).items).toEqual([]);
    expect(
      (await list(`q=${encodeURIComponent(PREFIX.replace(' ', '_'))}`)).items,
    ).toEqual([]);
  });

  it('paginates newest first, returning every supplier exactly once', async () => {
    const created: string[] = [];
    for (const label of ['Page 1', 'Page 2', 'Page 3']) {
      created.push((await create(label)).id);
    }
    const query = `q=${encodeURIComponent(name('Page'))}&limit=1`;

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const page: Page = await list(
        cursor ? `${query}&cursor=${cursor}` : query,
      );
      expect(page.items).toHaveLength(1);
      seen.push(page.items[0].id);
      cursor = page.nextCursor;
      if (!cursor) break;
    }

    expect(seen).toEqual([...created].reverse());
    await as('admin').get('/suppliers?limit=0').expect(400);
  });
});
