import { exactLocale, roundCash } from '@flower/i18n';
import { asc, eq, inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  prices,
  productVariants,
  variantComponents,
} from '../../catalog/catalog.schema.js';
import type { CartOwner } from '../../cart/cart-owner.js';
import { customers } from '../../customers/customers.schema.js';
import type { Database } from '../../database/database.module.js';
import { distanceMeters } from '../../fulfillment/shipping-options.js';
import type { OrderEvent } from '../../orders/order-state-machine.js';
import { placeOrderRequestSchema } from '../../orders/orders.contract.js';
import { posHandoverRequestSchema } from '../../pos/pos.contract.js';
import { backdateOrderStep } from '../backdate.js';
import {
  DELIVERY_SCHEDULE,
  DELIVERY_ZONES,
  type StockGroup,
  staffName,
  STREETS,
} from '../network-data.js';
import type { Random } from '../random.js';
import { SEED_STAFF_DOMAIN } from '../reset.js';
import type { SeedStore } from '../seed-types.js';
import type { SeedServices } from '../services.js';
import { affordableBouquets, type StockedKit } from './assemblies.js';
import { ONLINE_PAYMENT_HOLD_MINUTES } from '../../orders/payment-expiry.service.js';
import { localTime, spread } from './clock.js';
import type { DayInfo, SimContext } from './context.js';
import {
  ONLINE_KIT_LINE_SHARE,
  ONLINE_MAX_LINES,
  ONLINE_STOCKED_KIT_SHARE,
} from './demand.js';
import { DELIVERY_FAIL_SHARE, failDelivery } from './returns.js';
import { drawQuantity, type Sellable, type TimelineEvent } from './sales.js';
import { readLocationAvailable } from './state.js';

/**
 * Online orders through checkout (PLT-21). Every step goes through the same
 * service the HTTP API calls (cart, `placeFromCart`, payment start and
 * settle, staff transitions, the POS handover) and is moved to its business
 * time right after it runs (`backdateOrderStep`). The day is split in three
 * steps so that the stock ledger stays in time order (`run.ts`):
 * placements 11:00-14:45, preparation 15:05-15:26, and the courier and
 * handover events inside the store's sales window (`sales.ts`).
 */

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

export const COURIER_SHARE = 0.45;
/** Pickup orders paid online; the rest pay at the counter. */
export const PICKUP_ONLINE_SHARE = 0.5;
/** Online payments nobody finishes: cancelled by the 15-minute deadline. */
export const ABANDONED_SHARE = 0.08;
/** Confirmed orders the customer cancels by phone. */
export const STAFF_CANCEL_SHARE = 0.02;
/** Ready pickups nobody collects before the hold ends. */
export const UNCOLLECTED_SHARE = 0.05;
/** Orders that belong to a seeded customer. */
export const CUSTOMER_SHARE = 0.4;
export const UK_SHARE = 0.7;
export const RECIPIENT_SHARE = 0.3;
const CARD_SHARE = 0.7;
const ANONYMOUS_SHARE = 0.2;
const GUEST_EMAIL_SHARE = 0.5;
export const IN_STORE_CASH_SHARE = 0.6;

const PLACE_FROM = { hour: 11, minute: 0 };
/** Placements end by 14:30 (jitter included), the staff cancel is at 14:45. */
const PLACE_WINDOW_MS = (3 * 60 + 20) * MINUTE_MS;
const PLACE_JITTER_SECONDS = 300;
const STAFF_CANCEL_AT = { hour: 14, minute: 45 };
const ASSEMBLY_AT = { hour: 15, minute: 5 };
const READY_AT = { hour: 15, minute: 15 };
const EXPIRY_AT = { hour: 15, minute: 26 };
const HANDOVER_FROM = { hour: 16, minute: 0 };
const HANDOVER_WINDOW_SECONDS = 3.5 * 3600 - 1;
/** Courier windows start at or after this (the sales window of the day). */
const COURIER_FROM_MINUTES = 16 * 60;
const DISPATCH_BEFORE_SLOT_MS = 20 * MINUTE_MS;
const DELIVERY_MARGIN_MS = 10 * MINUTE_MS;
/** Online payment: 1-5 minutes after placing. */
const PAY_DELAY_SECONDS = { min: 60, max: 300 };
/** The payment deadline of an online order (`PaymentExpiry`). */
const ABANDON_AFTER_MS = ONLINE_PAYMENT_HOLD_MINUTES * MINUTE_MS;

// --- Pure planning (unit-tested) ---

export interface PlannedLine {
  variantId: string;
  qty: number;
}

/** A made-to-order kit with its recipe, priced and visible on the storefront. */
export type MadeToOrderKit = StockedKit;

/**
 * 1-3 distinct lines from the available stock: about half of them bouquets (a
 * stocked kit on the shelf, or a made-to-order kit whose components are all
 * available), the rest plain variants weighted by popularity; quantities from
 * the counter's tables. The stock map is lowered by the planned lines (a
 * made-to-order kit by its components), so several orders of one day never
 * plan more than the store holds. Empty when nothing sellable is left.
 */
export function planOnlineLines(
  stock: Map<string, number>,
  sellable: Pick<Sellable, 'kitIds'> & { prices: ReadonlyMap<string, unknown> },
  madeToOrder: readonly MadeToOrderKit[],
  popularityOf: (variantId: string) => number,
  groupOf: (variantId: string) => StockGroup,
  random: Random,
): PlannedLine[] {
  const onShelf = [...stock.keys()]
    .filter((id) => sellable.prices.has(id))
    .sort();
  const plainIds = onShelf.filter((id) => !sellable.kitIds.has(id));
  const stockedIds = onShelf.filter((id) => sellable.kitIds.has(id));
  const used = new Set<string>();
  const lines: PlannedLine[] = [];
  const wanted = random.int(1, ONLINE_MAX_LINES);
  const left = (id: string) => (used.has(id) ? 0 : (stock.get(id) ?? 0));

  while (lines.length < wanted) {
    const plain = plainIds.filter((id) => left(id) > 0);
    const stocked = stockedIds.filter((id) => left(id) > 0);
    const made = madeToOrder.filter(
      (k) => !used.has(k.id) && affordableBouquets(k, stock, 1) >= 1,
    );
    const hasKit = stocked.length > 0 || made.length > 0;
    const kitFirst = random.chance(ONLINE_KIT_LINE_SHARE);
    // Draw the kind first, then fall back to the other when it is empty.
    const useKit = kitFirst ? hasKit : plain.length === 0 && hasKit;
    if (!useKit && plain.length === 0) break;
    if (useKit) {
      const fromShelf =
        stocked.length > 0 &&
        (made.length === 0 || random.chance(ONLINE_STOCKED_KIT_SHARE));
      if (fromShelf) {
        const variantId = random.pick(stocked);
        const qty = drawQuantity('kit', stock.get(variantId) ?? 0, random);
        stock.set(variantId, (stock.get(variantId) ?? 0) - qty);
        used.add(variantId);
        lines.push({ variantId, qty });
      } else {
        const kit = random.pick(made);
        const qty = drawQuantity(
          'kit',
          affordableBouquets(kit, stock, Number.MAX_SAFE_INTEGER),
          random,
        );
        for (const c of kit.components) {
          stock.set(c.variantId, (stock.get(c.variantId) ?? 0) - c.qty * qty);
        }
        used.add(kit.id);
        lines.push({ variantId: kit.id, qty });
      }
    } else {
      const variantId = random.weighted(plain, popularityOf);
      const qty = drawQuantity(
        groupOf(variantId),
        stock.get(variantId) ?? 0,
        random,
      );
      stock.set(variantId, (stock.get(variantId) ?? 0) - qty);
      used.add(variantId);
      lines.push({ variantId, qty });
    }
  }
  return lines;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/**
 * The radius of the farthest delivery zone the goods total allows (its
 * `minOrderTotal` is covered); `null` when no zone does.
 */
export function courierRadius(
  zones: readonly { radiusM: number; minOrderTotal: bigint }[],
  goodsTotal: bigint,
): number | null {
  let best: number | null = null;
  for (const zone of zones) {
    if (zone.minOrderTotal > goodsTotal) continue;
    if (best === null || zone.radiusM > best) best = zone.radiusM;
  }
  return best;
}

/** Metres in one degree of latitude. */
const METRES_PER_DEGREE = 111_320;
/** The point stays this share of the way to the zone edge at most. */
const EDGE_MARGIN = 0.97;
const MIN_DISTANCE_M = 300;

/**
 * A delivery point at a random bearing and distance from the store, inside
 * `maxRadiusM` (area-uniform, so most points lie in the outer bands).
 */
export function planCourierPoint(
  store: GeoPoint,
  maxRadiusM: number,
  random: Random,
): GeoPoint {
  const distance = Math.max(
    MIN_DISTANCE_M,
    maxRadiusM * EDGE_MARGIN * Math.sqrt(random.next()),
  );
  const bearing = random.float(0, 2 * Math.PI);
  const dLat = (distance * Math.cos(bearing)) / METRES_PER_DEGREE;
  const dLon =
    (distance * Math.sin(bearing)) /
    (METRES_PER_DEGREE * Math.cos((store.latitude * Math.PI) / 180));
  const point = {
    latitude: Number((store.latitude + dLat).toFixed(6)),
    longitude: Number((store.longitude + dLon).toFixed(6)),
  };
  // Rounding to 6 decimals moves a point by centimetres: stay inside anyway.
  return distanceMeters(store, point) <= maxRadiusM ? point : store;
}

/** A short Ukrainian street address in Kyiv. */
export function planAddress(random: Random): string {
  const flat = random.chance(0.6) ? `, кв. ${random.int(1, 180)}` : '';
  return `${random.pick(STREETS)}, ${random.int(1, 140)}${flat}`;
}

/** A delivery window the courier flow can use on a day. */
export interface CourierWindow {
  startsAt: Date;
  endsAt: Date;
  capacity: number;
}

/**
 * The store's delivery windows of the weekday that start at or after 16:00:
 * the courier events run inside the sales window (15:30-19:30) and the day
 * is executed step by step, so earlier windows are out of reach.
 */
export function courierWindows(
  weekday: number,
  localAt: (hour: number, minute: number) => Date,
  schedule: readonly {
    weekday: number;
    startsAt: string;
    endsAt: string;
    capacity: number;
  }[] = DELIVERY_SCHEDULE,
): CourierWindow[] {
  const clock = (text: string) => {
    const [h, m] = text.split(':').map(Number);
    return { h: h!, m: m!, minutes: h! * 60 + m! };
  };
  return schedule
    .filter(
      (w) =>
        w.weekday === weekday &&
        clock(w.startsAt).minutes >= COURIER_FROM_MINUTES,
    )
    .map((w) => ({
      startsAt: localAt(clock(w.startsAt).h, clock(w.startsAt).m),
      endsAt: localAt(clock(w.endsAt).h, clock(w.endsAt).m),
      capacity: w.capacity,
    }));
}

/** A seeded storefront customer. */
export interface SeedCustomer {
  id: string;
  /** Null for an account that signs in by phone (IAM-05). */
  email: string | null;
  name: string | null;
  phone: string | null;
}

export interface PlannedBuyer {
  contact: { name: string; phone: string; email?: string };
  customerId?: string;
  /** Locale tag as in LOCALES, absent when the network has no such locale. */
  locale?: string;
  recipient?: { name: string; phone: string };
  cardMessage?: string;
  isAnonymous?: boolean;
}

const CARD_MESSAGES = [
  'З днем народження!',
  'Дякую за все!',
  "З любов'ю",
  'Вітаю з новосіллям!',
  'Одужуй швидше',
  'З річницею!',
  'Ти найкраща',
  "Щастя і здоров'я!",
] as const;

const MOBILE_CODES = [50, 63, 66, 67, 68, 73, 93, 95, 96, 97, 98, 99] as const;

export function planPhone(random: Random): string {
  return `+380 ${random.pick(MOBILE_CODES)} ${random.int(100, 999)} ${random.int(10, 99)} ${random.int(10, 99)}`;
}

/**
 * Who orders: about 40 % a seeded customer (their email, and their name and
 * phone when they have them), the rest guests with a generated name and
 * phone, half of them with an email; about 30 % send the order to another
 * recipient with a card, some anonymously; locale `uk` about 70 %.
 */
export function planBuyer(
  random: Random,
  customerList: readonly SeedCustomer[],
  guestSerial: number,
  locales: { uk?: string; en?: string },
): PlannedBuyer {
  const buyer: PlannedBuyer = { contact: { name: '', phone: '' } };
  const customer =
    customerList.length > 0 && random.chance(CUSTOMER_SHARE)
      ? random.pick(customerList)
      : null;
  if (customer) {
    buyer.customerId = customer.id;
    buyer.contact = {
      name: customer.name ?? staffName(random),
      phone: customer.phone ?? planPhone(random),
      ...(customer.email !== null && { email: customer.email }),
    };
  } else {
    buyer.contact = { name: staffName(random), phone: planPhone(random) };
    if (random.chance(GUEST_EMAIL_SHARE)) {
      buyer.contact.email = `guest.${guestSerial}@${SEED_STAFF_DOMAIN}`;
    }
  }
  const wantsUk = random.chance(UK_SHARE);
  buyer.locale = wantsUk
    ? (locales.uk ?? locales.en)
    : (locales.en ?? locales.uk);
  if (random.chance(RECIPIENT_SHARE)) {
    buyer.recipient = { name: staffName(random), phone: planPhone(random) };
    if (random.chance(CARD_SHARE))
      buyer.cardMessage = random.pick(CARD_MESSAGES);
    buyer.isAnonymous = random.chance(ANONYMOUS_SHARE);
  }
  return buyer;
}

/** Placement times: ascending, spread from 11:00, the last by about 14:30. */
export function placementTimes(
  start: Date,
  count: number,
  random: Random,
): Date[] {
  return Array.from({ length: count }, (_, i) => {
    const base = spread(start, PLACE_WINDOW_MS, i, count).getTime();
    return new Date(base + random.int(0, PLACE_JITTER_SECONDS) * SECOND_MS);
  }).sort((a, b) => a.getTime() - b.getTime());
}

export type OrderOutcome = 'abandoned' | 'staff_cancel' | 'fulfil';

/** What becomes of an order: an unpaid online order is abandoned, a confirmed one cancelled by phone. */
export function planOutcome(
  paymentMethod: 'online' | 'in_store',
  random: Random,
): OrderOutcome {
  if (paymentMethod === 'online' && random.chance(ABANDONED_SHARE)) {
    return 'abandoned';
  }
  return random.chance(STAFF_CANCEL_SHARE) ? 'staff_cancel' : 'fulfil';
}

/** The business times of a fulfilled order after placement. */
export interface OrderFlow {
  startAssemblyAt: Date;
  /** Pickup only. */
  readyAt: Date | null;
  /** Pickup only; `null` for an order nobody collects. */
  handoverAt: Date | null;
  /** How an `in_store` pickup pays at the counter. */
  counterMethod: 'pos_cash' | 'pos_card' | null;
  /** Courier only. */
  dispatchAt: Date | null;
  completeAt: Date | null;
  /** Courier only: nobody accepts the delivery, the bouquet comes back (ORD-04). */
  deliveryFails: boolean;
}

/**
 * `start_assembly` 15:05-15:15, `mark_ready` 15:15-15:25, the handover
 * 16:00-19:30; a courier order is dispatched 20 minutes before its slot and
 * completed inside it (10 minutes from either edge).
 */
export function planFlow(
  input: {
    method: 'pickup' | 'courier';
    paymentMethod: 'online' | 'in_store';
    slot: { startsAt: Date; endsAt: Date } | null;
    localAt: (hour: number, minute: number) => Date;
    /** The delivery fails; decided by the caller from its own fork of the random. */
    deliveryFails?: boolean;
  },
  random: Random,
): OrderFlow {
  const { localAt } = input;
  const at = (clock: { hour: number; minute: number }, seconds: number) =>
    new Date(localAt(clock.hour, clock.minute).getTime() + seconds * SECOND_MS);
  const startAssemblyAt = at(ASSEMBLY_AT, random.int(0, 599));
  if (input.method === 'courier') {
    const slot = input.slot;
    if (!slot) throw new Error('A courier order needs its slot');
    const room = Math.max(
      0,
      (slot.endsAt.getTime() - slot.startsAt.getTime()) / SECOND_MS -
        (2 * DELIVERY_MARGIN_MS) / SECOND_MS,
    );
    return {
      startAssemblyAt,
      readyAt: null,
      handoverAt: null,
      counterMethod: null,
      dispatchAt: new Date(slot.startsAt.getTime() - DISPATCH_BEFORE_SLOT_MS),
      completeAt: new Date(
        slot.startsAt.getTime() +
          DELIVERY_MARGIN_MS +
          random.int(0, Math.floor(room)) * SECOND_MS,
      ),
      deliveryFails: input.deliveryFails ?? false,
    };
  }
  const collected = !random.chance(UNCOLLECTED_SHARE);
  return {
    startAssemblyAt,
    readyAt: at(READY_AT, random.int(0, 599)),
    handoverAt: collected
      ? at(HANDOVER_FROM, random.int(0, Math.floor(HANDOVER_WINDOW_SECONDS)))
      : null,
    counterMethod:
      input.paymentMethod === 'in_store'
        ? random.chance(IN_STORE_CASH_SHARE)
          ? 'pos_cash'
          : 'pos_card'
        : null,
    dispatchAt: null,
    completeAt: null,
    deliveryFails: false,
  };
}

// --- State across the day steps ---

/** A confirmed order waiting for its preparation and its sales-window events. */
export interface ActiveOrder {
  orderId: string;
  number: string;
  storeId: string;
  method: 'pickup' | 'courier';
  paymentMethod: 'online' | 'in_store';
  total: bigint;
  flow: OrderFlow;
}

/** A ready pickup nobody collected: expires when its hold ends. */
export interface UncollectedOrder {
  orderId: string;
  deadline: Date;
}

/** What the online steps remember between the three steps and between days. */
export interface OnlineState {
  customers: SeedCustomer[];
  /** `uk` and `en` as the tags LOCALES holds (`exactLocale`), when it holds them. */
  locales: { uk?: string; en?: string };
  /** Store id -> confirmed orders of the current day. */
  active: Map<string, ActiveOrder[]>;
  uncollected: UncollectedOrder[];
  /** `<store id>:<slot start ms>` -> bookings the seed holds in that window. */
  slotBooked: Map<string, number>;
  /** Made-to-order kits the storefront sells. */
  madeToOrder: MadeToOrderKit[];
  /** Numbers the guest emails. */
  guests: number;
  /** Store id -> hours a ready pickup is held. */
  holdHours: Map<string, number>;
}

/** Reads the seeded customers and the made-to-order kits once per run. */
export async function createOnlineState(
  services: SeedServices,
  db: Database,
): Promise<OnlineState> {
  const rows = await db
    .select({
      id: customers.id,
      email: customers.email,
      name: customers.name,
      phone: customers.phone,
    })
    .from(customers)
    // The phone orders the accounts without an email, so a run is repeatable.
    .orderBy(asc(customers.email), asc(customers.verifiedPhone));
  const locales = services.contentLocales.locales;
  const uk = exactLocale('uk', locales);
  const en = exactLocale('en', locales);
  return {
    customers: rows,
    locales: {
      ...(uk ? { uk } : {}),
      ...(en ? { en } : {}),
    },
    active: new Map(),
    uncollected: [],
    slotBooked: new Map(),
    madeToOrder: await readMadeToOrderKits(services, db),
    guests: 0,
    holdHours: new Map(),
  };
}

/** Made-to-order kits that are visible on the storefront and priced, with their recipes. */
async function readMadeToOrderKits(
  services: SeedServices,
  db: Database,
): Promise<MadeToOrderKit[]> {
  const rows = await db
    .select({
      kitId: variantComponents.kitVariantId,
      variantId: variantComponents.componentVariantId,
      qty: variantComponents.qty,
    })
    .from(variantComponents)
    .innerJoin(
      productVariants,
      eq(productVariants.id, variantComponents.kitVariantId),
    )
    .where(eq(productVariants.kitType, 'made_to_order'))
    .orderBy(
      asc(variantComponents.kitVariantId),
      asc(variantComponents.position),
    );
  const kits = new Map<string, MadeToOrderKit>();
  for (const { kitId, ...component } of rows) {
    const kit = kits.get(kitId) ?? { id: kitId, components: [] };
    kit.components.push(component);
    kits.set(kitId, kit);
  }
  const ids = [...kits.keys()];
  if (!ids.length) return [];
  const visible = await services.catalog.storefrontVisible(ids);
  const priced = new Set(
    (
      await db
        .select({ variantId: prices.variantId })
        .from(prices)
        .where(inArray(prices.variantId, ids))
    ).map((r) => r.variantId),
  );
  return [...kits.values()].filter(
    (k) => visible.has(k.id) && priced.has(k.id),
  );
}

// --- Execution ---

/** One service call of an order, then its backdating (rows found by the mark). */
async function step(
  ctx: SimContext,
  orderId: string,
  at: Date,
  kind: Parameters<typeof backdateOrderStep>[4],
  run: () => Promise<unknown>,
  options?: Parameters<typeof backdateOrderStep>[5],
): Promise<void> {
  const mark = uuidv7();
  await run();
  await backdateOrderStep(ctx.db, orderId, mark, at, kind, options);
}

const slotKey = (storeId: string, startsAt: Date) =>
  `${storeId}:${startsAt.getTime()}`;

async function holdHoursOf(ctx: SimContext, storeId: string): Promise<number> {
  const known = ctx.online.holdHours.get(storeId);
  if (known !== undefined) return known;
  const hours = await ctx.services.locations.pickupHoldHours(storeId);
  ctx.online.holdHours.set(storeId, hours);
  return hours;
}

/**
 * Placements (11:00-14:45): each store receives `onlineOrdersPerStoreDay`
 * orders planned from its available stock. An order goes through cart,
 * checkout and, when paid online, the payment start and settle; a share of
 * online orders is abandoned (cancelled by the payment deadline 15 minutes
 * later) and a share of confirmed ones cancelled by staff at 14:45. These
 * steps write no stock movement, only reservations.
 */
export async function runOnlinePlacements(
  ctx: SimContext,
  day: DayInfo,
  sellable: Sellable,
): Promise<void> {
  const { db, master, services, profile, online } = ctx;
  const localAt = (hour: number, minute: number) =>
    localTime(ctx.timeZone, day.date, hour, minute);
  for (const [storeIndex, store] of master.stores.entries()) {
    const random = ctx.random.fork(`day${day.index}:online:${storeIndex}`);
    const count = random.int(
      profile.onlineOrdersPerStoreDay.min,
      profile.onlineOrdersPerStoreDay.max,
    );
    if (count === 0) continue;
    const stock = await readLocationAvailable(db, store.id);
    const geo = await services.locations.geo(store.id);
    if (!geo?.point) throw new Error(`Store ${store.name} has no coordinates`);
    const windows = courierWindows(day.weekday, localAt);
    const times = placementTimes(
      localAt(PLACE_FROM.hour, PLACE_FROM.minute),
      count,
      random,
    );
    for (const [n, at] of times.entries()) {
      const lines = planOnlineLines(
        stock,
        sellable,
        online.madeToOrder,
        (id) => ctx.variantById.get(id)?.popularity ?? 1,
        (id) => ctx.variantById.get(id)?.group ?? 'flowers',
        random,
      );
      if (!lines.length) break;
      await placeOne(ctx, day, store, geo.point, lines, windows, at, n, random);
    }
  }
}

async function placeOne(
  ctx: SimContext,
  day: DayInfo,
  store: SeedStore,
  storePoint: GeoPoint,
  lines: PlannedLine[],
  windows: readonly CourierWindow[],
  at: Date,
  n: number,
  random: Random,
): Promise<void> {
  const { db, services, online, master } = ctx;
  const free = windows.filter(
    (w) =>
      (online.slotBooked.get(slotKey(store.id, w.startsAt)) ?? 0) < w.capacity,
  );
  const courier = free.length > 0 && random.chance(COURIER_SHARE);
  const window = courier ? random.pick(free) : null;
  const paymentMethod: 'online' | 'in_store' =
    courier || random.chance(PICKUP_ONLINE_SHARE) ? 'online' : 'in_store';
  const buyer = planBuyer(
    random,
    online.customers,
    ++online.guests,
    online.locales,
  );
  const outcome = planOutcome(paymentMethod, random);

  // A signed-in buyer orders from the cart of the account (IAM-07).
  let owner: CartOwner;
  if (buyer.customerId) {
    await services.carts.open(buyer.customerId, store.id);
    owner = { customerId: buyer.customerId };
  } else {
    owner = { token: (await services.carts.create(store.id)).token };
  }
  let view = null;
  for (const line of lines) {
    view = await services.carts.setItem(owner, line.variantId, line.qty);
  }
  if (!view?.checkoutReady) {
    throw new Error(
      `Seed cart of ${store.name} is not ready: ${JSON.stringify(view?.issues)} ${JSON.stringify(view?.items.map((i) => i.issues))}`,
    );
  }
  const goodsTotal = view.itemTotal + view.adjustmentTotal;

  let point: GeoPoint | undefined;
  let upcoming: Date | undefined;
  if (window) {
    const radius = courierRadius(DELIVERY_ZONES, goodsTotal);
    if (radius === null) throw new Error('No delivery zone takes the order');
    point = planCourierPoint(storePoint, radius, random);
    const slots = await services.deliverySlots.slots(db, store.id);
    upcoming = slots.find((s) => s.available)?.startsAt;
    if (!upcoming) throw new Error(`Store ${store.name} has no upcoming slot`);
  }
  const body = placeOrderRequestSchema.parse({
    cart: { id: view.id, revision: view.revision },
    contact: buyer.contact,
    shipment: {
      method: window ? 'courier' : 'pickup',
      ...(window && point
        ? {
            address: planAddress(random),
            latitude: point.latitude,
            longitude: point.longitude,
            slotStart: upcoming!.toISOString(),
          }
        : {}),
      recipient: buyer.recipient,
      cardMessage: buyer.cardMessage,
      isAnonymous: buyer.isAnonymous,
    },
    locale: buyer.locale,
    paymentMethod,
  });
  const shipment =
    body.shipment.method === 'courier'
      ? {
          ...body.shipment,
          slotStart: body.shipment.slotStart
            ? new Date(body.shipment.slotStart)
            : undefined,
        }
      : body.shipment;

  const markPlace = uuidv7();
  const placed = await services.orders.placeFromCart(
    { owner, seen: body.cart },
    body.contact,
    shipment,
    body.paymentMethod,
    body.locale,
    buyer.customerId,
  );
  const order = placed.view.order;
  const key = window ? slotKey(store.id, window.startsAt) : null;
  if (key) online.slotBooked.set(key, (online.slotBooked.get(key) ?? 0) + 1);

  let payAt: Date | null = null;
  const markPay = uuidv7();
  if (paymentMethod === 'online' && outcome !== 'abandoned') {
    let payment = await services.payments.start(placed.token, {
      locale: buyer.locale,
    });
    if (payment.state === 'pending') {
      // A redirect provider (LiqPay): the webhook's path, without the network.
      payment = await services.payments.settle(payment.id, {
        status: 'completed',
        providerRef: payment.providerRef ?? `seed-${payment.id}`,
      });
    }
    if (payment.state !== 'completed') {
      throw new Error(`Seed payment of ${order.number} is ${payment.state}`);
    }
    payAt = new Date(
      at.getTime() +
        random.int(PAY_DELAY_SECONDS.min, PAY_DELAY_SECONDS.max) * SECOND_MS,
    );
  }
  // Place and pay ran back to back (the deadline is checked on the real
  // clock); the place mark also covers the pay rows, the pay mark fixes them.
  await backdateOrderStep(db, order.id, markPlace, at, 'place', {
    slot: window
      ? { startsAt: window.startsAt, endsAt: window.endsAt }
      : undefined,
  });
  if (payAt) await backdateOrderStep(db, order.id, markPay, payAt, 'pay');
  ctx.documents++;

  const cancel = async (event: OrderEvent, when: Date, byStaff: boolean) => {
    await step(
      ctx,
      order.id,
      when,
      'release',
      byStaff
        ? () => services.orders.transition(master.admin, order.number, event)
        : () =>
            db.transaction((tx) =>
              services.orderTransitions.changeState(tx, order.id, event, null),
            ),
    );
    if (key) online.slotBooked.set(key, (online.slotBooked.get(key) ?? 1) - 1);
  };
  if (outcome === 'abandoned') {
    await cancel('cancel', new Date(at.getTime() + ABANDON_AFTER_MS), false);
    return;
  }
  if (outcome === 'staff_cancel') {
    const when = localTime(
      ctx.timeZone,
      day.date,
      STAFF_CANCEL_AT.hour,
      STAFF_CANCEL_AT.minute,
    );
    await cancel('cancel', new Date(when.getTime() + n * SECOND_MS), true);
    return;
  }
  const list = online.active.get(store.id) ?? [];
  list.push({
    orderId: order.id,
    number: order.number,
    storeId: store.id,
    method: window ? 'courier' : 'pickup',
    paymentMethod,
    total: order.total,
    flow: planFlow(
      {
        method: window ? 'courier' : 'pickup',
        paymentMethod,
        slot: window,
        localAt: (hour, minute) =>
          localTime(ctx.timeZone, day.date, hour, minute),
        // Its own fork: a new stream of decisions shifts no other data.
        deliveryFails:
          Boolean(window) &&
          random.fork(`failed-delivery:${n}`).chance(DELIVERY_FAIL_SHARE),
      },
      random,
    ),
  });
  online.active.set(store.id, list);
}

/**
 * Preparation (15:05-15:26), after the day's assemblies: a florist starts the
 * assembly of every confirmed order and marks a pickup ready (the hold of the
 * store sets its deadline); then the pickups whose hold has ended expire, as
 * `PickupExpiry` does (the system actor, reservations released). No stock
 * movement happens here.
 */
export async function runOnlinePreparation(
  ctx: SimContext,
  day: DayInfo,
): Promise<void> {
  const { master, services, online, db } = ctx;
  for (const store of master.stores) {
    const orders = online.active.get(store.id) ?? [];
    for (const [k, order] of orders.entries()) {
      const florist = store.florists[(day.index + k) % store.florists.length];
      const { flow } = order;
      await step(ctx, order.orderId, flow.startAssemblyAt, 'transition', () =>
        services.orders.transition(florist, order.number, 'start_assembly'),
      );
      if (order.method !== 'pickup' || !flow.readyAt) continue;
      const hours = await holdHoursOf(ctx, store.id);
      await step(
        ctx,
        order.orderId,
        flow.readyAt,
        'mark_ready',
        () => services.orders.transition(florist, order.number, 'mark_ready'),
        { pickupHoldHours: hours },
      );
      if (!flow.handoverAt) {
        online.uncollected.push({
          orderId: order.orderId,
          deadline: new Date(flow.readyAt.getTime() + hours * 3_600_000),
        });
      }
    }
  }
  const expiryStart = localTime(
    ctx.timeZone,
    day.date,
    EXPIRY_AT.hour,
    EXPIRY_AT.minute,
  );
  const due = online.uncollected.filter((o) => o.deadline <= expiryStart);
  online.uncollected = online.uncollected.filter(
    (o) => o.deadline > expiryStart,
  );
  for (const [i, order] of due.entries()) {
    await step(
      ctx,
      order.orderId,
      new Date(expiryStart.getTime() + i * SECOND_MS),
      'release',
      () =>
        db.transaction((tx) =>
          services.orderTransitions.changeState(
            tx,
            order.orderId,
            'expire_pickup',
            null,
          ),
        ),
    );
  }
}

/**
 * The online events inside a store's sales window (`runSales` executes them
 * with the counter sales in time order; `cashRoundingStep` is the store's
 * open shift's): the pickup handover by a florist
 * (an `in_store` order pays the whole amount at the counter, in cash or by
 * card, inside the open shift), the courier dispatch 20 minutes before the
 * slot (the goods leave: stock is sold) and the delivery inside the slot.
 * Courier staff have no order permission, so a florist moves the order.
 */
export function onlineTimeline(
  ctx: SimContext,
  day: DayInfo,
  store: SeedStore,
  cashRoundingStep: number | null,
): TimelineEvent[] {
  const { services } = ctx;
  const events: TimelineEvent[] = [];
  const orders = ctx.online.active.get(store.id) ?? [];
  for (const [k, order] of orders.entries()) {
    const florist = store.florists[(day.index + k) % store.florists.length];
    const { flow } = order;
    if (order.method === 'pickup') {
      if (!flow.handoverAt) continue;
      // A cash amount that rounds to 0 is paid by card instead (POS-07).
      const cash =
        flow.counterMethod === 'pos_cash' &&
        roundCash(order.total, cashRoundingStep) > 0n;
      const body = posHandoverRequestSchema.parse(
        order.paymentMethod === 'in_store'
          ? {
              payment: {
                method: cash ? 'pos_cash' : 'pos_card',
                amount: order.total.toString(),
                ...(cash
                  ? {
                      cashDue: roundCash(
                        order.total,
                        cashRoundingStep,
                      ).toString(),
                    }
                  : {}),
              },
            }
          : {},
      );
      events.push({
        at: flow.handoverAt,
        run: () =>
          step(ctx, order.orderId, flow.handoverAt!, 'handover', () =>
            services.posHandovers.handOver(florist, order.number, body),
          ),
      });
      continue;
    }
    events.push({
      at: flow.dispatchAt!,
      run: () =>
        step(ctx, order.orderId, flow.dispatchAt!, 'consume', () =>
          services.orders.transition(florist, order.number, 'dispatch'),
        ),
    });
    events.push({
      at: flow.completeAt!,
      run: () =>
        flow.deliveryFails
          ? failDelivery(ctx, florist, order, flow.completeAt!)
          : step(ctx, order.orderId, flow.completeAt!, 'transition', () =>
              services.orders.transition(florist, order.number, 'complete'),
            ),
    });
  }
  return events;
}
