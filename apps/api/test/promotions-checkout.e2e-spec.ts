// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { cartItems, carts } from '../src/cart/cart.schema.js';
import { hashCartToken } from '../src/cart/cart.service.js';
import {
  prices,
  products,
  productVariants,
} from '../src/catalog/catalog.schema.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import {
  deliveryZones,
  shipments,
  shippingRates,
} from '../src/fulfillment/fulfillment.schema.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { StockLedger } from '../src/inventory/stock-ledger.service.js';
import { locations } from '../src/locations/locations.schema.js';
import { LocationsService } from '../src/locations/locations.service.js';
import {
  orderAdjustments,
  orderItems,
  orders,
} from '../src/orders/orders.schema.js';
import { payments } from '../src/payments/payments.schema.js';
import { fiscalDocuments } from '../src/fiscal/fiscal.schema.js';
import {
  couponCodes,
  promotionRedemptions,
  promotions,
} from '../src/pricing/pricing.schema.js';
import { withPayment } from './payment-helpers.js';
import { purgeStock, receiveStock } from './stock-helpers.js';

/** Every name, slug, location and code made here starts with the run's tag. */
const TAG = `e2e${randomUUID().slice(0, 8)}`;

const contact = { name: 'Olena Test', phone: '+380 44 000 00 00' };
const pickup = { method: 'pickup' };
/** About 1.1 km north of the test shops, inside their 5 km zone. */
const courier = {
  method: 'courier',
  address: 'Khreshchatyk 1, apt 5, Kyiv',
  latitude: 50.46,
  longitude: 30.52,
};
const DELIVERY_COST = '10000';

interface CartView {
  items: { variantId: string; total: string | null }[];
  itemTotal: string;
  adjustmentTotal: string;
  promoTotal: string;
  shipmentTotal: string;
  total: string;
  adjustments: { label: string; amount: string; variantId: string | null }[];
  coupon: { code: string; status: string; reason: string | null } | null;
  issues: string[];
  checkoutReady: boolean;
}

describe('Promotions: cart and placement (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let SHOP: string;
  let OTHER_SHOP: string;
  let COURIER_SHOP: string;
  let counter = 0;
  const cartTokens: string[] = [];
  const userIds: string[] = [];
  const sessions: Record<string, string> = {};

  const unique = () => `${TAG}-${++counter}`;
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) =>
      http().get(url).set('Authorization', `Bearer ${sessions[who]}`),
    post: (url: string, body: object = {}) =>
      http()
        .post(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
    patch: (url: string, body: object) =>
      http()
        .patch(url)
        .set('Authorization', `Bearer ${sessions[who]}`)
        .send(body),
    delete: (url: string) =>
      http().delete(url).set('Authorization', `Bearer ${sessions[who]}`),
  });

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const user = await app.get(UsersService).create({
      email: `e2e-promo-checkout-${who}-${randomUUID()}@example.com`,
      name: `E2E ${who}`,
      password: randomUUID(),
      role,
      locationIds,
    });
    userIds.push(user.id);
    sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  /** An active product's master variant with a price. */
  const newVariant = async (price = '12000') => {
    const id = unique();
    const { body } = await as('owner')
      .post('/products', { name: `Flower ${id}`, slug: id, sku: id, price })
      .expect(201);
    await as('owner')
      .patch(`/products/${body.id}`, { status: 'active' })
      .expect(200);
    return { id: body.variants[0].id as string, productId: body.id as string };
  };

  const stock = (variantId: string, locationId: string, qty = 20) =>
    receiveStock(db, app.get(StockLedger), locationId, variantId, qty);

  const filledCart = async (
    locationId: string | null,
    lines: { variantId: string; qty: number }[],
  ): Promise<string> => {
    const { body } = await http()
      .post('/cart')
      .send(locationId ? { locationId } : {})
      .expect(201);
    const token = body.token as string;
    cartTokens.push(token);
    for (const line of lines) {
      await http()
        .put(`/cart/items/${line.variantId}`)
        .set('X-Cart-Token', token)
        .send({ qty: line.qty })
        .expect(200);
    }
    return token;
  };

  /** A stocked variant at `locationId` and a cart with `qty` of it. */
  const cartWith = async (
    qty = 2,
    locationId = SHOP,
    price = '12000',
  ): Promise<{ token: string; variantId: string; productId: string }> => {
    const v = await newVariant(price);
    await stock(v.id, locationId);
    const token = await filledCart(locationId, [{ variantId: v.id, qty }]);
    return { token, variantId: v.id, productId: v.productId };
  };

  const view = async (token: string): Promise<CartView> =>
    (await http().get('/cart').set('X-Cart-Token', token).expect(200))
      .body as CartView;
  const putCoupon = (token: string, code: string) =>
    http().put('/cart/coupon').set('X-Cart-Token', token).send({ code });
  const place = (token: string, shipment: object = pickup) =>
    http()
      .post('/orders')
      .set('X-Cart-Token', token)
      .send(withPayment({ contact, shipment }));

  /** A promotion with one code; `extra` overrides the promotion, `codeLimit` the code. */
  const promo = async (extra: object = {}, codeLimit?: number) => {
    const { body } = await as('owner')
      .post('/promotions', {
        name: `${unique()} promo`,
        active: true,
        rules: [],
        actions: [{ type: 'order_discount', percent: 10 }],
        ...extra,
      })
      .expect(201);
    const code = unique().toUpperCase();
    const created = await as('owner')
      .post(`/promotions/${body.id}/codes`, {
        code,
        ...(codeLimit ? { usageLimit: codeLimit } : {}),
      })
      .expect(201);
    return {
      id: body.id as string,
      code,
      codeId: created.body.codes[0].id as string,
    };
  };

  const orderId = async (number: string) =>
    (
      await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.number, number))
    )[0]!.id;
  const redemptions = (promotionId: string) =>
    db
      .select()
      .from(promotionRedemptions)
      .where(eq(promotionRedemptions.promotionId, promotionId));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);

    const directory = app.get(LocationsService);
    const shop = (suffix: string) =>
      directory.create({
        name: `${TAG} ${suffix}`,
        kind: 'store',
        address: 'Test street 1',
        latitude: 50.45,
        longitude: 30.52,
        hours: [],
      });
    [SHOP, OTHER_SHOP, COURIER_SHOP] = (
      await Promise.all([shop('shop'), shop('other'), shop('courier')])
    ).map((l) => l.id);

    await staff('owner', 'owner', []);
    await staff('florist', 'florist', [SHOP]);
    for (const [id, cost] of [
      [SHOP, '0'],
      [OTHER_SHOP, '0'],
      [COURIER_SHOP, DELIVERY_COST],
    ] as const) {
      await http()
        .put(`/locations/${id}/delivery-zones`)
        .set('Authorization', `Bearer ${sessions.owner}`)
        .send({ zones: [{ radiusM: 5000, cost }] })
        .expect(200);
    }
  });

  afterAll(async () => {
    if (!app) return;
    const locationIds = [SHOP, OTHER_SHOP, COURIER_SHOP].filter(Boolean);
    const ourPromotions = (
      await db
        .select({ id: promotions.id })
        .from(promotions)
        .where(like(promotions.name, `${TAG}%`))
    ).map((p) => p.id);
    if (ourPromotions.length) {
      await db
        .delete(promotionRedemptions)
        .where(inArray(promotionRedemptions.promotionId, ourPromotions));
    }
    if (locationIds.length) {
      const ours = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(inArray(orders.locationId, locationIds))
      ).map((o) => o.id);
      if (ours.length) {
        await db
          .delete(orderAdjustments)
          .where(inArray(orderAdjustments.orderId, ours));
        await db.delete(orderItems).where(inArray(orderItems.orderId, ours));
        const ourShipments = (
          await db
            .select({ id: shipments.id })
            .from(shipments)
            .where(inArray(shipments.orderId, ours))
        ).map((s) => s.id);
        if (ourShipments.length) {
          await db
            .delete(shippingRates)
            .where(inArray(shippingRates.shipmentId, ourShipments));
        }
        await db
          .delete(fiscalDocuments)
          .where(inArray(fiscalDocuments.orderId, ours));
        await db.delete(payments).where(inArray(payments.orderId, ours));
        await db.delete(shipments).where(inArray(shipments.orderId, ours));
        await db.delete(orders).where(inArray(orders.id, ours));
      }
    }
    if (cartTokens.length) {
      await db
        .delete(carts)
        .where(inArray(carts.tokenHash, cartTokens.map(hashCartToken)));
    }
    if (ourPromotions.length) {
      await db
        .delete(couponCodes)
        .where(inArray(couponCodes.promotionId, ourPromotions));
      await db.delete(promotions).where(inArray(promotions.id, ourPromotions));
    }
    if (locationIds.length) await purgeStock(db, locationIds);
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length)
      await db.delete(users).where(inArray(users.id, userIds));
    if (locationIds.length) {
      await db
        .delete(deliveryZones)
        .where(inArray(deliveryZones.locationId, locationIds));
      await db.delete(locations).where(inArray(locations.id, locationIds));
    }
    const ourProducts = (
      await db
        .select({ id: products.id })
        .from(products)
        .where(like(products.slug, `${TAG}%`))
    ).map((p) => p.id);
    if (ourProducts.length) {
      const variantIds = (
        await db
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, ourProducts))
      ).map((v) => v.id);
      if (variantIds.length) {
        await db
          .delete(cartItems)
          .where(inArray(cartItems.variantId, variantIds));
        await db.delete(prices).where(inArray(prices.variantId, variantIds));
      }
      await db
        .delete(productVariants)
        .where(inArray(productVariants.productId, ourProducts));
      await db.delete(products).where(inArray(products.id, ourProducts));
    }
    await app.close();
  });

  describe('cart coupon', () => {
    it('refuses an unknown code with not_found and leaves the cart unchanged', async () => {
      const { token } = await cartWith();
      const before = await view(token);
      const res = await putCoupon(token, `${TAG}-NOPE`.toUpperCase()).expect(
        409,
      );
      expect(res.body).toMatchObject({
        code: 'COUPON_NOT_APPLICABLE',
        reason: 'not_found',
      });
      expect(await view(token)).toEqual(before);
      expect(before.coupon).toBeNull();
    });

    it('returns the reason for every way a code can fail to apply', async () => {
      const day = 24 * 60 * 60 * 1000;
      const at = (offset: number) =>
        new Date(Date.now() + offset * day).toISOString();
      const cases: [string, object, number | undefined][] = [
        ['inactive', { active: false }, undefined],
        ['not_started', { startsAt: at(1), expiresAt: at(2) }, undefined],
        ['expired', { startsAt: at(-2), expiresAt: at(-1) }, undefined],
        [
          'location_not_eligible',
          { rules: [{ type: 'location', locationIds: [OTHER_SHOP] }] },
          undefined,
        ],
        [
          'min_total_not_met',
          { rules: [{ type: 'item_total', minAmount: '99999999' }] },
          undefined,
        ],
        [
          'no_eligible_items',
          { rules: [{ type: 'product', productIds: [randomUUID()] }] },
          undefined,
        ],
      ];
      for (const [reason, baseExtra, codeLimit] of cases) {
        let extra = baseExtra;
        if (reason === 'no_eligible_items') {
          // A product rule needs a real product: one that is not in the cart.
          const other = await newVariant();
          extra = {
            rules: [{ type: 'product', productIds: [other.productId] }],
          };
        }
        const { code } = await promo(extra, codeLimit);
        const { token } = await cartWith();
        const res = await putCoupon(token, code);
        expect(res.status, reason).toBe(409);
        expect(res.body, reason).toMatchObject({
          code: 'COUPON_NOT_APPLICABLE',
          reason,
        });
        expect((await view(token)).coupon, reason).toBeNull();
      }
    });

    it('returns usage_limit_reached once the promotion is used up', async () => {
      const { code } = await promo({ usageLimit: 1 });
      const first = (await cartWith()).token;
      await putCoupon(first, code).expect(200);
      await place(first).expect(201);
      const second = (await cartWith()).token;
      const res = await putCoupon(second, code).expect(409);
      expect(res.body).toMatchObject({
        code: 'COUPON_NOT_APPLICABLE',
        reason: 'usage_limit_reached',
      });
    });

    it('returns code_usage_limit_reached once the code is used up', async () => {
      const { code } = await promo({}, 1);
      const first = (await cartWith()).token;
      await putCoupon(first, code).expect(200);
      await place(first).expect(201);
      const second = (await cartWith()).token;
      const res = await putCoupon(second, code).expect(409);
      expect(res.body).toMatchObject({
        code: 'COUPON_NOT_APPLICABLE',
        reason: 'code_usage_limit_reached',
      });
    });

    it('applies a valid order percent code, shows the discount and removes it', async () => {
      const { code } = await promo();
      const { token } = await cartWith(2); // 2 x 120.00
      const { body } = await putCoupon(token, ` ${code.toLowerCase()} `).expect(
        200,
      );
      expect(body.coupon).toEqual({
        code,
        status: 'applied',
        reason: null,
        freeShipping: false,
      });
      expect(body).toMatchObject({
        itemTotal: '24000',
        promoTotal: '-2400',
        total: '21600',
        checkoutReady: true,
      });
      expect(body.adjustments).toEqual([
        { label: code, amount: '-2400', target: 'order', variantId: null },
      ]);

      const removed = await http()
        .delete('/cart/coupon')
        .set('X-Cart-Token', token)
        .expect(200);
      expect(removed.body).toMatchObject({
        coupon: null,
        promoTotal: '0',
        total: '24000',
        adjustments: [],
      });
      // Removing again is fine.
      await http()
        .delete('/cart/coupon')
        .set('X-Cart-Token', token)
        .expect(200);
    });

    it('discounts only the lines matching a product rule', async () => {
      const matching = await newVariant('10000');
      const other = await newVariant('5000');
      await stock(matching.id, SHOP);
      await stock(other.id, SHOP);
      const { code } = await promo({
        rules: [{ type: 'product', productIds: [matching.productId] }],
        actions: [{ type: 'line_discount', percent: 20 }],
      });
      const token = await filledCart(SHOP, [
        { variantId: matching.id, qty: 1 },
        { variantId: other.id, qty: 1 },
      ]);
      const { body } = await putCoupon(token, code).expect(200);
      expect(body.adjustments).toEqual([
        {
          label: code,
          amount: '-2000',
          target: 'line',
          variantId: matching.id,
        },
      ]);
      const totals = Object.fromEntries(
        (body as CartView).items.map((i) => [i.variantId, i.total]),
      );
      expect(totals).toEqual({ [matching.id]: '8000', [other.id]: '5000' });
      expect(body).toMatchObject({ promoTotal: '-2000', total: '13000' });
    });

    it('blocks checkout when the cart changes so that the code stops applying', async () => {
      const { code } = await promo({
        rules: [{ type: 'item_total', minAmount: '20000' }],
      });
      const { token, variantId } = await cartWith(2); // 24000 >= 20000
      await putCoupon(token, code).expect(200);

      await http()
        .put(`/cart/items/${variantId}`)
        .set('X-Cart-Token', token)
        .send({ qty: 1 })
        .expect(200);
      const stale = await view(token);
      expect(stale.coupon).toMatchObject({
        code,
        status: 'not_applicable',
        reason: 'min_total_not_met',
      });
      expect(stale.issues).toContain('coupon_not_applicable');
      expect(stale.checkoutReady).toBe(false);
      expect(stale.promoTotal).toBe('0');

      await place(token).expect(409);

      // Removing the code unblocks the checkout at the full price.
      await http()
        .delete('/cart/coupon')
        .set('X-Cart-Token', token)
        .expect(200);
      const { body } = await place(token).expect(201);
      expect(body.order.total).toBe('12000');
    });
  });

  describe('placement', () => {
    it('writes promotion adjustments, the order totals of the cart and one redemption', async () => {
      const promotion = await promo();
      const { token } = await cartWith(2);
      await putCoupon(token, promotion.code).expect(200);
      const cart = await view(token);

      const { body } = await place(token).expect(201);
      expect(body.order).toMatchObject({
        itemTotal: cart.itemTotal,
        adjustmentTotal: cart.adjustmentTotal,
        promoTotal: cart.promoTotal,
        total: cart.total,
      });
      expect(body.order.total).toBe('21600');

      const id = await orderId(body.order.number);
      const rows = await db
        .select()
        .from(orderAdjustments)
        .where(eq(orderAdjustments.orderId, id));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        sourceType: 'promotion',
        sourceId: promotion.id,
        label: promotion.code,
        requestedAmount: -2400n,
        amount: -2400n,
      });

      const used = await redemptions(promotion.id);
      expect(used).toHaveLength(1);
      expect(used[0]).toMatchObject({
        orderId: id,
        couponCodeId: promotion.codeId,
        releasedAt: null,
      });
      const staffView = await as('owner')
        .get(`/promotions/${promotion.id}`)
        .expect(200);
      expect(staffView.body.usageCount).toBe(1);
    });

    it('takes the delivery cost off a courier order with a free shipping code', async () => {
      const promotion = await promo({
        actions: [{ type: 'free_shipping' }],
      });
      const { token } = await cartWith(1, COURIER_SHOP);
      const applied = await putCoupon(token, promotion.code).expect(200);
      expect(applied.body.coupon.freeShipping).toBe(true);
      expect(applied.body.promoTotal).toBe('0');

      const { body } = await place(token, courier).expect(201);
      expect(body.order).toMatchObject({
        itemTotal: '12000',
        shipmentTotal: DELIVERY_COST,
        total: '12000',
      });

      const rows = await db
        .select()
        .from(orderAdjustments)
        .where(eq(orderAdjustments.orderId, await orderId(body.order.number)));
      const shipping = rows.find((r) => r.sourceType === 'shipping');
      const promotional = rows.find((r) => r.sourceType === 'promotion');
      expect(shipping).toMatchObject({ amount: BigInt(DELIVERY_COST) });
      expect(promotional).toMatchObject({
        sourceId: promotion.id,
        label: promotion.code,
        amount: -BigInt(DELIVERY_COST),
        requestedAmount: -BigInt(DELIVERY_COST),
        shipmentId: shipping!.shipmentId,
      });
      expect(await redemptions(promotion.id)).toHaveLength(1);
    });

    it('places a pickup order with a free shipping only code without adjustments or redemption', async () => {
      const promotion = await promo({
        actions: [{ type: 'free_shipping' }],
      });
      const { token } = await cartWith(1);
      await putCoupon(token, promotion.code).expect(200);

      const { body } = await place(token).expect(201);
      expect(body.order).toMatchObject({ total: '12000', promoTotal: '0' });
      const rows = await db
        .select()
        .from(orderAdjustments)
        .where(eq(orderAdjustments.orderId, await orderId(body.order.number)));
      expect(rows.filter((r) => r.sourceType === 'promotion')).toHaveLength(0);
      expect(await redemptions(promotion.id)).toHaveLength(0);
    });

    it('lets exactly one of two concurrent checkouts take the last use', async () => {
      const promotion = await promo({ usageLimit: 1 });
      const a = (await cartWith()).token;
      const b = (await cartWith()).token;
      await putCoupon(a, promotion.code).expect(200);
      await putCoupon(b, promotion.code).expect(200);

      const results = await Promise.all([place(a), place(b)]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        201, 409,
      ]);
      expect(await redemptions(promotion.id)).toHaveLength(1);
    });

    it('refuses to delete a redeemed code', async () => {
      const promotion = await promo();
      const { token } = await cartWith();
      await putCoupon(token, promotion.code).expect(200);
      await place(token).expect(201);
      await as('owner')
        .delete(`/promotions/${promotion.id}/codes/${promotion.codeId}`)
        .expect(409);
    });

    it('frees the use when the order is cancelled', async () => {
      const promotion = await promo({ usageLimit: 1 });
      const first = (await cartWith()).token;
      await putCoupon(first, promotion.code).expect(200);
      const { body } = await place(first).expect(201);

      const blocked = (await cartWith()).token;
      await putCoupon(blocked, promotion.code).expect(409);

      await as('owner').post(`/orders/${body.order.number}/cancel`).expect(200);
      const used = await redemptions(promotion.id);
      expect(used).toHaveLength(1);
      expect(used[0]!.releasedAt).toBeInstanceOf(Date);

      const again = (await cartWith()).token;
      const res = await putCoupon(again, promotion.code).expect(200);
      expect(res.body.coupon.status).toBe('applied');
      await place(again).expect(201);
      const afterwards = await redemptions(promotion.id);
      expect(afterwards.filter((r) => r.releasedAt === null)).toHaveLength(1);
    });
  });
});
