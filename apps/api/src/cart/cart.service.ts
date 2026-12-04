import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { AvailabilityService } from '../inventory/availability.service.js';
import type { Slot } from '../fulfillment/delivery-slots.js';
import { DeliverySlotsService } from '../fulfillment/delivery-slots.service.js';
import { DeliveryZonesService } from '../fulfillment/delivery-zones.service.js';
import type {
  GeoPoint,
  ShippingOption,
} from '../fulfillment/shipping-options.js';
import { LocationsService } from '../locations/locations.service.js';
import type { PricedLine } from '../pricing/price-calculation.js';
import {
  PriceCalculator,
  type Quote,
} from '../pricing/price-calculator.service.js';
import type { PromotionReason } from '../pricing/promotion-engine.js';
import { COUPON_NOT_APPLICABLE } from '../pricing/promotions.contract.js';
import {
  type PromotionCheck,
  Promotions,
} from '../pricing/promotions.service.js';
import { buildCartView, type CartStore, type CartView } from './cart-view.js';
import {
  CART_REPOSITORY,
  type CartRepository,
  type StoredCart,
} from './cart.repository.js';

/** A cart nobody changed for this long expires (sliding: every write extends it). */
export const CART_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Most lines one cart may hold. */
export const MAX_CART_LINES = 50;

/** What ORD-01 turns into an order: the cart checked again inside its transaction. */
export interface CheckoutCart {
  cartId: string;
  locationId: string;
  /** The visible, priced lines with the prices read in the transaction. */
  lines: PricedLine[];
  /** Priced with the coupon's line and order discounts, when it applies. */
  quote: Quote;
  /** The cart's coupon, evaluated under a lock on its promotion; null without one. */
  promotion: PromotionCheck | null;
}

export function hashCartToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The storefront cart (CRT-01, ADR-9). A cart is reached only by its token;
 * storage is behind `CartRepository`. Prices come from `PriceCalculator`,
 * availability from `AvailabilityService` — always live, never stored.
 */
@Injectable()
export class CartService {
  constructor(
    @Inject(CART_REPOSITORY) private readonly carts: CartRepository,
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly availability: AvailabilityService,
    private readonly pricing: PriceCalculator,
    private readonly promotions: Promotions,
    private readonly locations: LocationsService,
    private readonly deliveryZones: DeliveryZonesService,
    private readonly deliverySlots: DeliverySlotsService,
  ) {}

  /** A new empty cart; the token is returned only here. */
  async create(
    locationId?: string,
  ): Promise<{ token: string; cart: CartView }> {
    if (locationId) await this.assertActiveStore(locationId);
    const token = randomBytes(32).toString('base64url');
    const cart = await this.carts.create({
      tokenHash: hashCartToken(token),
      locationId: locationId ?? null,
      expiresAt: this.nextExpiry(),
    });
    return { token, cart: await this.render(cart, this.db) };
  }

  async view(token: string): Promise<CartView> {
    return this.render(await this.load(token), this.db);
  }

  /**
   * Delivery options of the cart's store for a point (FUL-02): a preview for
   * the checkout, priced on the cart's current goods total. Placing the order
   * computes them again. `409` when the cart has no active store.
   */
  async shippingOptions(
    token: string,
    point?: GeoPoint,
  ): Promise<ShippingOption[]> {
    const cart = await this.load(token);
    if ((await this.storeOf(cart, this.db)) !== 'active') {
      throw new ConflictException('Choose an active store first');
    }
    const { quote } = await this.compute(cart, this.db);
    return this.deliveryZones.options(this.db, {
      locationId: cart.locationId!,
      point,
      goodsTotal: quote.itemTotal + quote.adjustmentTotal,
    });
  }

  /**
   * Delivery slots of the cart's store for the checkout (FUL-03); empty when
   * the store has no schedule. `409` when the cart has no active store.
   */
  async deliverySlotsOf(token: string): Promise<Slot[]> {
    const cart = await this.load(token);
    if ((await this.storeOf(cart, this.db)) !== 'active') {
      throw new ConflictException('Choose an active store first');
    }
    return this.deliverySlots.slots(this.db, cart.locationId!);
  }

  /**
   * Puts a coupon code on the cart (PRI-02). `409 COUPON_NOT_APPLICABLE` with
   * the `reason` when the code is unknown or does not apply to the cart now;
   * nothing is saved then.
   */
  async setCoupon(token: string, rawCode: string): Promise<CartView> {
    const cart = await this.load(token);
    const code = await this.promotions.findCode(rawCode);
    if (!code) throw couponNotApplicable('not_found');
    const { quote } = await this.baseQuote(cart, this.db);
    const check = await this.promotions.evaluate(this.db, code.id, {
      locationId: cart.locationId,
      lines: quote.lines,
    });
    if (!check) throw couponNotApplicable('not_found');
    if (!check.evaluation.applicable) {
      throw couponNotApplicable(check.evaluation.reason);
    }
    if (!(await this.carts.setCoupon(cart.id, code.id, this.nextExpiry()))) {
      throw cartNotFound();
    }
    return this.view(token);
  }

  /** Takes the coupon code off the cart (also when there is none). */
  async removeCoupon(token: string): Promise<CartView> {
    const cart = await this.load(token);
    if (!(await this.carts.setCoupon(cart.id, null, this.nextExpiry()))) {
      throw cartNotFound();
    }
    return this.view(token);
  }

  async setLocation(token: string, locationId: string): Promise<CartView> {
    const cart = await this.load(token);
    await this.assertActiveStore(locationId);
    if (!(await this.carts.setLocation(cart.id, locationId, this.nextExpiry())))
      throw cartNotFound();
    return this.view(token);
  }

  /**
   * Sets a line's quantity (adds the line when missing). Only a variant the
   * storefront shows and that has a price can be added; stock is not checked
   * here — the view reports a shortage.
   */
  async setItem(
    token: string,
    variantId: string,
    qty: number,
  ): Promise<CartView> {
    const cart = await this.load(token);
    const [visible, prices] = await Promise.all([
      this.catalog.storefrontVisible([variantId]),
      this.catalog.sellingPrices([variantId]),
    ]);
    if (!visible.has(variantId) || !prices.has(variantId)) {
      throw new BadRequestException(
        `Variant ${variantId} is not for sale (unknown, hidden or without a price)`,
      );
    }
    const result = await this.carts.setItem(
      cart.id,
      { variantId, qty },
      this.nextExpiry(),
      MAX_CART_LINES,
    );
    if (result === 'not_found') throw cartNotFound();
    if (result === 'too_many_lines') {
      throw new ConflictException(
        `A cart holds at most ${MAX_CART_LINES} lines`,
      );
    }
    return this.view(token);
  }

  async removeItem(token: string, variantId: string): Promise<CartView> {
    const cart = await this.load(token);
    if (!(await this.carts.removeItem(cart.id, variantId, this.nextExpiry())))
      throw cartNotFound();
    return this.view(token);
  }

  /**
   * For the order (ORD-01): locks the cart in `tx` and checks it again —
   * visibility, prices and availability read in that transaction. `404` when
   * the cart is gone, `409` listing the issues when it is not ready. The
   * availability is a check, not a guarantee: the reservation (ORD-03) locks
   * the stock rows in the same transaction.
   */
  async checkout(token: string, tx: Transaction): Promise<CheckoutCart> {
    const cart = await this.carts.lock(hashCartToken(token), new Date(), tx);
    if (!cart) throw cartNotFound();
    const { view, quote, promotion } = await this.compute(cart, tx, tx);
    if (!view.checkoutReady) {
      const lineIssues = view.items.flatMap((i) =>
        i.issues.map((issue) => `${issue} (${i.variantId})`),
      );
      throw new ConflictException(
        `Cart is not ready for checkout: ${[...view.issues, ...lineIssues].join(', ')}`,
      );
    }
    return {
      cartId: cart.id,
      locationId: cart.locationId!,
      lines: quote.lines.map(({ key, variantId, qty, unitPrice }) => ({
        key,
        variantId,
        qty,
        unitPrice,
      })),
      quote,
      promotion: promotion?.evaluation.applicable ? promotion : null,
    };
  }

  /** Deletes the cart in the order's transaction once the order is written. */
  async complete(cartId: string, tx: Transaction): Promise<void> {
    await this.carts.delete(cartId, tx);
  }

  private async load(token: string): Promise<StoredCart> {
    const cart = await this.carts.find(hashCartToken(token), new Date());
    if (!cart) throw cartNotFound();
    return cart;
  }

  private async render(
    cart: StoredCart,
    db: Database | Transaction,
  ): Promise<CartView> {
    return (await this.compute(cart, db)).view;
  }

  private async compute(
    cart: StoredCart,
    db: Database | Transaction,
    /** Set at checkout: the coupon's promotion is then locked in this transaction. */
    checkoutTx?: Transaction,
  ): Promise<{
    view: CartView;
    quote: Quote;
    promotion: PromotionCheck | null;
  }> {
    // Sequential on purpose: `db` may be one transaction's connection, which
    // runs one query at a time anyway.
    const { visible, lines, quote: base } = await this.baseQuote(cart, db);
    const summaries = await this.catalog.variantSummaries(
      cart.items.map((i) => i.variantId),
      db,
    );
    const store = await this.storeOf(cart, db);
    let quote = base;
    let promotion: PromotionCheck | null = null;
    if (cart.couponCodeId) {
      const ctx = { locationId: cart.locationId, lines: base.lines };
      promotion = checkoutTx
        ? await this.promotions.evaluateForCheckout(
            checkoutTx,
            cart.couponCodeId,
            ctx,
          )
        : await this.promotions.evaluate(db, cart.couponCodeId, ctx);
      if (promotion?.evaluation.applicable) {
        quote = {
          ...this.pricing.calculate(
            base.lines,
            promotion.evaluation.adjustments,
          ),
          unpriced: base.unpriced,
        };
      }
    }
    let available: Map<string, number> | null = null;
    if (store === 'active') {
      const locationId = cart.locationId!;
      const qty = await this.availability.available(
        lines.map((l) => l.variantId),
        [locationId],
        db,
      );
      available = new Map(
        lines.map((l) => [
          l.variantId,
          qty.get(l.variantId)?.get(locationId) ?? 0,
        ]),
      );
    }
    const view = buildCartView({
      cart,
      visible,
      summaries,
      store,
      available,
      quote,
      promotion,
    });
    return { view, quote, promotion };
  }

  /** The visible lines priced as they are, without the coupon. */
  private async baseQuote(
    cart: StoredCart,
    db: Database | Transaction,
  ): Promise<{
    visible: Set<string>;
    lines: { key: string; variantId: string; qty: number }[];
    quote: Quote;
  }> {
    const ids = cart.items.map((i) => i.variantId);
    const visible = await this.catalog.storefrontVisible(ids, db);
    const lines = cart.items
      .filter((i) => visible.has(i.variantId))
      .map((i) => ({ key: i.variantId, variantId: i.variantId, qty: i.qty }));
    const quote = await this.pricing.quote({ lines }, db);
    return { visible, lines, quote };
  }

  private async storeOf(
    cart: StoredCart,
    db: Database | Transaction,
  ): Promise<CartStore> {
    if (!cart.locationId) return 'none';
    return (await this.locations.isActiveStore(cart.locationId, db))
      ? 'active'
      : 'inactive';
  }

  private async assertActiveStore(locationId: string): Promise<void> {
    if (!(await this.locations.isActiveStore(locationId))) {
      throw new NotFoundException('Store not found');
    }
  }

  private nextExpiry(): Date {
    return new Date(Date.now() + CART_TTL_MS);
  }
}

const cartNotFound = () => new NotFoundException('Cart not found');

const couponNotApplicable = (reason: PromotionReason) =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: COUPON_NOT_APPLICABLE,
    reason,
    message: `The coupon code cannot be used: ${reason}`,
  });
