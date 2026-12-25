import { v7 as uuidv7 } from 'uuid';
import { randomBytes, randomInt } from 'node:crypto';
import { exactLocale } from '@flower/i18n';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import type { CartOwner } from '../cart/cart-owner.js';
import {
  CartService,
  hashCartToken,
  type SeenCart,
} from '../cart/cart.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import type { AuthenticatedCustomer } from '../customers/authenticated-customer.js';
import { CustomerParts } from '../customers/customer-parts.js';
import { CustomersService } from '../customers/customers.service.js';
import { likePattern } from '../database/like-pattern.js';
import { phoneContains } from '../database/phone-search.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { DeliverySlotsService } from '../fulfillment/delivery-slots.service.js';
import { DeliveryZonesService } from '../fulfillment/delivery-zones.service.js';
import type {
  ShipmentRow,
  ShippingRateRow,
} from '../fulfillment/fulfillment.schema.js';
import { ShipmentsService } from '../fulfillment/shipments.service.js';
import {
  type AvailableShippingOption,
  courierRefusalMessage,
  type GeoPoint,
} from '../fulfillment/shipping-options.js';
import type { StateChangeRow } from '../state-changes/state-changes.schema.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { UsersService } from '../identity/users.service.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { LocationsService } from '../locations/locations.service.js';
import type { ReservationLine } from '../inventory/reservation-plan.js';
import { StockReservations } from '../inventory/stock-reservations.service.js';
import type { ShipmentMethod } from '../fulfillment/fulfillment.schema.js';
import { toPage } from '../openapi/pagination.contract.js';
import {
  PriceCalculator,
  type Quote,
} from '../pricing/price-calculator.service.js';
import { freeShippingAdjustment } from '../pricing/promotion-engine.js';
import {
  type PromotionCheck,
  Promotions,
} from '../pricing/promotions.service.js';
import { toMobileNumber } from '../notifications/phone-number.js';
import { MoneySourceRegistry } from '../settings/money-source.registry.js';
import { SettingsService } from '../settings/settings.service.js';
import { OnlinePaymentGate } from './online-payment-gate.js';
import {
  type OrderAdjustmentRow,
  orderAdjustments,
  type OrderItemComponentRow,
  orderItemComponents,
  type OrderItemRow,
  orderItems,
  type OrderRow,
  orders,
  type OrderPaymentMethod,
  type OrderChannel,
  type OrderState,
} from './orders.schema.js';
import { orderSearchCondition } from './order-search.js';
import { buildOrderRows, type OrderContact } from './order-snapshot.js';
import type { OrderEvent } from './order-state-machine.js';
import { OrderTransitions } from './order-transitions.service.js';
import { ONLINE_PAYMENT_HOLD_MINUTES } from './payment-expiry.service.js';

/** A line with the components of a custom bouquet (empty for a variant line). */
export type OrderItemView = OrderItemRow & {
  components: OrderItemComponentRow[];
};

/** A custom bouquet of a counter sale (POS-04). */
export interface PosBouquetInput {
  name: string;
  qty: number;
  components: readonly { variantId: string; qty: number }[];
}

/**
 * An order with its lines, adjustments, shipment and the shipment's selected
 * rate; lines in placement order.
 */
export interface OrderView {
  order: OrderRow;
  items: OrderItemView[];
  adjustments: OrderAdjustmentRow[];
  shipment: ShipmentRow;
  selectedRate: ShippingRateRow;
}

/** A row of the ready-pickups list of a store (POS-05). */
export interface ReadyPickup {
  id: string;
  number: string;
  contactName: string | null;
  contactPhone: string | null;
  paymentMethod: OrderPaymentMethod;
  paymentState: OrderRow['paymentState'];
  total: bigint;
  /** `total - payment_total`: what the customer still owes. */
  outstanding: bigint;
  /** Number of order lines. */
  itemCount: number;
  pickupExpiresAt: Date | null;
  placedAt: Date;
  recipientName: string | null;
  recipientPhone: string | null;
  isAnonymous: boolean;
}

export type PosQueueState = 'confirmed' | 'assembling' | 'in_delivery';

/** A row of the order queue of a store (POS-03). */
export interface PosQueueOrder {
  id: string;
  number: string;
  state: PosQueueState;
  shipmentMethod: ShipmentMethod;
  slotStart: Date | null;
  slotEnd: Date | null;
  paymentMethod: OrderPaymentMethod;
  paymentState: OrderRow['paymentState'];
  contactName: string | null;
  recipientName: string | null;
  isAnonymous: boolean;
  /** Number of order lines. */
  itemCount: number;
  placedAt: Date;
}

/** Fulfilment states the counter queue shows. */
export const POS_QUEUE_STATES = [
  'confirmed',
  'assembling',
  'in_delivery',
] as const;

/** How the customer chose to receive the order. */
export type ShipmentChoice = {
  /** Who receives the order when it is not the contact (FUL-04). */
  recipient?: { name: string; phone: string };
  /** Text of the greeting card (FUL-04). */
  cardMessage?: string;
  /** Do not tell the recipient who sent the order; needs `recipient`. */
  isAnonymous?: boolean;
} & (
  | { method: 'pickup' }
  | ({
      method: 'courier';
      address: string;
      /** Start of the chosen delivery slot (FUL-03); see `placeFromCart`. */
      slotStart?: Date;
    } & GeoPoint)
);

/** Label of the delivery cost adjustment. */
const DELIVERY_LABEL = 'Delivery';

/** Attempts at a free random `number` before giving up (10⁹ numbers). */
const NUMBER_ATTEMPTS = 5;

/** `R` + 9 random digits. */
export function randomOrderNumber(): string {
  return `R${randomInt(0, 1_000_000_000).toString().padStart(9, '0')}`;
}

/**
 * The orders of a customer: the ones placed while signed in and the guest
 * orders (no customer) with the customer's verified email as the contact, or
 * with the verified phone when the order has no email. An order with an email
 * belongs to its mailbox: that is where its messages go, and a mistyped phone
 * must not show it to a stranger. The phone of the profile is not verified
 * and never used here.
 * Shared by `/orders/mine` and the staff filter `customerId`, so both give
 * the same set.
 */
function customerOrdersCondition(customer: AuthenticatedCustomer): SQL {
  const { id, email, verifiedPhone } = customer;
  const contact = or(
    email !== null
      ? sql`lower(${orders.contactEmail}) = ${email.toLowerCase()}`
      : undefined,
    verifiedPhone !== null
      ? and(
          isNull(orders.contactEmail),
          eq(orders.contactMobile, verifiedPhone),
        )
      : undefined,
  );
  const own = eq(orders.customerId, id);
  // Without this check a missing contact would match every guest order.
  return contact ? or(own, and(isNull(orders.customerId), contact))! : own;
}

/**
 * Orders (ORD-01): placing a cart as an order with a snapshot of its lines
 * and adjustments, the guest view by token, the staff reads and staff
 * transitions. States are initialised here and changed only through
 * `OrderTransitions` (ORD-02).
 */
@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly carts: CartService,
    private readonly catalog: CatalogService,
    private readonly moneySources: MoneySourceRegistry,
    private readonly transitions: OrderTransitions,
    private readonly shipments: ShipmentsService,
    private readonly deliveryZones: DeliveryZonesService,
    private readonly deliverySlots: DeliverySlotsService,
    private readonly pricing: PriceCalculator,
    private readonly promotions: Promotions,
    private readonly reservations: StockReservations,
    private readonly onlinePayment: OnlinePaymentGate,
    private readonly stateChanges: StateChanges,
    private readonly users: UsersService,
    private readonly config: AppConfigService,
    private readonly locations: LocationsService,
    private readonly customers: CustomersService,
    private readonly customerParts: CustomerParts,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    // Order totals are amounts in the network currency: any order locks it.
    this.moneySources.register('orders', async () => {
      const rows = await this.db
        .select({ one: sql<number>`1` })
        .from(orders)
        .limit(1);
      return rows.length > 0;
    });
    // Joining two accounts (IAM-09): the orders follow their customer. Only
    // the link changes, so `updated_at` stays.
    this.customerParts.register('orders', {
      move: async (tx, { from, to }) => {
        await tx
          .update(orders)
          .set({ customerId: to, updatedAt: sql`${orders.updatedAt}` })
          .where(eq(orders.customerId, from));
      },
      lock: async (tx, customerId, { noWait }) => {
        await tx
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.customerId, customerId))
          .orderBy(asc(orders.id))
          .for('no key update', noWait ? { noWait } : {});
      },
    });
  }

  /**
   * Turns the cart into an order in one transaction: re-check (`404` / `409`
   * from `CartService.checkout`), delivery options of the cart's store
   * (`409` when the chosen method is not available), snapshot, totals from
   * the same quote plus the delivery cost, the shipment with its frozen
   * rates, cart deleted. The cart is the idempotency key, a guest cart by its
   * token and the cart of an account by `seen.id` (IAM-07): once the order
   * exists, the same cart returns it instead of `404` (with its own shipment,
   * whatever a retry asked for). `seen` is required for an account's cart;
   * with it a cart changed since is `409 CART_CHANGED`.
   *
   * `customerId` links the order of a guest cart to an account; the order of
   * an account's cart is always linked to that account.
   */
  async placeFromCart(
    { owner, seen }: { owner: CartOwner; seen?: SeenCart },
    contact: OrderContact,
    shipment: ShipmentChoice,
    paymentMethod: OrderPaymentMethod,
    localeTag?: string,
    customerId?: string,
  ): Promise<{ token: string; view: OrderView }> {
    let locale: string | null = null;
    if (localeTag !== undefined) {
      const exact = exactLocale(
        localeTag,
        this.config.get('LOCALES', { infer: true }),
      );
      if (!exact) throw new BadRequestException('Unsupported locale');
      locale = exact;
    }
    if (paymentMethod === 'online' && !(await this.onlinePayment.available())) {
      throw new ConflictException('Online payment is not available');
    }
    let cartTokenHash: string | null = null;
    let placedFromCart: SQL | undefined;
    let buyerId = customerId;
    if ('customerId' in owner) {
      if (!seen) {
        throw new BadRequestException(
          'The cart of an account needs `cart` (id and revision)',
        );
      }
      buyerId = owner.customerId;
      placedFromCart = and(
        eq(orders.cartId, seen.id),
        eq(orders.customerId, owner.customerId),
      );
    } else {
      cartTokenHash = hashCartToken(owner.token);
      placedFromCart = eq(orders.cartTokenHash, cartTokenHash);
    }
    return this.db.transaction(async (tx) => {
      // First, before the cart: deleting the account locks the customer, then
      // its cart, so the other order would deadlock with it.
      const linked = buyerId ? await this.customers.hold(tx, buyerId) : false;
      if ('customerId' in owner && !linked) {
        throw new UnauthorizedException('Sign in required');
      }
      let checkout;
      try {
        checkout = await this.carts.checkout(owner, tx, seen);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
        // Gone: either never existed or already placed (a retry, or a
        // concurrent submit that waited on the cart lock, also from another
        // device of the account).
        const [placed] = await tx.select().from(orders).where(placedFromCart);
        if (!placed) throw err;
        return { token: placed.token, view: await this.view(tx, placed) };
      }

      const courier = shipment.method === 'courier';
      const point = courier
        ? { latitude: shipment.latitude, longitude: shipment.longitude }
        : undefined;
      const options = await this.deliveryZones.options(tx, {
        locationId: checkout.locationId,
        point,
        goodsTotal: checkout.quote.itemTotal + checkout.quote.adjustmentTotal,
      });
      const chosen = options.find((o) => o.method === shipment.method)!;
      if (!chosen.available) {
        throw new ConflictException(courierRefusalMessage(chosen));
      }
      const rates = options.filter(
        (o): o is AvailableShippingOption => o.available,
      );
      // A store with a schedule takes courier orders only into a slot; the
      // booking is part of this transaction, so a failed order frees it.
      let slot: { id: string; startsAt: Date; endsAt: Date } | undefined;
      if (courier) {
        const scheduled = await this.deliverySlots.hasSchedule(
          tx,
          checkout.locationId,
        );
        if (scheduled && !shipment.slotStart) {
          throw new ConflictException('Choose a delivery slot');
        }
        if (!scheduled && shipment.slotStart) {
          throw new ConflictException('This store has no delivery slots');
        }
        if (scheduled) {
          const booked = await this.deliverySlots.book(
            tx,
            checkout.locationId,
            shipment.slotStart!,
          );
          slot = {
            id: booked.id,
            startsAt: booked.startsAt,
            endsAt: booked.endsAt,
          };
        }
      }
      const quote = this.withDelivery(
        checkout.quote,
        chosen.cost,
        checkout.promotion,
      );

      const summaries = await this.catalog.variantSummaries(
        quote.lines.map((l) => l.variantId),
        tx,
      );
      const token = randomBytes(32).toString('base64url');
      const rows = buildOrderRows({
        quote,
        summaries,
        contact,
      });
      const placedAt = new Date();
      const order = await this.insertOrder(tx, {
        ...rows.order,
        contactMobile: toMobileNumber(
          contact.phone,
          (await this.settings.read(tx)).country,
        ),
        token,
        channel: 'online',
        locationId: checkout.locationId,
        cartId: checkout.cartId,
        cartTokenHash,
        // An account deleted meanwhile: a guest order, never an error.
        customerId: linked ? buyerId! : null,
        locale,
        placedAt,
        paymentMethod,
        paymentExpiresAt:
          paymentMethod === 'online'
            ? new Date(
                placedAt.getTime() + ONLINE_PAYMENT_HOLD_MINUTES * 60_000,
              )
            : null,
      });
      // Ids are set here, so a line is matched by id, not by RETURNING order.
      const itemIdByKey = new Map(rows.items.map((i) => [i.key, uuidv7()]));
      const items = await tx
        .insert(orderItems)
        .values(
          rows.items.map((i) => ({
            ...i.row,
            id: itemIdByKey.get(i.key)!,
            orderId: order.id,
          })),
        )
        .returning();
      await this.reservations.reserve(
        tx,
        { type: 'order', id: order.id },
        order.locationId,
        items.map((i) => reservationLine(i)),
      );
      const created = await this.shipments.create(tx, {
        orderId: order.id,
        locationId: order.locationId,
        method: shipment.method,
        address: courier ? shipment.address : undefined,
        point,
        slot,
        rates,
        recipient: shipment.recipient,
        cardMessage: shipment.cardMessage,
        isAnonymous: shipment.isAnonymous,
      });
      const adjustments = rows.adjustments.length
        ? await tx
            .insert(orderAdjustments)
            .values(
              rows.adjustments.map(({ lineKey, onShipment, row }) => ({
                ...row,
                // The delivery cost comes from the selected rate.
                sourceId:
                  row.sourceType === 'shipping'
                    ? created.selectedRate.id
                    : row.sourceId,
                orderId: order.id,
                orderItemId:
                  lineKey === null ? null : itemIdByKey.get(lineKey)!,
                shipmentId: onShipment ? created.shipment.id : null,
              })),
            )
            .returning()
        : [];
      // A code that gave nothing (free shipping on a pickup, a percent that
      // rounds to zero) is not a use: a single-use code must not burn on it.
      const promotion = checkout.promotion;
      if (
        promotion &&
        quote.adjustments.some(
          (a) =>
            a.source === 'promotion' && a.sourceId === promotion.promotionId,
        )
      ) {
        await this.promotions.redeem(tx, {
          promotionId: promotion.promotionId,
          couponCodeId: promotion.couponCodeId,
          orderId: order.id,
        });
      }
      await this.carts.complete(checkout.cartId, tx);
      // Paid in the store: nothing to wait for, confirm at once (docs/modules/orders/order-states.md).
      const placed =
        paymentMethod === 'in_store'
          ? await this.transitions.changeState(tx, order.id, 'confirm', null)
          : order;
      return {
        token,
        view: {
          order: placed,
          items: items.map((i) => ({ ...i, components: [] })),
          adjustments,
          shipment: created.shipment,
          selectedRate: created.selectedRate,
        },
      };
    });
  }

  /**
   * The counter sale made with this idempotency key (POS-01), or `null`.
   * The caller holds the key's advisory lock, so a concurrent first sale
   * with the same key is already committed or waiting.
   */
  async findPosSale(tx: Transaction, key: string): Promise<OrderView | null> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.posSaleKey, key));
    return order ? this.view(tx, order) : null;
  }

  /** Order numbers by order id (POS-02 shift reports); unknown ids are absent. */
  async numbersByIds(ids: readonly string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(inArray(orders.id, [...ids]));
    return new Map(rows.map((r) => [r.id, r.number]));
  }

  /**
   * Writes a counter sale in the caller's transaction (POS-01): an order of
   * channel `pos`, `placed`, with its lines, stock reserved and a pickup
   * shipment at the store. The caller pays it and moves it with `sell`. `404`
   * when the location is not an active store; `409` naming the variants that
   * are not sold at the storefront or have no price; `409 insufficient_stock`
   * from the reservation. No contact, no adjustments.
   */
  async createPosSale(
    tx: Transaction,
    input: {
      locationId: string;
      lines: readonly { variantId: string; qty: number }[];
      bouquets: readonly PosBouquetInput[];
      key: string;
    },
  ): Promise<OrderView> {
    if (!(await this.locations.isActiveStore(input.locationId, tx))) {
      throw new NotFoundException('Store not found');
    }
    const componentIds = input.bouquets.flatMap((b) =>
      b.components.map((c) => c.variantId),
    );
    const ids = [
      ...new Set([...input.lines.map((l) => l.variantId), ...componentIds]),
    ];
    const visible = await this.catalog.storefrontVisible(ids, tx);
    // One price per variant, read once: the plain lines and the components
    // of every bouquet come from the same numbers.
    const unit = await this.pricing.quote(
      {
        lines: ids
          .filter((id) => visible.has(id))
          .map((id) => ({ key: id, variantId: id, qty: 1 })),
      },
      tx,
    );
    const unitPrices = new Map(unit.lines.map((l) => [l.key, l.unitPrice]));
    const recipes = await this.catalog.kitRecipes(componentIds, tx);
    const kitComponents = [...new Set(componentIds)].filter(
      (id) => recipes.get(id)?.kitType !== 'none',
    );
    const refused = [
      ...new Set([
        ...ids.filter((id) => !visible.has(id)),
        ...unit.unpriced,
        ...kitComponents.filter((id) => visible.has(id)),
      ]),
    ];
    if (refused.length) {
      throw new ConflictException(
        `Not for sale at the counter (not sellable, without a price, or a kit inside a bouquet): ${refused.join(', ')}`,
      );
    }
    const bouquetLines = input.bouquets.map((b, index) => ({
      key: `bouquet:${index}`,
      variantId: null,
      qty: b.qty,
      unitPrice: b.components.reduce(
        (sum, c) => sum + unitPrices.get(c.variantId)! * BigInt(c.qty),
        0n,
      ),
    }));
    const quote = {
      ...this.pricing.calculate([
        ...input.lines.map((l) => ({
          key: l.variantId,
          variantId: l.variantId,
          qty: l.qty,
          unitPrice: unitPrices.get(l.variantId)!,
        })),
        ...bouquetLines,
      ]),
      unpriced: [],
    };
    const options = await this.deliveryZones.options(tx, {
      locationId: input.locationId,
      goodsTotal: quote.itemTotal,
    });
    const pickup = options.find(
      (o): o is AvailableShippingOption => o.method === 'pickup' && o.available,
    );
    if (!pickup) throw new ConflictException('The store has no pickup rate');
    // Pickup is always free (FUL-02); the sale's total has no shipping line,
    // so a paid pickup would be silently lost. Fail loudly if that changes.
    if (pickup.cost !== 0n) {
      throw new Error(
        `Pickup costs ${pickup.cost}: a POS sale assumes it is free`,
      );
    }

    const summaries = await this.catalog.variantSummaries(ids, tx);
    const rows = buildOrderRows({
      quote,
      summaries,
      contact: null,
      bouquetNames: new Map(
        input.bouquets.map((b, index) => [`bouquet:${index}`, b.name]),
      ),
    });
    const order = await this.insertOrder(tx, {
      ...rows.order,
      token: randomBytes(32).toString('base64url'),
      channel: 'pos',
      locationId: input.locationId,
      cartId: null,
      cartTokenHash: null,
      customerId: null,
      locale: null,
      placedAt: new Date(),
      paymentMethod: 'in_store',
      paymentExpiresAt: null,
      posSaleKey: input.key,
    });
    // Ids are set here, so a bouquet is matched to its line by id, not by
    // RETURNING order.
    const itemIdByKey = new Map(rows.items.map((i) => [i.key, uuidv7()]));
    const items = await tx
      .insert(orderItems)
      .values(
        rows.items.map((i) => ({
          ...i.row,
          id: itemIdByKey.get(i.key)!,
          orderId: order.id,
        })),
      )
      .returning();
    const bouquetByItem = new Map<string, PosBouquetInput>(
      input.bouquets.map((b, index) => [
        itemIdByKey.get(`bouquet:${index}`)!,
        b,
      ]),
    );
    const componentRows = bouquetByItem.size
      ? await tx
          .insert(orderItemComponents)
          .values(
            [...bouquetByItem].flatMap(([itemId, b]) =>
              b.components.map((c) => ({
                orderItemId: itemId,
                variantId: c.variantId,
                productName: summaries.get(c.variantId)!.productName,
                sku: summaries.get(c.variantId)!.sku,
                qty: c.qty,
                unitPrice: unitPrices.get(c.variantId)!,
              })),
            ),
          )
          .returning()
      : [];
    await this.reservations.reserve(
      tx,
      { type: 'order', id: order.id },
      order.locationId,
      items.map((i) => reservationLine(i, bouquetByItem.get(i.id)?.components)),
    );
    const created = await this.shipments.create(tx, {
      orderId: order.id,
      locationId: order.locationId,
      method: 'pickup',
      rates: [pickup],
    });
    return {
      order,
      items: items.map((i) => ({
        ...i,
        components: componentRows
          .filter((c) => c.orderItemId === i.id)
          .sort((a, b) => (a.id < b.id ? -1 : 1)),
      })),
      adjustments: [],
      shipment: created.shipment,
      selectedRate: created.selectedRate,
    };
  }

  /**
   * The id and store of the order with this number, read without a lock (the
   * handover learns the store first, POS-05); `404` for an unknown number.
   */
  async locateByNumber(
    tx: Transaction,
    number: string,
  ): Promise<{ id: string; locationId: string }> {
    const [order] = await tx
      .select({ id: orders.id, locationId: orders.locationId })
      .from(orders)
      .where(eq(orders.number, number));
    if (!order) throw orderNotFound();
    return order;
  }

  /** The order as the staff view, read in the caller's transaction; `404`. */
  async viewById(tx: Transaction, orderId: string): Promise<OrderView> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId));
    if (!order) throw orderNotFound();
    return this.view(tx, order);
  }

  /**
   * The ready pickup orders of a store (POS-05), oldest first (keyset on the
   * order id), with the recipient from the shipment. `q` matches the number
   * (prefix), the contact or recipient name (contains) and, for a term
   * written like a phone, the contact or recipient phone (`phoneContains`).
   */
  async readyPickups(
    db: Database | Transaction,
    query: { locationId: string; q?: string; limit: number; cursor?: string },
  ): Promise<{ items: ReadyPickup[]; nextCursor: string | null }> {
    let search: SQL | undefined;
    if (query.q) {
      const contains = likePattern(query.q);
      const recipientIds = await this.shipments.pickupOrderIdsByRecipient(db, {
        locationId: query.locationId,
        q: query.q,
      });
      search = or(
        sql`${orders.number} ilike ${contains.slice(1)}`,
        sql`${orders.contactName} ilike ${contains}`,
        phoneContains(orders.contactPhone, query.q),
        recipientIds.length
          ? sql`${orders.id} = any(${sql.param(recipientIds)}::uuid[])`
          : undefined,
      );
    }
    const rows = await db
      .select({
        id: orders.id,
        number: orders.number,
        contactName: orders.contactName,
        contactPhone: orders.contactPhone,
        paymentMethod: orders.paymentMethod,
        paymentState: orders.paymentState,
        total: orders.total,
        paymentTotal: orders.paymentTotal,
        pickupExpiresAt: orders.pickupExpiresAt,
        placedAt: orders.placedAt,
        itemCount: sql<number>`(select count(*)::int from ${orderItems} where ${orderItems.orderId} = "orders"."id")`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.state, 'ready_for_pickup'),
          eq(orders.locationId, query.locationId),
          search,
          query.cursor ? gt(orders.id, query.cursor) : undefined,
        ),
      )
      .orderBy(asc(orders.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const recipients = await this.shipments.recipientsForOrders(
      db,
      page.items.map((r) => r.id),
    );
    return {
      items: page.items.map(({ paymentTotal, ...r }) => ({
        ...r,
        outstanding: r.total - paymentTotal,
        recipientName: recipients.get(r.id)?.recipientName ?? null,
        recipientPhone: recipients.get(r.id)?.recipientPhone ?? null,
        isAnonymous: recipients.get(r.id)?.isAnonymous ?? false,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * The online orders of a store that need work at the counter (POS-03), in
   * `states` (default all of `POS_QUEUE_STATES`), oldest first (keyset on the
   * order id), with the shipment method, slot and recipient.
   */
  async posQueue(
    db: Database | Transaction,
    query: {
      locationId: string;
      states?: readonly PosQueueState[];
      limit: number;
      cursor?: string;
    },
  ): Promise<{ items: PosQueueOrder[]; nextCursor: string | null }> {
    const rows = await db
      .select({
        id: orders.id,
        number: orders.number,
        state: sql<PosQueueState>`${orders.state}`,
        paymentMethod: orders.paymentMethod,
        paymentState: orders.paymentState,
        contactName: orders.contactName,
        placedAt: orders.placedAt,
        itemCount: sql<number>`(select count(*)::int from ${orderItems} where ${orderItems.orderId} = "orders"."id")`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.channel, 'online'),
          eq(orders.locationId, query.locationId),
          inArray(orders.state, [...(query.states ?? POS_QUEUE_STATES)]),
          query.cursor ? gt(orders.id, query.cursor) : undefined,
        ),
      )
      .orderBy(asc(orders.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const shipments = await this.shipments.queueDataForOrders(
      db,
      page.items.map((r) => r.id),
    );
    return {
      items: page.items.flatMap((r) => {
        const s = shipments.get(r.id);
        // Every order has its shipment from placement; skip a broken one.
        if (!s) return [];
        return [
          {
            ...r,
            shipmentMethod: s.method,
            slotStart: s.slotStart,
            slotEnd: s.slotEnd,
            recipientName: s.recipientName,
            isAnonymous: s.isAnonymous,
          },
        ];
      }),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * The order behind a guest token with the states it has been in, oldest
   * first; `404` for an unknown token.
   */
  async byToken(token: string): Promise<{
    view: OrderView;
    steps: { state: OrderRow['state']; at: Date }[];
  }> {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.token, token));
    if (!order) throw orderNotFound();
    const changes = await this.stateChanges.forOrder(this.db, order.id);
    return {
      view: await this.view(this.db, order),
      steps: changes
        .filter((c) => c.entityType === 'order' && c.field === 'state')
        .map((c) => ({
          state: c.nextState as OrderRow['state'],
          at: c.createdAt,
        })),
    };
  }

  /** Staff read by number; `403` outside the user's locations. */
  async byNumber(user: AuthenticatedUser, number: string): Promise<OrderView> {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.number, number));
    if (!order) throw orderNotFound();
    assertLocationAccess(user, order.locationId);
    return this.view(this.db, order);
  }

  /**
   * The order's state changes (order, payments, shipment), oldest first,
   * with the names of the staff who caused them; same access as `byNumber`.
   */
  async history(
    user: AuthenticatedUser,
    number: string,
  ): Promise<{
    changes: StateChangeRow[];
    names: ReadonlyMap<string, string>;
  }> {
    const orderId = await this.orderIdForStaff(user, number);
    const changes = await this.stateChanges.forOrder(this.db, orderId);
    const ids = [...new Set(changes.map((c) => c.userId).filter(Boolean))];
    const names = await this.users.namesByIds(ids as string[]);
    return { changes, names };
  }

  /**
   * The id of the order with this number for a staff read of something that
   * hangs off the order (its payments); `404`, `403` outside the user's
   * locations.
   */
  async orderIdForStaff(
    user: AuthenticatedUser,
    number: string,
  ): Promise<string> {
    const [order] = await this.db
      .select({ id: orders.id, locationId: orders.locationId })
      .from(orders)
      .where(eq(orders.number, number));
    if (!order) throw orderNotFound();
    assertLocationAccess(user, order.locationId);
    return order.id;
  }

  /**
   * A staff transition of the order's fulfilment state (`confirm`, `cancel`
   * …): location check, the state machine, the updated staff view.
   */
  async transition(
    user: AuthenticatedUser,
    number: string,
    event: OrderEvent,
  ): Promise<OrderView> {
    return this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ id: orders.id, locationId: orders.locationId })
        .from(orders)
        .where(eq(orders.number, number));
      if (!found) throw orderNotFound();
      assertLocationAccess(user, found.locationId);
      const order = await this.transitions.changeState(
        tx,
        found.id,
        event,
        user.id,
      );
      return this.view(tx, order);
    });
  }

  /**
   * The customer's orders, newest first (`customerOrdersCondition`). Never
   * another customer's order.
   */
  async listForCustomer(
    customer: AuthenticatedCustomer,
    query: { limit: number; cursor?: string },
  ): Promise<{
    items: (OrderRow & { method: ShipmentMethod })[];
    nextCursor: string | null;
  }> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(
        and(
          customerOrdersCondition(customer),
          query.cursor ? lt(orders.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(orders.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const methods = await this.shipments.methodsForOrders(
      this.db,
      page.items.map((o) => o.id),
    );
    return {
      items: page.items.map((o) => {
        const method = methods.get(o.id);
        if (!method) throw new Error(`Order ${o.id} has no shipment`);
        return { ...o, method };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /** Newest first, limited to the locations the user works with. */
  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      locationId?: string;
      state?: OrderState;
      channel?: OrderChannel;
      /** Number, buyer's name, email or phone (`orderSearchCondition`). */
      q?: string;
      /** Only orders that still owe the customer money (PAY-03). */
      refundDue?: boolean;
      /** Orders of this account: its own and guest ones by email or phone. */
      customerId?: string;
    },
  ): Promise<{ items: OrderRow[]; nextCursor: string | null }> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length)
      return { items: [], nextCursor: null };
    let customerFilter: SQL | undefined;
    if (query.customerId) {
      const customer = await this.customers.find(query.customerId);
      if (!customer) return { items: [], nextCursor: null };
      customerFilter = customerOrdersCondition(customer);
    }
    const rows = await this.db
      .select()
      .from(orders)
      .where(
        and(
          customerFilter,
          query.q ? orderSearchCondition(query.q) : undefined,
          query.state ? eq(orders.state, query.state) : undefined,
          query.channel ? eq(orders.channel, query.channel) : undefined,
          query.locationId
            ? eq(orders.locationId, query.locationId)
            : undefined,
          // Cancelled or expired orders whose payment has not gone back in
          // full, and any order paid for more than it costs net of refunds.
          query.refundDue
            ? or(
                and(
                  inArray(orders.state, ['cancelled', 'pickup_expired']),
                  gt(orders.paymentTotal, orders.refundTotal),
                ),
                gt(
                  sql`${orders.paymentTotal} - ${orders.refundTotal}`,
                  orders.total,
                ),
              )
            : undefined,
          scope === 'all' ? undefined : inArray(orders.locationId, [...scope]),
          query.cursor ? lt(orders.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(orders.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit);
  }

  /**
   * The checkout quote with the delivery cost added as a shipping adjustment
   * on the shipment, then the promotion's free shipping (its negative);
   * unchanged for a free delivery or a pickup.
   */
  private withDelivery(
    quote: Quote,
    cost: bigint,
    promotion: PromotionCheck | null,
  ): Quote {
    if (cost === 0n) return quote;
    const free = promotion
      ? freeShippingAdjustment(
          promotion.evaluation,
          promotion.promotionId,
          promotion.code,
          cost,
        )
      : null;
    const breakdown = this.pricing.calculate(quote.lines, [
      ...quote.adjustments.map((a) => ({
        source: a.source,
        sourceId: a.sourceId,
        label: a.label,
        target: a.target,
        amount: a.requestedAmount,
      })),
      {
        source: 'shipping',
        sourceId: null,
        label: DELIVERY_LABEL,
        target: { kind: 'shipment' },
        amount: cost,
      },
      ...(free ? [free] : []),
    ]);
    return { ...breakdown, unpriced: quote.unpriced };
  }

  /**
   * Inserts the order with a fresh random number, retrying on a number
   * collision; `ON CONFLICT DO NOTHING` keeps the transaction usable.
   */
  private async insertOrder(
    tx: Transaction,
    values: Omit<typeof orders.$inferInsert, 'number'>,
  ): Promise<OrderRow> {
    for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt++) {
      const [row] = await tx
        .insert(orders)
        .values({ ...values, number: randomOrderNumber() })
        .onConflictDoNothing({ target: orders.number })
        .returning();
      if (row) {
        for (const field of ['state', 'payment_state'] as const) {
          await this.stateChanges.record(tx, {
            orderId: row.id,
            entityType: 'order',
            entityId: row.id,
            field,
            previousState: null,
            nextState: field === 'state' ? row.state : row.paymentState,
            event: null,
            userId: null,
          });
        }
        return row;
      }
    }
    throw new Error(`No free order number after ${NUMBER_ATTEMPTS} attempts`);
  }

  private async view(
    db: Database | Transaction,
    order: OrderRow,
  ): Promise<OrderView> {
    // Sequential on purpose: `db` may be one transaction's connection.
    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.id));
    const components = await this.componentsOf(db, items);
    const adjustments = await db
      .select()
      .from(orderAdjustments)
      .where(eq(orderAdjustments.orderId, order.id))
      .orderBy(asc(orderAdjustments.id));
    const { shipment, selectedRate } = await this.shipments.forOrder(
      db,
      order.id,
    );
    return {
      order,
      items: items.map((i) => ({
        ...i,
        components: components.get(i.id) ?? [],
      })),
      adjustments,
      shipment,
      selectedRate,
    };
  }

  /** The components of the bouquet lines among `items`, one query. */
  private async componentsOf(
    db: Database | Transaction,
    items: readonly OrderItemRow[],
  ): Promise<Map<string, OrderItemComponentRow[]>> {
    const result = new Map<string, OrderItemComponentRow[]>();
    const ids = items
      .filter((i) => i.kind === 'custom_bouquet')
      .map((i) => i.id);
    if (!ids.length) return result;
    const rows = await db
      .select()
      .from(orderItemComponents)
      .where(inArray(orderItemComponents.orderItemId, ids))
      .orderBy(asc(orderItemComponents.id));
    for (const row of rows) {
      const list = result.get(row.orderItemId) ?? [];
      list.push(row);
      result.set(row.orderItemId, list);
    }
    return result;
  }
}

/** The stock line of an order item: its variant, or a bouquet's components. */
function reservationLine(
  item: OrderItemRow,
  components?: readonly { variantId: string; qty: number }[],
): ReservationLine {
  if (item.variantId !== null) {
    return { lineId: item.id, variantId: item.variantId, qty: item.qty };
  }
  if (!components?.length) {
    throw new Error(`Bouquet line ${item.id} has no components`);
  }
  return { lineId: item.id, qty: item.qty, components };
}

const orderNotFound = () => new NotFoundException('Order not found');
