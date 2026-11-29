// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like, or } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  prices,
  products,
  productVariants,
  variantComponents,
} from '../src/catalog/catalog.schema.js';
import { CatalogService } from '../src/catalog/catalog.service.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { PriceCalculator } from '../src/pricing/price-calculator.service.js';

/** Every slug and SKU made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Variant {
  id: string;
  productId: string;
}

describe('Pricing (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let catalog: CatalogService;
  let calculator: PriceCalculator;
  let ownerId: string;
  let ownerToken: string;
  let counter = 0;

  const unique = () => `${TAG}-${++counter}`;
  const owner = {
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Authorization', `Bearer ${ownerToken}`),
  };

  /** A product with its master variant; `price` is a minor-units string. */
  const newVariant = async (
    price?: string,
    publish = true,
  ): Promise<Variant> => {
    const id = unique();
    const { body } = await owner
      .post('/products', {
        name: `Flower ${id}`,
        slug: id,
        sku: id,
        ...(price ? { price } : {}),
      })
      .expect(201);
    if (publish) {
      await owner
        .patch(`/products/${body.id}`, { status: 'active' })
        .expect(200);
    }
    return { id: body.variants[0].id as string, productId: body.id as string };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    catalog = app.get(CatalogService);
    calculator = app.get(PriceCalculator);

    const user = await app.get(UsersService).create({
      email: `e2e-pr-owner-${randomUUID()}@example.com`,
      name: 'E2E owner',
      password: randomUUID(),
      role: 'owner',
      locationIds: [],
    });
    ownerId = user.id;
    ownerToken = (await app.get(SessionStore).create(user.id)).token;
  });

  afterAll(async () => {
    if (!app) return;
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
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
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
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

  it('returns the price of a priced variant as a bigint', async () => {
    const v = await newVariant('125000');
    const map = await catalog.sellingPrices([v.id]);
    expect(map.get(v.id)).toBe(125000n);
  });

  it('omits variants without a price, with a removed price, of a deleted product and unknown ids', async () => {
    const priced = await newVariant('5000');
    const never = await newVariant();
    const removed = await newVariant('6000');
    await owner
      .patch(`/products/${removed.productId}/variants/${removed.id}`, {
        price: null,
      })
      .expect(200);
    const deleted = await newVariant('7000');
    await owner.delete(`/products/${deleted.productId}`).expect(204);
    const unknown = randomUUID();

    const map = await catalog.sellingPrices([
      priced.id,
      never.id,
      removed.id,
      deleted.id,
      unknown,
    ]);
    expect([...map.keys()]).toEqual([priced.id]);
    expect(map.get(priced.id)).toBe(5000n);
  });

  it('collapses duplicate ids into one entry', async () => {
    const v = await newVariant('4200');
    const map = await catalog.sellingPrices([v.id, v.id, v.id]);
    expect(map.size).toBe(1);
    expect(map.get(v.id)).toBe(4200n);
  });

  it('returns the price of a draft product because status is not checked', async () => {
    const v = await newVariant('3300', false);
    const map = await catalog.sellingPrices([v.id]);
    expect(map.get(v.id)).toBe(3300n);
  });

  it('quotes priced lines with shipping and a promotion and reports the unpriced line', async () => {
    const a = await newVariant('10000');
    const b = await newVariant('2500');
    const none = await newVariant();
    const quote = await calculator.quote({
      lines: [
        { key: 'l1', variantId: a.id, qty: 3 },
        { key: 'l2', variantId: b.id, qty: 1 },
        { key: 'l3', variantId: none.id, qty: 2 },
      ],
      adjustments: [
        {
          source: 'shipping',
          sourceId: null,
          label: 'Courier',
          target: { kind: 'shipment' },
          amount: 15000n,
        },
        {
          source: 'promotion',
          sourceId: null,
          label: 'Promo',
          target: { kind: 'order' },
          amount: -1000n,
        },
      ],
    });
    expect(quote.itemTotal).toBe(32500n);
    expect(quote.shipmentTotal).toBe(15000n);
    expect(quote.promoTotal).toBe(-1000n);
    expect(quote.adjustmentTotal).toBe(-1000n);
    expect(quote.total).toBe(46500n);
    expect(quote.lines.map((l) => [l.key, l.unitPrice, l.total])).toEqual([
      ['l1', 10000n, 30000n],
      ['l2', 2500n, 2500n],
    ]);
    expect(quote.unpriced).toEqual(['l3']);
  });

  it('sees a price changed earlier in the same transaction and not after a rollback', async () => {
    const v = await newVariant('1000');
    const lines = [{ key: 'l1', variantId: v.id, qty: 1 }];
    const rollback = new Error('rollback');

    await expect(
      db.transaction(async (tx) => {
        await tx
          .update(prices)
          .set({ amount: 777n })
          .where(eq(prices.variantId, v.id));
        const inside = await calculator.quote({ lines }, tx);
        expect(inside.lines[0]?.unitPrice).toBe(777n);
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    const after = await calculator.quote({ lines });
    expect(after.lines[0]?.unitPrice).toBe(1000n);
  });
});
