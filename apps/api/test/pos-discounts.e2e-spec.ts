// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import type { StaffRole } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import { orderAdjustments, orders } from '../src/orders/orders.schema.js';
import { posDiscountApprovals } from '../src/pos/pos.schema.js';
import {
  couponCodes,
  promotionRedemptions,
  promotions,
} from '../src/pricing/pricing.schema.js';
import { REDIS } from '../src/redis/redis.module.js';
import { INVARIANTS } from '../src/seed/invariants.js';
import { settings } from '../src/settings/settings.schema.js';
import { FiscalWorld } from './fiscal-helpers.js';

/** An address of this run only: other specs count their own failed sign-ins. */
const IP = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
const PASSWORD = randomUUID();

interface Ticket {
  locationId: string;
  lines?: object[];
  bouquets?: object[];
  discount?: object;
  couponCode?: string;
}

const regular = (percent: number) => ({ percent, reason: 'regular_customer' });

describe('POS discounts, promo codes and florist fees (e2e)', () => {
  let app: NestExpressApplication;
  let db: Database;
  let world: FiscalWorld;
  let SHOP: string;
  let OTHER_SHOP: string;
  const emails: Record<string, string> = {};
  const promotionIds: string[] = [];

  const staff = async (who: string, role: StaffRole, locationIds: string[]) => {
    const email = `e2e-discount-${who}-${randomUUID()}@example.com`;
    const user = await app.get(UsersService).create({
      email,
      name: `E2E ${who}`,
      password: PASSWORD,
      role,
      locationIds,
    });
    emails[who] = email;
    world.userIds.push(user.id);
    world.sessions[who] = (await app.get(SessionStore).create(user.id)).token;
  };

  const quote = async (who: string, ticket: Ticket) =>
    (await world.as(who).post('/pos/quote', ticket).expect(200)).body;

  const sell = (
    who: string,
    ticket: Ticket,
    expectedTotal: string,
    extra: object = {},
    key: string = randomUUID(),
  ) =>
    world
      .as(who)
      .post('/pos/sales', {
        ...ticket,
        paymentMethod: 'pos_card',
        expectedTotal,
        ...extra,
      })
      .set('Idempotency-Key', key);

  const approve = (
    cashier: string,
    percent: number,
    options: { by?: string; password?: string; locationId?: string } = {},
  ) =>
    world
      .as(cashier)
      .post('/pos/discount-approvals', {
        locationId: options.locationId ?? SHOP,
        email: emails[options.by ?? 'admin'],
        password: options.password ?? PASSWORD,
        percent,
      })
      .set('X-Forwarded-For', IP);

  const promo = async (extra: object = {}, usageLimit?: number) => {
    const { body } = await world
      .as('owner')
      .post('/promotions', {
        name: `${world.unique()} promo`,
        active: true,
        rules: [],
        actions: [{ type: 'order_discount', percent: 10 }],
        ...extra,
      })
      .expect(201);
    promotionIds.push(body.id);
    const code = world.unique().toUpperCase();
    await world
      .as('owner')
      .post(`/promotions/${body.id}/codes`, {
        code,
        ...(usageLimit ? { usageLimit } : {}),
      })
      .expect(201);
    return { id: body.id as string, code };
  };

  const activeUses = async (promotionId: string) =>
    (
      await db
        .select()
        .from(promotionRedemptions)
        .where(eq(promotionRedemptions.promotionId, promotionId))
    ).filter((r) => r.releasedAt === null).length;

  /** A ticket of one variant at 10000 per piece. */
  const roses = async (qty = 1, locationId = SHOP) => ({
    locationId,
    lines: [
      { variantId: (await world.variant(locationId, '10000')).id, qty },
    ] as { variantId: string; qty: number; discount?: object }[],
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    await app.init();
    db = app.get(DATABASE);
    world = new FiscalWorld(app, db);
    SHOP = await world.store('shop');
    OTHER_SHOP = await world.store('other');
    await staff('owner', 'owner', []);
    await staff('admin', 'admin', []);
    await staff('florist', 'florist', [SHOP, OTHER_SHOP]);
    await staff('colleague', 'florist', [SHOP]);
    await staff('courier', 'courier', [SHOP]);
    for (const id of [SHOP, OTHER_SHOP]) {
      await world.openShift('owner', id).expect(201);
    }
  });

  afterAll(async () => {
    if (!app) return;
    if (promotionIds.length) {
      await db
        .delete(promotionRedemptions)
        .where(inArray(promotionRedemptions.promotionId, promotionIds));
      await db
        .delete(couponCodes)
        .where(inArray(couponCodes.promotionId, promotionIds));
      await db.delete(promotions).where(inArray(promotions.id, promotionIds));
    }
    await db
      .delete(posDiscountApprovals)
      .where(inArray(posDiscountApprovals.locationId, world.locationIds));
    await db
      .update(settings)
      .set({ updatedBy: null })
      .where(inArray(settings.updatedBy, world.userIds));
    await world.cleanup();
    await app
      .get<Redis>(REDIS)
      .del(
        `login-fail:ip:${IP}`,
        ...Object.values(emails).map(
          (e) =>
            `login-fail:email:${createHash('sha256').update(e).digest('hex')}`,
        ),
      );
    await app.close();
  });

  it('gives the quote, the order, the payment and the fiscal receipt the same totals', async () => {
    const wilted = await world.variant(SHOP, '3333');
    const fresh = await world.variant(SHOP, '10000');
    const ticket = {
      locationId: SHOP,
      lines: [
        {
          variantId: wilted.id,
          qty: 3,
          discount: { percent: 50, reason: 'quality' },
        },
        { variantId: fresh.id, qty: 4 },
      ],
      bouquets: [
        {
          name: 'Bouquet',
          qty: 2,
          components: [{ variantId: fresh.id, qty: 1 }],
          fee: '1500',
        },
      ],
      discount: { percent: 5, reason: 'other', note: 'A birthday' },
    };
    // 9999 → 4999 (50 % rounds up to 5000), 40000, 20000 + 3000 = 67999;
    // 5 % of it is 3400 (rounded): 64599.
    const quoted = await quote('admin', ticket);
    expect(quoted).toMatchObject({
      lines: [
        { amount: '9999', adjustmentTotal: '-5000', total: '4999' },
        { amount: '40000', adjustmentTotal: '0', total: '40000' },
      ],
      bouquets: [
        {
          unitPrice: '10000',
          amount: '20000',
          adjustmentTotal: '3000',
          total: '23000',
        },
      ],
      itemTotal: '69999',
      feeTotal: '3000',
      discountTotal: '8400',
      promoTotal: '0',
      total: '64599',
      coupon: null,
      discountPercent: 12,
      limitPercent: 10,
      approvalRequired: false,
    });

    const { body: sale } = await sell('admin', ticket, quoted.total).expect(
      201,
    );
    expect(sale).toMatchObject({
      total: quoted.total,
      itemTotal: '69999',
      adjustmentTotal: '-5400',
      promoTotal: '0',
      payment: { amount: quoted.total },
    });
    expect(sale.adjustments).toEqual([
      expect.objectContaining({
        reason: 'florist_fee',
        amount: '3000',
        note: null,
        approvedBy: null,
      }),
      expect.objectContaining({
        reason: 'quality',
        amount: '-5000',
        orderItemId: sale.items[0].id,
        approvedBy: 'E2E admin',
      }),
      expect.objectContaining({
        reason: 'other',
        note: 'A birthday',
        amount: '-3400',
        orderItemId: null,
        approvedBy: 'E2E admin',
      }),
    ]);

    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.number, sale.number));
    const [receipt] = await world.receiptsOf(order!.id);
    expect(receipt!.amount).toBe(64599n);
    const receiptLines = receipt!.payload.lines!;
    expect(receiptLines.reduce((sum, l) => sum + BigInt(l.amount), 0n)).toBe(
      64599n,
    );
    expect(receiptLines).toHaveLength(3);

    // A full return gives back exactly what was paid.
    const { body: ret } = await world
      .as('owner')
      .post('/returns', {
        orderNumber: sale.number,
        reason: 'quality',
        items: sale.items.map((i: { id: string; qty: number }) => ({
          orderItemId: i.id,
          qty: i.qty,
          decision: 'not_returned',
        })),
      })
      .expect(201);
    await world.as('owner').post(`/returns/${ret.id}/receive`).expect(200);
    await world
      .refund('owner', sale.number, {
        paymentId: sale.payment.id,
        amount: '64600',
        reason: 'return',
        returnId: ret.id,
      })
      .expect(409);
    await world
      .refund('owner', sale.number, {
        paymentId: sale.payment.id,
        amount: '64599',
        reason: 'return',
        returnId: ret.id,
      })
      .expect(201);
  });

  it('takes an amount off the whole line, never below zero', async () => {
    const ticket = await roses(3);
    ticket.lines[0]!.discount = { amount: '1000', reason: 'quality' };
    expect(await quote('admin', ticket)).toMatchObject({
      total: '29000',
      discountPercent: 4,
    });
    ticket.lines[0]!.discount = { amount: '99999', reason: 'quality' };
    expect(await quote('admin', ticket)).toMatchObject({
      total: '0',
      discountTotal: '30000',
      discountPercent: 100,
    });
    const { body } = await sell('admin', ticket, '0').expect(409);
    expect(body.code).toBe('pos_total_zero');
  });

  it('refuses a discounted sale whose total is not the one shown', async () => {
    const ticket = { ...(await roses()), discount: regular(5) };
    const { body } = await sell('florist', ticket, '10000').expect(409);
    expect(body).toMatchObject({ code: 'pos_total_changed', total: '9500' });
  });

  describe('the limit and the approval of a manager', () => {
    it('lets a florist give 10 % alone and not 11 %', async () => {
      const ticket = await roses();
      const ten = { ...ticket, discount: regular(10) };
      expect(await quote('florist', ten)).toMatchObject({
        discountPercent: 10,
        approvalRequired: false,
      });
      const { body: sale } = await sell('florist', ten, '9000').expect(201);
      expect(sale.adjustments[0]).toMatchObject({
        reason: 'regular_customer',
        approvedBy: null,
      });

      const eleven = { ...ticket, discount: regular(11) };
      expect(await quote('florist', eleven)).toMatchObject({
        discountPercent: 11,
        approvalRequired: true,
      });
      const { body } = await sell('florist', eleven, '8900').expect(403);
      expect(body).toMatchObject({
        code: 'discount_over_limit',
        discountPercent: 11,
        limitPercent: 10,
      });
    });

    it('sells once with an approval and records the manager', async () => {
      const ticket = { ...(await roses()), discount: regular(25) };
      const { body: approval } = await approve('florist', 25).expect(201);
      expect(approval).toMatchObject({
        approvedBy: 'E2E admin',
        maxPercent: 25,
      });
      // A refused sale does not use the approval up.
      await sell('florist', ticket, '1', { approvalId: approval.id }).expect(
        409,
      );

      const key = randomUUID();
      const extra = { approvalId: approval.id };
      const { body: sale } = await sell(
        'florist',
        ticket,
        '7500',
        extra,
        key,
      ).expect(201);
      expect(sale.adjustments[0].approvedBy).toBe('E2E admin');
      const read = await world
        .as('florist')
        .get(`/orders/${sale.number}`)
        .expect(200);
      expect(read.body.adjustments).toEqual(sale.adjustments);

      // A repeat of the sale is the sale; a second sale is refused.
      const { body: repeated } = await sell(
        'florist',
        ticket,
        '7500',
        extra,
        key,
      ).expect(201);
      expect(repeated.number).toBe(sale.number);
      const { body: refused } = await sell(
        'florist',
        ticket,
        '7500',
        extra,
      ).expect(403);
      expect(refused.code).toBe('discount_over_limit');
    });

    it('lets one of two sales at once use an approval', async () => {
      const ticket = { ...(await roses()), discount: regular(25) };
      const { body: approval } = await approve('florist', 25).expect(201);
      const results = await Promise.all(
        [1, 2].map(() =>
          sell('florist', ticket, '7500', { approvalId: approval.id }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
    });

    it('refuses an approval for another florist, store, percent or time', async () => {
      const here = { ...(await roses()), discount: regular(25) };
      const there = {
        ...(await roses(1, OTHER_SHOP)),
        discount: regular(25),
      };
      const { body: approval } = await approve('florist', 25).expect(201);
      const extra = { approvalId: approval.id };
      await sell('colleague', here, '7500', extra).expect(403);
      await sell('florist', there, '7500', extra).expect(403);
      await sell(
        'florist',
        { ...here, discount: regular(26) },
        '7400',
        extra,
      ).expect(403);
      await sell('florist', here, '7500', {
        approvalId: randomUUID(),
      }).expect(403);
      await db
        .update(posDiscountApprovals)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(posDiscountApprovals.id, approval.id));
      await sell('florist', here, '7500', extra).expect(403);
    });

    it('does not use up an approval the sale does not need', async () => {
      const ticket = { ...(await roses()), discount: regular(5) };
      const { body: approval } = await approve('florist', 25).expect(201);
      await sell('florist', ticket, '9500', {
        approvalId: approval.id,
      }).expect(201);
      const [row] = await db
        .select()
        .from(posDiscountApprovals)
        .where(eq(posDiscountApprovals.id, approval.id));
      expect(row!.orderId).toBeNull();
    });

    it('accepts only a colleague who may approve, with the attempt limits of a sign-in', async () => {
      const own = await approve('florist', 25, { by: 'florist' }).expect(403);
      expect(own.body.code).toBe('approver_not_allowed');
      await approve('courier', 25).expect(403);
      await approve('colleague', 25, { locationId: OTHER_SHOP }).expect(403);

      for (let i = 0; i < 5; i++) {
        const wrong = await approve('florist', 25, {
          by: 'owner',
          password: `wrong-${i}`,
        }).expect(403);
        expect(wrong.body.code).toBe('approver_not_recognized');
      }
      // Blocked for the sign-in too, even with the right password.
      await approve('florist', 25, { by: 'owner' }).expect(429);
      await world
        .http()
        .post('/auth/login')
        .set('X-Forwarded-For', IP)
        .send({ email: emails.owner, password: PASSWORD })
        .expect(429);
    });

    it('follows the limit of the settings', async () => {
      const ticket = { ...(await roses()), discount: regular(15) };
      const setLimit = (posDiscountLimitPercent: number) =>
        world.as('owner').patch('/settings', { posDiscountLimitPercent });
      await setLimit(101).expect(400);
      try {
        const { body } = await setLimit(15).expect(200);
        expect(body.posDiscountLimitPercent).toBe(15);
        expect(await quote('florist', ticket)).toMatchObject({
          limitPercent: 15,
          approvalRequired: false,
        });
        await sell('florist', ticket, '8500').expect(201);
      } finally {
        await setLimit(10).expect(200);
      }
    });
  });

  describe('promo codes', () => {
    it('gives the discount of the site and never discounts the florist fee', async () => {
      const { id, code } = await promo();
      const { lines } = await roses(2);
      const flower = await world.variant(SHOP, '5000');
      const ticket = {
        locationId: SHOP,
        lines,
        bouquets: [
          {
            name: 'Bouquet',
            qty: 1,
            components: [{ variantId: flower.id, qty: 2 }],
            fee: '4000',
          },
        ],
        couponCode: ` ${code.toLowerCase()} `,
      };
      // 10 % of the goods (30000), not of the fee.
      const quoted = await quote('florist', ticket);
      expect(quoted).toMatchObject({
        itemTotal: '30000',
        feeTotal: '4000',
        promoTotal: '3000',
        discountTotal: '0',
        total: '31000',
        coupon: { code, reason: null },
        approvalRequired: false,
      });
      expect(await activeUses(id)).toBe(0);
      const { body: sale } = await sell('florist', ticket, '31000').expect(201);
      expect(sale.promoTotal).toBe('-3000');
      expect(await activeUses(id)).toBe(1);

      // The same goods on the site get the same discount.
      const { body: cart } = await world
        .http()
        .post('/cart')
        .send({ locationId: SHOP })
        .expect(201);
      world.cartTokens.push(cart.token);
      await world
        .http()
        .put(`/cart/items/${flower.id}`)
        .set('X-Cart-Token', cart.token)
        .send({ qty: 2 })
        .expect(200);
      const online = await world
        .http()
        .put('/cart/coupon')
        .set('X-Cart-Token', cart.token)
        .send({ code })
        .expect(200);
      const counter = await quote('florist', {
        locationId: SHOP,
        lines: [{ variantId: flower.id, qty: 2 }],
        couponCode: code,
      });
      expect(online.body.promoTotal).toBe(`-${counter.promoTotal}`);
    });

    it('takes the last use once for the counter and the site at once', async () => {
      const { id, code } = await promo({}, 1);
      const ticket = { ...(await roses()), couponCode: code };
      const online = await world.variant(SHOP, '10000');
      const { body: cart } = await world
        .http()
        .post('/cart')
        .send({ locationId: SHOP })
        .expect(201);
      world.cartTokens.push(cart.token);
      const withCart = (r: ReturnType<ReturnType<typeof world.http>['post']>) =>
        r.set('X-Cart-Token', cart.token);
      await withCart(world.http().put(`/cart/items/${online.id}`))
        .send({ qty: 1 })
        .expect(200);
      await withCart(world.http().put('/cart/coupon'))
        .send({ code })
        .expect(200);
      const results = await Promise.all([
        sell('florist', ticket, '9000'),
        withCart(world.http().post('/orders')).send({
          contact: { name: 'Olena', phone: '+380 44 000 00 00' },
          shipment: { method: 'pickup' },
          paymentMethod: 'in_store',
        }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await activeUses(id)).toBe(1);

      const late = await quote('florist', ticket);
      expect(late).toMatchObject({
        total: '10000',
        coupon: { code, reason: 'code_usage_limit_reached' },
      });
    });

    it('refuses a code that gives nothing, with the reason', async () => {
      const ticket = await roses();
      const freeDelivery = await promo({
        actions: [{ type: 'free_shipping' }],
      });
      for (const [couponCode, reason] of [
        ['NO-SUCH-CODE', 'not_found'],
        [freeDelivery.code, 'no_discount'],
      ] as const) {
        expect(await quote('florist', { ...ticket, couponCode })).toMatchObject(
          { total: '10000', coupon: { code: couponCode, reason } },
        );
        const { body } = await sell(
          'florist',
          { ...ticket, couponCode },
          '10000',
        ).expect(409);
        expect(body).toMatchObject({ code: 'COUPON_NOT_APPLICABLE', reason });
      }
      expect(await activeUses(freeDelivery.id)).toBe(0);
    });
  });

  it('validates discounts, fees and their combinations', async () => {
    const ticket = await roses();
    const { code } = await promo();
    const bouquet = {
      name: 'Bouquet',
      qty: 1,
      components: [{ variantId: ticket.lines[0]!.variantId, qty: 1 }],
    };
    for (const bad of [
      { ...ticket, discount: { reason: 'quality' } },
      { ...ticket, discount: { percent: 5, amount: '1', reason: 'quality' } },
      { ...ticket, discount: { percent: 0, reason: 'quality' } },
      { ...ticket, discount: { percent: 101, reason: 'quality' } },
      { ...ticket, discount: { amount: '0', reason: 'quality' } },
      { ...ticket, discount: { percent: 5 } },
      { ...ticket, discount: { percent: 5, reason: 'florist_fee' } },
      { ...ticket, discount: { percent: 5, reason: 'other' } },
      { ...ticket, discount: regular(5), couponCode: code },
      { ...ticket, bouquets: [{ ...bouquet, fee: '0' }] },
      { locationId: SHOP },
    ]) {
      await world.as('admin').post('/pos/quote', bad).expect(400);
      await sell('admin', bad, '10000').expect(400);
    }
    await world.as('courier').post('/pos/quote', ticket).expect(403);
    await world
      .as('colleague')
      .post('/pos/quote', await roses(1, OTHER_SHOP))
      .expect(403);
  });

  it('leaves the data invariants intact', async () => {
    const mine = (
      await db
        .select({ id: orders.id })
        .from(orders)
        .where(inArray(orders.locationId, [SHOP, OTHER_SHOP]))
    ).map((o) => o.id);
    const violations = async (name: string) => {
      const { query } = INVARIANTS.find((i) => i.name === name)!;
      const { rows } = await db.execute<{ order_id: string }>(
        sql`select v.* from (${query}) v`,
      );
      return rows.filter((r) => mine.includes(r.order_id)).length;
    };
    for (const name of [
      'order_totals_match_rows',
      'promotion_adjustments_have_one_redemption',
      'pos_discounts_within_limit',
      'pos_discount_approvals_match_sale',
    ]) {
      expect(await violations(name), name).toBe(0);
    }
    // An approver erased from the record is noticed.
    await db
      .update(orderAdjustments)
      .set({ approvedBy: null })
      .where(inArray(orderAdjustments.orderId, mine));
    expect(await violations('pos_discounts_within_limit')).toBeGreaterThan(0);
    expect(
      await violations('pos_discount_approvals_match_sale'),
    ).toBeGreaterThan(0);
  });
});
