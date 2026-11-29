// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray, like, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  products,
  productVariants,
  variantComponents,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  goodsReceiptItems,
  goodsReceipts,
  suppliers,
} from '../src/procurement/procurement.schema.js';

/** Every slug, SKU, supplier and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Variant {
  id: string;
  sku: string;
  kitType: string;
  components: {
    variantId: string;
    sku: string;
    productName: string;
    qty: number;
  }[];
}
interface Product {
  id: string;
  name: string;
  variants: Variant[];
}

describe('Bouquet composition (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let SUPPLIER: string;
  const userIds: string[] = [];
  const tokens = {} as Record<string, string>;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const as = (who: string) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .send(body),
    put: (url: string, body: object) =>
      request(app.getHttpServer())
        .put(url)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Authorization', `Bearer ${tokens[who]}`),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-comp-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    tokens[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** A product with its master variant (sellable while it has no others). */
  const newProduct = async (label = 'Rose') => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', {
        name: `${label} ${id}`,
        slug: id,
        sku: id.toUpperCase(),
      })
      .expect(201);
    const product = body as Product;
    return {
      productId: product.id,
      id: product.variants[0].id,
      sku: id.toUpperCase(),
      name: product.name,
    };
  };

  /** A non-master variant of an existing product. */
  const addVariant = async (productId: string) => {
    const sku = unique().toUpperCase();
    const { body } = await as('owner')
      .post(`/products/${productId}/variants`, { sku })
      .expect(201);
    return { id: (body as Variant).id, productId, sku };
  };

  const compose = (
    who: string,
    kit: { productId: string; id: string },
    kitType: string,
    components: { variantId: string; qty: number }[],
  ) =>
    as(who).put(`/products/${kit.productId}/variants/${kit.id}/composition`, {
      kitType,
      components,
    });
  const part = (v: { id: string }, qty = 1) => ({ variantId: v.id, qty });
  const readVariant = async (productId: string, variantId: string) => {
    const { body } = await as('florist')
      .get(`/products/${productId}`)
      .expect(200);
    return (body as Product).variants.find((v) => v.id === variantId)!;
  };

  const receipt = (variantId: string) =>
    as('owner').post('/goods-receipts', {
      supplierId: SUPPLIER,
      locationId: SHOP,
      items: [{ variantId, qty: 5, unitCost: '1000' }],
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    SHOP = (
      await app.get(LocationsService).create({
        name: `${TAG} shop`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      })
    ).id;
    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);
    const { body } = await as('owner')
      .post('/suppliers', {
        name: `${TAG} supplier`,
        taxId: String(10_000_000 + Math.floor(Math.random() * 89_999_999)),
      })
      .expect(201);
    SUPPLIER = body.id as string;
  });

  afterAll(async () => {
    const receiptIds = (
      await db
        .select({ id: goodsReceipts.id })
        .from(goodsReceipts)
        .where(inArray(goodsReceipts.supplierId, [SUPPLIER]))
    ).map((r) => r.id);
    if (receiptIds.length) {
      await db
        .delete(goodsReceiptItems)
        .where(inArray(goodsReceiptItems.receiptId, receiptIds));
      await db
        .delete(goodsReceipts)
        .where(inArray(goodsReceipts.id, receiptIds));
    }
    await db.delete(suppliers).where(like(suppliers.name, `${TAG}%`));
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    await db.delete(users).where(inArray(users.id, userIds));
    await db.delete(locations).where(like(locations.name, `${TAG}%`));
    const ours = await db
      .select({ id: products.id })
      .from(products)
      .where(like(products.slug, `${TAG}%`));
    if (ours.length) {
      const ids = ours.map((p) => p.id);
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ids))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(variantComponents)
          .where(
            or(
              inArray(variantComponents.kitVariantId, variantIds),
              inArray(variantComponents.componentVariantId, variantIds),
            ),
          );
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  it('filters GET /products by the kit type of a live variant', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    await compose('owner', kit, 'stocked', [part(rose)]).expect(200);

    const ids = async (kitType: string) => {
      const { body } = await as('florist')
        .get(`/products?kitType=${kitType}&limit=100`)
        .expect(200);
      return (body as { items: { id: string }[] }).items.map((p) => p.id);
    };
    const stocked = await ids('stocked');
    expect(stocked).toContain(kit.productId);
    expect(stocked).not.toContain(rose.productId);
    expect(await ids('none')).toContain(rose.productId);
    await as('florist').get('/products?kitType=nothing').expect(400);
  });

  it('stores a recipe, replaces it and clears it; GET shows it in order', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    const eucalyptus = await newProduct('Eucalyptus');
    const wrap = await newProduct('Wrap');

    const { body } = await compose('owner', kit, 'stocked', [
      part(rose, 15),
      part(eucalyptus, 5),
      part(wrap),
    ]).expect(200);
    expect(body.kitType).toBe('stocked');
    expect(body.components).toEqual([
      { variantId: rose.id, sku: rose.sku, productName: rose.name, qty: 15 },
      {
        variantId: eucalyptus.id,
        sku: eucalyptus.sku,
        productName: eucalyptus.name,
        qty: 5,
      },
      { variantId: wrap.id, sku: wrap.sku, productName: wrap.name, qty: 1 },
    ]);

    const read = await readVariant(kit.productId, kit.id);
    expect(read.kitType).toBe('stocked');
    expect(read.components.map((c) => c.sku)).toEqual([
      rose.sku,
      eucalyptus.sku,
      wrap.sku,
    ]);
    expect((await readVariant(rose.productId, rose.id)).components).toEqual([]);

    const replaced = await compose('admin', kit, 'made_to_order', [
      part(wrap, 2),
      part(rose, 9),
    ]).expect(200);
    expect(replaced.body.kitType).toBe('made_to_order');
    expect(
      replaced.body.components.map((c: { sku: string; qty: number }) => [
        c.sku,
        c.qty,
      ]),
    ).toEqual([
      [wrap.sku, 2],
      [rose.sku, 9],
    ]);

    const cleared = await compose('owner', kit, 'none', []).expect(200);
    expect(cleared.body).toMatchObject({ kitType: 'none', components: [] });
    expect((await readVariant(kit.productId, kit.id)).components).toEqual([]);
  });

  it('rejects an invalid recipe with 400', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    const other = await newProduct('Other');

    await compose('owner', kit, 'none', [part(rose)]).expect(400);
    await compose('owner', kit, 'stocked', []).expect(400);
    await compose('owner', kit, 'stocked', [part(rose), part(rose, 2)]).expect(
      400,
    );
    await compose('owner', kit, 'stocked', [part(kit)]).expect(400);
    await compose('owner', kit, 'stocked', [part(rose, 0)]).expect(400);
    await compose('owner', kit, 'stocked', [part(rose, 1001)]).expect(400);
    await compose('owner', kit, 'stocked', [part(rose, 1.5)]).expect(400);
    await compose('owner', kit, 'stocked', [
      { variantId: 'nope', qty: 1 },
    ]).expect(400);
    await compose('owner', kit, 'nothing', []).expect(400);
    const tooMany = Array.from({ length: 51 }, () =>
      part({ id: randomUUID() }),
    );
    await compose('owner', kit, 'stocked', tooMany).expect(400);

    // Unknown component.
    await compose('owner', kit, 'stocked', [part({ id: randomUUID() })]).expect(
      400,
    );

    // Deleted component.
    const gone = await newProduct('Gone');
    await as('owner').delete(`/products/${gone.productId}`).expect(204);
    await compose('owner', kit, 'stocked', [part(gone)]).expect(400);

    // Non-sellable component: a master of a product with another variant.
    const multi = await newProduct('Multi');
    await addVariant(multi.productId);
    const res = await compose('owner', kit, 'stocked', [part(multi)]).expect(
      400,
    );
    expect(res.body.message).toContain(multi.id);

    // A kit as a component (no nesting).
    const inner = await newProduct('Inner');
    await compose('owner', inner, 'stocked', [part(rose)]).expect(200);
    await compose('owner', kit, 'stocked', [part(inner)]).expect(400);

    // Non-sellable kit.
    await compose('owner', multi, 'stocked', [part(other)]).expect(400);

    expect((await readVariant(kit.productId, kit.id)).kitType).toBe('none');
  });

  it('answers 404 for an unknown product or a variant of another product', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    await compose(
      'owner',
      { productId: randomUUID(), id: kit.id },
      'none',
      [],
    ).expect(404);
    await compose(
      'owner',
      { productId: kit.productId, id: rose.id },
      'none',
      [],
    ).expect(404);
    await compose(
      'owner',
      { productId: kit.productId, id: randomUUID() },
      'none',
      [],
    ).expect(404);
  });

  it('refuses to make a component a kit (409)', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    await compose('owner', kit, 'stocked', [part(rose)]).expect(200);

    const res = await compose('owner', rose, 'made_to_order', [
      part(await newProduct('Other')),
    ]).expect(409);
    expect(res.body.message).toContain(kit.sku);
    expect((await readVariant(rose.productId, rose.id)).kitType).toBe('none');

    // Once the kit stops using it, the variant may become a kit.
    await compose('owner', kit, 'none', []).expect(200);
    await compose('owner', rose, 'stocked', [
      part(await newProduct('Other')),
    ]).expect(200);
  });

  it('protects a recipe from deleting a variant or a product used in it (409)', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    const stem = await addVariant(rose.productId);
    const wrap = await newProduct('Wrap');
    await compose('owner', kit, 'stocked', [part(stem), part(wrap)]).expect(
      200,
    );

    const variantRes = await as('owner')
      .delete(`/products/${rose.productId}/variants/${stem.id}`)
      .expect(409);
    expect(variantRes.body.message).toContain(kit.sku);
    const productRes = await as('owner')
      .delete(`/products/${wrap.productId}`)
      .expect(409);
    expect(productRes.body.message).toContain(kit.sku);
    await as('owner').delete(`/products/${rose.productId}`).expect(409);

    // The kit itself may be deleted; then its components are free.
    await as('owner').delete(`/products/${kit.productId}`).expect(204);
    await as('owner')
      .delete(`/products/${rose.productId}/variants/${stem.id}`)
      .expect(204);
    await as('owner').delete(`/products/${wrap.productId}`).expect(204);
  });

  it('refuses to add a variant to a product whose master is in a recipe (409)', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    await compose('owner', kit, 'stocked', [part(rose)]).expect(200);

    // The master is a component.
    await as('owner')
      .post(`/products/${rose.productId}/variants`, { sku: unique() })
      .expect(409);
    // The master is a kit.
    await as('owner')
      .post(`/products/${kit.productId}/variants`, { sku: unique() })
      .expect(409);

    // Cleared, both products accept variants again.
    await compose('owner', kit, 'none', []).expect(200);
    await as('owner')
      .post(`/products/${rose.productId}/variants`, { sku: unique() })
      .expect(201);
    await as('owner')
      .post(`/products/${kit.productId}/variants`, { sku: unique() })
      .expect(201);
  });

  it('goods receipts refuse made_to_order variants only', async () => {
    const plain = await newProduct('Plain');
    const stocked = await newProduct('Stocked');
    const made = await newProduct('Made');
    const rose = await newProduct('Rose');
    await compose('owner', stocked, 'stocked', [part(rose)]).expect(200);
    await compose('owner', made, 'made_to_order', [part(rose)]).expect(200);

    const refused = await receipt(made.id).expect(400);
    expect(refused.body.message).toContain(made.id);
    await receipt(stocked.id).expect(201);
    await receipt(plain.id).expect(201);

    await compose('owner', made, 'stocked', [part(rose)]).expect(200);
    await receipt(made.id).expect(201);
  });

  it('keeps recipes manageable only by owner and admin; everyone reads', async () => {
    const kit = await newProduct('Bouquet');
    const rose = await newProduct('Rose');
    await compose('florist', kit, 'stocked', [part(rose)]).expect(403);
    await compose('courier', kit, 'stocked', [part(rose)]).expect(403);
    await request(app.getHttpServer())
      .put(`/products/${kit.productId}/variants/${kit.id}/composition`)
      .send({ kitType: 'none', components: [] })
      .expect(401);

    await compose('admin', kit, 'stocked', [part(rose, 3)]).expect(200);
    for (const who of ['florist', 'courier']) {
      const { body } = await as(who).get('/products?limit=100').expect(200);
      const found = (body.items as Product[]).find(
        (p) => p.id === kit.productId,
      );
      if (found) {
        expect(found.variants[0].components).toHaveLength(1);
      }
      const one = await as(who).get(`/products/${kit.productId}`).expect(200);
      expect(one.body.variants[0]).toMatchObject({
        kitType: 'stocked',
        components: [{ sku: rose.sku, qty: 3 }],
      });
    }
  });

  it('serializes concurrent recipe writes without deadlocks', async () => {
    const a = await newProduct('A');
    const b = await newProduct('B');
    const shared = await Promise.all([newProduct('X'), newProduct('Y')]);
    const results = await Promise.all([
      compose('owner', a, 'stocked', [part(shared[0]), part(shared[1])]),
      compose('owner', b, 'stocked', [part(shared[1]), part(shared[0])]),
      compose('admin', a, 'stocked', [part(shared[1]), part(shared[0])]),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  });
});
