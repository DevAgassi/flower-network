// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CartCleanup } from '../src/cart/cart-cleanup.service.js';
import {
  CART_REPOSITORY,
  type CartRepository,
} from '../src/cart/cart.repository.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { CartService, hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { locationStocks } from '../src/inventory/inventory.schema.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';

/** Every slug, SKU and location name made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

interface Variant {
  id: string;
  productId: string;
}

interface CartBody {
  locationId: string | null;
  expiresAt: string;
  items: {
    variantId: string;
    productId: string;
    productName: string;
    sku: string;
    qty: number;
    unitPrice: string | null;
    amount: string | null;
    total: string | null;
    availableQty: number | null;
    issues: string[];
  }[];
  itemTotal: string;
  total: string;
  issues: string[];
  checkoutReady: boolean;
}

describe('Cart (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let ARCHIVED_SHOP: string;
  let ownerId: string;
  let ownerToken: string;
  let counter = 0;
  const tokens: string[] = [];

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const owner = {
    post: (url: string, body: object = {}) =>
      http().post(url).set('Authorization', `Bearer ${ownerToken}`).send(body),
    patch: (url: string, body: object) =>
      http().patch(url).set('Authorization', `Bearer ${ownerToken}`).send(body),
    delete: (url: string) =>
      http().delete(url).set('Authorization', `Bearer ${ownerToken}`),
  };
  const cart = (token: string) => ({
    get: () => http().get('/cart').set('X-Cart-Token', token),
    location: (locationId: string) =>
      http()
        .put('/cart/location')
        .set('X-Cart-Token', token)
        .send({ locationId }),
    set: (variantId: string, qty: number) =>
      http()
        .put(`/cart/items/${variantId}`)
        .set('X-Cart-Token', token)
        .send({ qty }),
    remove: (variantId: string) =>
      http().delete(`/cart/items/${variantId}`).set('X-Cart-Token', token),
  });

  /** A new cart; its token is remembered for the cleanup. */
  const newCart = async (
    locationId?: string,
  ): Promise<{ token: string; body: CartBody }> => {
    const { body } = await http()
      .post('/cart')
      .send(locationId ? { locationId } : {})
      .expect(201);
    tokens.push(body.token);
    return { token: body.token as string, body: body.cart as CartBody };
  };

  /** A product with its master variant; `price` is a minor-units string. */
  const newVariant = async (
    price: string | null = '12000',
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

  const setStock = (
    variantId: string,
    locationId: string,
    physicalQty: number,
  ) => db.insert(locationStocks).values({ variantId, locationId, physicalQty });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const place = (suffix: string) =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [SHOP, OTHER_SHOP, ARCHIVED_SHOP] = (
      await Promise.all([place('shop'), place('other'), place('archived')])
    ).map((l) => l.id);
    await directory.update(ARCHIVED_SHOP, { status: 'archived' });

    const user = await app.get(UsersService).create({
      email: `e2e-cart-owner-${randomUUID()}@example.com`,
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
    const locationIds = [SHOP, OTHER_SHOP, ARCHIVED_SHOP].filter(Boolean);
    if (tokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, tokens.map(hashCartToken)));
    }
    if (locationIds.length) {
      await db.delete(carts).where(inArray(carts.locationId, locationIds));
      await db
        .delete(locationStocks)
        .where(inArray(locationStocks.locationId, locationIds));
    }
    if (ownerId) {
      await app.get(SessionStore).revokeAll(ownerId);
      await db.delete(users).where(eq(users.id, ownerId));
    }
    if (locationIds.length) {
      await db.delete(locations).where(inArray(locations.id, locationIds));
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
        await db
          .delete(cartItems)
          .where(inArray(cartItems.variantId, variantIds));
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ids));
      await db.delete(products).where(inArray(products.id, ids));
    }
    await app.close();
  });

  it('creates a cart without a session and stores only the hash of its token', async () => {
    const { token, body } = await newCart();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).toMatchObject({
      locationId: null,
      items: [],
      total: '0',
      issues: ['empty', 'location_required'],
      checkoutReady: false,
    });
    const rows = await db
      .select({ tokenHash: carts.tokenHash })
      .from(carts)
      .where(eq(carts.tokenHash, hashCartToken(token)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toContain(token);
  });

  it('answers 400 without a valid token header and 404 for an unknown token', async () => {
    await http().get('/cart').expect(400);
    await http().get('/cart').set('X-Cart-Token', 'short').expect(400);
    await http().get('/cart').set('X-Cart-Token', 'A'.repeat(43)).expect(404);
  });

  it('accepts only an active store', async () => {
    await http().post('/cart').send({ locationId: ARCHIVED_SHOP }).expect(404);
    await http().post('/cart').send({ locationId: randomUUID() }).expect(404);
    const { token } = await newCart();
    await cart(token).location(ARCHIVED_SHOP).expect(404);
  });

  it('sets quantities idempotently and shows live totals and availability', async () => {
    const rose = await newVariant('12000');
    const vase = await newVariant('50000');
    await setStock(rose.id, SHOP, 10);
    await setStock(vase.id, SHOP, 1);
    const { token } = await newCart(SHOP);

    await cart(token).set(rose.id, 3).expect(200);
    const { body: again } = await cart(token).set(rose.id, 3).expect(200);
    expect((again as CartBody).items).toHaveLength(1);

    const { body } = await cart(token).set(vase.id, 1).expect(200);
    expect(body as CartBody).toMatchObject({
      locationId: SHOP,
      itemTotal: '86000',
      total: '86000',
      issues: [],
      checkoutReady: true,
    });
    expect((body as CartBody).items).toEqual([
      expect.objectContaining({
        variantId: rose.id,
        productId: rose.productId,
        qty: 3,
        unitPrice: '12000',
        amount: '36000',
        total: '36000',
        availableQty: 10,
        issues: [],
      }),
      expect.objectContaining({ variantId: vase.id, availableQty: 1 }),
    ]);

    const { body: replaced } = await cart(token).set(rose.id, 5).expect(200);
    expect((replaced as CartBody).items[0]!.qty).toBe(5);
    expect((replaced as CartBody).total).toBe('110000');
  });

  it('refuses a variant that is not for sale', async () => {
    const { token } = await newCart(SHOP);
    const draft = await newVariant('5000', false);
    const unpriced = await newVariant(null);

    await cart(token).set(draft.id, 1).expect(400);
    await cart(token).set(unpriced.id, 1).expect(400);
    await cart(token).set(randomUUID(), 1).expect(400);
    await cart(token).set('not-a-uuid', 1).expect(400);
    const rose = await newVariant();
    await cart(token).set(rose.id, 0).expect(400);
    await cart(token).set(rose.id, 100).expect(400);
  });

  it('shows a changed price, a stock shortage and a line no longer sold', async () => {
    const rose = await newVariant('12000');
    const tulip = await newVariant('8000');
    const peony = await newVariant('30000');
    await setStock(rose.id, SHOP, 2);
    await setStock(tulip.id, SHOP, 10);
    await setStock(peony.id, SHOP, 10);
    const { token } = await newCart(SHOP);
    await cart(token).set(rose.id, 3).expect(200);
    await cart(token).set(tulip.id, 1).expect(200);
    await cart(token).set(peony.id, 1).expect(200);

    await owner
      .patch(`/products/${tulip.productId}/variants/${tulip.id}`, {
        price: '9000',
      })
      .expect(200);
    await owner.delete(`/products/${peony.productId}`).expect(204);

    const { body } = await cart(token).get().expect(200);
    const view = body as CartBody;
    expect(view.items.map((i) => [i.variantId, i.issues])).toEqual([
      [rose.id, ['insufficient_stock']],
      [tulip.id, []],
      [peony.id, ['not_available']],
    ]);
    expect(view.items[1]!.unitPrice).toBe('9000');
    expect(view.items[2]!.total).toBeNull();
    // The short line stays in the totals, the deleted one does not.
    expect(view.total).toBe('45000');
    expect(view.checkoutReady).toBe(false);
  });

  it('reports a missing or archived store and switches stores', async () => {
    const directory = app.get(LocationsService);
    const closing = await directory.create({
      name: `${TAG} closing`,
      kind: 'store',
      address: 'Test street 2',
      latitude: 50.45,
      longitude: 30.52,
      hours: [],
    });
    const rose = await newVariant();
    await setStock(rose.id, OTHER_SHOP, 4);
    const { token } = await newCart();
    const { body: noStore } = await cart(token).set(rose.id, 1).expect(200);
    expect((noStore as CartBody).issues).toEqual(['location_required']);
    expect((noStore as CartBody).items[0]!.availableQty).toBeNull();

    await cart(token).location(closing.id).expect(200);
    await directory.update(closing.id, { status: 'archived' });
    const { body: archived } = await cart(token).get().expect(200);
    expect((archived as CartBody).issues).toEqual(['location_unavailable']);

    const { body: moved } = await cart(token).location(OTHER_SHOP).expect(200);
    expect(moved as CartBody).toMatchObject({
      locationId: OTHER_SHOP,
      issues: [],
      checkoutReady: true,
    });
    expect((moved as CartBody).items[0]!.availableQty).toBe(4);
    await db.delete(carts).where(eq(carts.tokenHash, hashCartToken(token)));
    await db.delete(locations).where(eq(locations.id, closing.id));
  });

  it('removes a line, also one that is not there', async () => {
    const rose = await newVariant();
    const { token } = await newCart(SHOP);
    await cart(token).set(rose.id, 2).expect(200);

    const { body } = await cart(token).remove(rose.id).expect(200);
    expect((body as CartBody).items).toEqual([]);
    await cart(token).remove(rose.id).expect(200);
  });

  it('refuses a new line beyond the limit', async () => {
    const repo = app.get<CartRepository>(CART_REPOSITORY);
    const a = await newVariant();
    const b = await newVariant();
    const { token } = await newCart();
    const stored = await repo.find(
      { tokenHash: hashCartToken(token) },
      new Date(),
    );
    const expiry = new Date(Date.now() + 60_000);

    expect(
      await repo.setItem(stored!.id, { variantId: a.id, qty: 1 }, expiry, 1),
    ).toBe('ok');
    // Changing an existing line is fine at the limit; a new one is not.
    expect(
      await repo.setItem(stored!.id, { variantId: a.id, qty: 2 }, expiry, 1),
    ).toBe('ok');
    expect(
      await repo.setItem(stored!.id, { variantId: b.id, qty: 1 }, expiry, 1),
    ).toBe('too_many_lines');
  });

  it('keeps the line limit under concurrent writes', async () => {
    const repo = app.get<CartRepository>(CART_REPOSITORY);
    const a = await newVariant();
    const b = await newVariant();
    const { token } = await newCart();
    const stored = await repo.find(
      { tokenHash: hashCartToken(token) },
      new Date(),
    );
    const expiry = new Date(Date.now() + 60_000);

    // The cart row lock serializes the two: exactly one new line gets in.
    const results = await Promise.all(
      [a, b].map((v) =>
        repo.setItem(stored!.id, { variantId: v.id, qty: 1 }, expiry, 1),
      ),
    );
    expect(results.sort()).toEqual(['ok', 'too_many_lines']);
  });

  it('does not revive a cart that expired before the write', async () => {
    const repo = app.get<CartRepository>(CART_REPOSITORY);
    const rose = await newVariant();
    const { token } = await newCart();
    const stored = await repo.find(
      { tokenHash: hashCartToken(token) },
      new Date(),
    );
    await db
      .update(carts)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(carts.id, stored!.id));
    const expiry = new Date(Date.now() + 60_000);

    expect(
      await repo.setItem(
        stored!.id,
        { variantId: rose.id, qty: 1 },
        expiry,
        50,
      ),
    ).toBe('not_found');
    expect(await repo.setLocation(stored!.id, SHOP, expiry)).toBe(false);
    expect(await repo.removeItem(stored!.id, rose.id, expiry)).toBe(false);
  });

  it('hides an expired cart at once and the cleanup deletes only expired carts', async () => {
    const rose = await newVariant();
    const { token: expired } = await newCart(SHOP);
    const { token: live } = await newCart(SHOP);
    await cart(expired).set(rose.id, 1).expect(200);
    await db
      .update(carts)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(carts.tokenHash, hashCartToken(expired)));

    await cart(expired).get().expect(404);
    await cart(expired).set(rose.id, 2).expect(404);

    expect(
      await app.get(CartCleanup).deleteExpired(new Date()),
    ).toBeGreaterThanOrEqual(1);
    const left = await db
      .select({ tokenHash: carts.tokenHash })
      .from(carts)
      .where(
        inArray(carts.tokenHash, [hashCartToken(expired), hashCartToken(live)]),
      );
    expect(left).toEqual([{ tokenHash: hashCartToken(live) }]);
    const orphanItems = await db
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.variantId, rose.id));
    expect(orphanItems).toEqual([]);
  });

  it('extends the expiry on a write, not on a read', async () => {
    const rose = await newVariant();
    const { token, body } = await newCart(SHOP);
    const soon = new Date(Date.now() + 60_000);
    await db
      .update(carts)
      .set({ expiresAt: soon })
      .where(eq(carts.tokenHash, hashCartToken(token)));

    const { body: read } = await cart(token).get().expect(200);
    expect(new Date((read as CartBody).expiresAt).getTime()).toBe(
      soon.getTime(),
    );
    const { body: written } = await cart(token).set(rose.id, 1).expect(200);
    expect(
      new Date((written as CartBody).expiresAt).getTime(),
    ).toBeGreaterThanOrEqual(new Date(body.expiresAt).getTime());
  });

  it('checks the cart again inside the checkout transaction and deletes it on completion', async () => {
    const service = app.get(CartService);
    const rose = await newVariant('12000');
    const tulip = await newVariant('8000');
    await setStock(rose.id, SHOP, 10);
    await setStock(tulip.id, SHOP, 1);
    const { token } = await newCart(SHOP);
    await cart(token).set(rose.id, 2).expect(200);

    const checked = await db.transaction(async (tx) => {
      // A price changed in the same transaction is the one checkout sees.
      await tx
        .update(prices)
        .set({ amount: 13_000n })
        .where(eq(prices.variantId, rose.id));
      const result = await service.checkout({ token }, tx);
      await service.complete(result.cartId, tx);
      return result;
    });
    expect(checked).toMatchObject({
      locationId: SHOP,
      lines: [{ key: rose.id, variantId: rose.id, qty: 2, unitPrice: 13_000n }],
      quote: { total: 26_000n },
    });
    await cart(token).get().expect(404);

    const { token: short } = await newCart(SHOP);
    await cart(short).set(tulip.id, 3).expect(200);
    await expect(
      db.transaction((tx) => service.checkout({ token: short }, tx)),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      db.transaction((tx) => service.checkout({ token: 'B'.repeat(43) }, tx)),
    ).rejects.toMatchObject({ status: 404 });
  });
});
