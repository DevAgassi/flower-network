import { randomUUID } from 'node:crypto';
import { roundCash } from '@flower/i18n';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { prices } from '../../catalog/catalog.schema.js';
import type { Database } from '../../database/database.module.js';
import {
  posQuoteRequestSchema,
  type posSaleRequestSchema,
} from '../../pos/pos.contract.js';
import { backdateSale } from '../backdate.js';
import type { StockGroup } from '../network-data.js';
import type { SeedStore } from '../seed-types.js';
import type { Random } from '../random.js';
import type { SeedServices } from '../services.js';
import { localTime, spread } from './clock.js';
import type { DayInfo, SimContext } from './context.js';
import { runCounterRefunds } from './refunds.js';
import { closeStoreShift, openStoreShift, type StoreShift } from './shifts.js';
import { readLocationAvailable } from './state.js';

const MINUTE_MS = 60_000;
export const MAX_LINES = 3;
export const KIT_CHANCE_PER_LINE = 0.15;
const CASH_SHARE = 0.6;
/**
 * Sales run after the day's assemblies (15:00 plus a few seconds) and before
 * the 20:00 write-offs, so each stock key keeps its ledger in time order.
 * The window lies inside the store's opening hours (08:00-21:00, Sunday
 * 09:00-20:00).
 */
const SALES_FROM = { hour: 15, minute: 30 };
const SALES_WINDOW_MS = 4 * 60 * MINUTE_MS;

/** Quantity table: [pieces, weight] pairs. */
type QuantityTable = readonly (readonly [number, number])[];

const UNIFORM_1_2: QuantityTable = [
  [1, 1],
  [2, 1],
];

/**
 * Pieces per sale line by group: flowers go by the stem in bunches (small
 * bunches are the most common), greenery 1-3, packaging, gifts and plants
 * 1-2, a stocked kit (bouquet) 1 with 80 % and 2 with 20 %.
 */
export const QUANTITY_TABLES: Readonly<
  Record<StockGroup | 'kit', QuantityTable>
> = {
  flowers: [
    [1, 30],
    [3, 20],
    [5, 20],
    [7, 12],
    [9, 8],
    [11, 6],
    [15, 4],
  ],
  greenery: [
    [1, 1],
    [2, 1],
    [3, 1],
  ],
  packaging: UNIFORM_1_2,
  gifts: UNIFORM_1_2,
  plants: UNIFORM_1_2,
  kit: [
    [1, 80],
    [2, 20],
  ],
};

/** Expected pieces per line for a group, from `QUANTITY_TABLES`. */
export function meanQuantity(group: StockGroup | 'kit'): number {
  const table = QUANTITY_TABLES[group];
  const total = table.reduce((sum, [, w]) => sum + w, 0);
  return table.reduce((sum, [qty, w]) => sum + qty * w, 0) / total;
}

/**
 * Expected pieces per line when the shelf holds at most `cap`: E[min(Q, cap)]
 * over the group table.
 */
export function meanQuantityCapped(
  group: StockGroup | 'kit',
  cap: number,
): number {
  const table = QUANTITY_TABLES[group];
  const total = table.reduce((sum, [, w]) => sum + w, 0);
  return (
    table.reduce((sum, [qty, w]) => sum + Math.min(qty, cap) * w, 0) / total
  );
}

/** Draws the pieces of one line for a group, capped by what the shelf holds. */
export function drawQuantity(
  group: StockGroup | 'kit',
  onShelf: number,
  random: Random,
): number {
  const drawn = random.weighted(QUANTITY_TABLES[group], ([, w]) => w)[0];
  return Math.min(drawn, onShelf);
}

/** What the counter may sell: storefront-visible variants with a price. */
export interface Sellable {
  /** Variant id -> selling price, minor units. */
  prices: ReadonlyMap<string, bigint>;
  /** Stocked kit variants among them (bouquets assembled on the shelf). */
  kitIds: ReadonlySet<string>;
}

/**
 * Reads once per run which of the stockable variants and stocked kits the
 * counter sells (the storefront's rule plus a price): the same refusal the
 * sale service would give, found before a sale is planned.
 */
export async function readSellable(
  services: SeedServices,
  db: Database,
  variantIds: readonly string[],
  kitIds: readonly string[],
): Promise<Sellable> {
  const ids = [...new Set([...variantIds, ...kitIds])];
  const visible = await services.catalog.storefrontVisible(ids);
  const priced = new Map<string, bigint>();
  const CHUNK = 1000;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await db
      .select({ variantId: prices.variantId, amount: prices.amount })
      .from(prices)
      .where(inArray(prices.variantId, ids.slice(i, i + CHUNK)));
    for (const row of rows) {
      if (visible.has(row.variantId)) priced.set(row.variantId, row.amount);
    }
  }
  return {
    prices: priced,
    kitIds: new Set(kitIds.filter((id) => priced.has(id))),
  };
}

/** A custom bouquet of a planned sale (POS-04). */
export interface PlannedBouquet {
  name: string;
  qty: number;
  components: { variantId: string; qty: number }[];
}

export interface PlannedSale {
  lines: { variantId: string; qty: number }[];
  bouquets: PlannedBouquet[];
}

/** About 1 sale in 8 carries one custom bouquet (POS-04). */
export const BOUQUET_CHANCE = 1 / 8;
export const BOUQUET_FLOWERS = { min: 1, max: 3 };
export const BOUQUET_STEMS = { min: 3, max: 11 };
const BOUQUET_NAMES = [
  'Авторський букет',
  'Букет на замовлення',
  'Букет з сезонних квітів',
  'Букет-комплімент',
];

/**
 * A custom bouquet from what is on the shelf: 1-3 flower variants of 3-11
 * stems each and, when one is in stock, one packaging item. The stock map is
 * lowered by the components. `null` when no flower variant has 3 stems left.
 */
function planBouquet(
  stock: Map<string, number>,
  plain: string[],
  groupOf: (variantId: string) => StockGroup,
  popularityOf: (variantId: string) => number,
  random: Random,
): PlannedBouquet | null {
  const flowers = plain.filter(
    (id) =>
      groupOf(id) === 'flowers' && (stock.get(id) ?? 0) >= BOUQUET_STEMS.min,
  );
  if (!flowers.length) return null;
  const components: PlannedBouquet['components'] = [];
  const wanted = random.int(BOUQUET_FLOWERS.min, BOUQUET_FLOWERS.max);
  while (components.length < wanted && flowers.length) {
    const variantId = random.weighted(flowers, popularityOf);
    flowers.splice(flowers.indexOf(variantId), 1);
    const qty = Math.min(
      random.int(BOUQUET_STEMS.min, BOUQUET_STEMS.max),
      stock.get(variantId) ?? 0,
    );
    components.push({ variantId, qty });
  }
  const packaging = plain.filter(
    (id) => groupOf(id) === 'packaging' && (stock.get(id) ?? 0) >= 1,
  );
  if (packaging.length) {
    components.push({ variantId: random.pick(packaging), qty: 1 });
  }
  for (const c of components) {
    stock.set(c.variantId, (stock.get(c.variantId) ?? 0) - c.qty);
  }
  return { name: random.pick(BOUQUET_NAMES), qty: 1, components };
}

/**
 * One ticket: 1-3 distinct variants from the shelf, mostly plain variants
 * (weighted by popularity), now and then a stocked kit; quantity by group
 * (`QUANTITY_TABLES`) within what the stock holds. About 1 ticket in 8 also
 * gets a custom bouquet (`planBouquet`). The stock map is lowered
 * by the planned lines and bouquet, so several tickets of one day never plan more than
 * the shelf holds. `null`
 * when nothing sellable is on the shelf.
 */
export function planSale(
  stock: Map<string, number>,
  sellable: Pick<Sellable, 'kitIds'> & { prices: ReadonlyMap<string, unknown> },
  popularityOf: (variantId: string) => number,
  groupOf: (variantId: string) => StockGroup,
  random: Random,
): PlannedSale | null {
  const onShelf = [...stock]
    .filter(([id, qty]) => qty > 0 && sellable.prices.has(id))
    .map(([id]) => id)
    .sort();
  const plain = onShelf.filter((id) => !sellable.kitIds.has(id));
  const kits = onShelf.filter((id) => sellable.kitIds.has(id));
  const lines: PlannedSale['lines'] = [];
  const wanted = random.int(1, MAX_LINES);
  while (lines.length < wanted && (plain.length || kits.length)) {
    const useKit =
      kits.length > 0 && (!plain.length || random.chance(KIT_CHANCE_PER_LINE));
    const pool = useKit ? kits : plain;
    const variantId = useKit
      ? random.pick(pool)
      : random.weighted(pool, popularityOf);
    pool.splice(pool.indexOf(variantId), 1);
    const qty = drawQuantity(
      useKit ? 'kit' : groupOf(variantId),
      stock.get(variantId) ?? 0,
      random,
    );
    stock.set(variantId, (stock.get(variantId) ?? 0) - qty);
    lines.push({ variantId, qty });
  }
  const bouquets: PlannedBouquet[] = [];
  if (random.chance(BOUQUET_CHANCE)) {
    const bouquet = planBouquet(
      stock,
      // Components are plain variants, never kits; lines took theirs already.
      [...stock.keys()]
        .filter((id) => sellable.prices.has(id) && !sellable.kitIds.has(id))
        .sort(),
      groupOf,
      popularityOf,
      random,
    );
    if (bouquet) bouquets.push(bouquet);
  }
  return lines.length || bouquets.length ? { lines, bouquets } : null;
}

/** What the cashier changes in the price of a planned sale (POS-06). */
export type PriceChange = Pick<
  z.input<typeof posSaleRequestSchema>,
  'lines' | 'bouquets' | 'discount' | 'couponCode'
>;

/** Every so many sales the counter changes a price; the four kinds take turns. */
export const PRICE_CHANGE_EVERY = 6;
/** A florist fee per custom bouquet, minor units, in whole hundreds. */
export const FLORIST_FEE = { min: 50, max: 200 };

/**
 * The ticket of a planned sale with the prices the counter gives (POS-06):
 * most custom bouquets carry a florist fee, and every sixth sale (`turn`)
 * has a regular customer's 5 %, a wilted line at half price, the code
 * `SPRING10` or 20 % off with a note. The second and the last may need a
 * manager.
 */
export function planPriceChange(
  sale: PlannedSale,
  turn: number,
  random: Random,
): PriceChange {
  const ticket: PriceChange = {
    lines: sale.lines.map((l) => ({ ...l })),
    bouquets: sale.bouquets.map((b) => ({
      ...b,
      ...(random.chance(0.8) && {
        fee: String(random.int(FLORIST_FEE.min, FLORIST_FEE.max) * 100),
      }),
    })),
  };
  if (turn % PRICE_CHANGE_EVERY !== 0) return ticket;
  switch ((turn / PRICE_CHANGE_EVERY) % 4) {
    case 0: {
      const wilted = ticket.lines?.[0] ?? ticket.bouquets![0]!;
      wilted.discount = { percent: 50, reason: 'quality' };
      break;
    }
    case 1:
      ticket.discount = { percent: 5, reason: 'regular_customer' };
      break;
    case 2:
      ticket.couponCode = 'SPRING10';
      break;
    default:
      ticket.discount = {
        percent: 20,
        reason: 'other',
        note: 'Довго чекали на букет',
      };
  }
  return ticket;
}

/** One thing that happens at a store inside the sales window, at its business time. */
export interface TimelineEvent {
  at: Date;
  run: () => Promise<void>;
}

/**
 * Events other than counter sales that fall into a store's sales window
 * (pickup handovers, courier dispatches and deliveries of online orders,
 * `online-orders.ts`). Called after the store's shift is open.
 */
export type ExtraEvents = (
  store: SeedStore,
  shift: StoreShift,
) => TimelineEvent[];

/**
 * Counter sales (POS-01): each store makes `profile.salesPerStoreDay` sales
 * between 15:30 and 19:30 network time, planned from the available stock
 * (`physical - reserved`, because online orders reserve stock from 11:00) in
 * the database, inside the store's cash shift (opened 08:30, closed 20:00,
 * see `shifts.ts`). Every sale goes through `PosSales.sell` as a florist of
 * the store (the same code as the HTTP route, one transaction: order, counter
 * payment, `sell`), paid in cash or by card about 60/40, then backdated to
 * its sale time with `backdateSale`.
 *
 * A store's window is one timeline: the sales and the `extra` events are
 * executed in the order of their business time, because the ledger of a stock
 * key must stay in time order (a dispatch consumes stock like a sale does).
 */
export async function runSales(
  ctx: SimContext,
  day: DayInfo,
  sellable: Sellable,
  extra: ExtraEvents = () => [],
): Promise<void> {
  const random = ctx.random.fork(`day${day.index}:sales`);
  const { db, master, services, profile } = ctx;
  // Which sales get a price change moves on from day to day.
  let turn = day.index * 7;
  const start = localTime(
    ctx.timeZone,
    day.date,
    SALES_FROM.hour,
    SALES_FROM.minute,
  );
  for (const [storeIndex, store] of master.stores.entries()) {
    // Every sale needs the store's open shift (POS-02): open at 08:30.
    const shift = await openStoreShift(ctx, day, store);
    const stock = await readLocationAvailable(db, store.id);
    const count = random.int(
      profile.salesPerStoreDay.min,
      profile.salesPerStoreDay.max,
    );
    // Times first (spread over the window, with a random minute so ticks do
    // not align), the plan of a sale when its turn comes.
    const times = Array.from(
      { length: count },
      (_, n) =>
        new Date(
          spread(start, SALES_WINDOW_MS, n, count).getTime() +
            random.int(0, 4) * MINUTE_MS +
            n * 1000,
        ),
    );
    let shelfEmpty = false;
    const sales: TimelineEvent[] = times.map((at, n) => ({
      at,
      run: async () => {
        if (shelfEmpty) return;
        const sale = planSale(
          stock,
          sellable,
          (id) => ctx.variantById.get(id)?.popularity ?? 1,
          (id) => ctx.variantById.get(id)?.group ?? 'flowers',
          random,
        );
        if (!sale) {
          // A sale that ends early (the shelf is empty) is not made.
          shelfEmpty = true;
          return;
        }
        const cashier = store.florists[(day.index + n) % store.florists.length];
        const ticket = posQuoteRequestSchema.parse({
          locationId: store.id,
          // A fork of its own: the plans of the other sales do not move.
          ...planPriceChange(
            sale,
            turn++,
            random.fork(`price${storeIndex}:${n}`),
          ),
        });
        const quote = await services.posSales.quote(cashier, ticket);
        const total = quote.ticket.quote.total;
        const approval = quote.approvalRequired
          ? await services.discountApprovals.grant(
              cashier.id,
              ctx.master.admin.id,
              {
                locationId: store.id,
                percent: quote.ticket.discountPercent,
              },
            )
          : null;
        // The draw is always made (the other data stays the same); a cash
        // total that rounds to 0 is paid by card instead (POS-07).
        const wantsCash = random.chance(CASH_SHARE);
        const cash = wantsCash && roundCash(total, shift.cashRoundingStep) > 0n;
        const { view } = await services.posSales.sell(cashier, randomUUID(), {
          ...ticket,
          paymentMethod: cash ? 'pos_cash' : 'pos_card',
          expectedTotal: total,
          ...(cash && {
            expectedCashDue: roundCash(total, shift.cashRoundingStep),
          }),
          ...(approval && { approvalId: approval.id }),
        });
        await backdateSale(db, view.order.id, at);
        ctx.documents++;
      },
    }));
    // Array.prototype.sort is stable: events at the same instant keep their order.
    const timeline = [...sales, ...extra(store, shift)].sort(
      (a, b) => a.at.getTime() - b.at.getTime(),
    );
    for (const event of timeline) await event.run();
    await runCounterRefunds(
      ctx,
      day,
      store.id,
      ctx.random.fork(`day${day.index}:counter-refunds:${storeIndex}`),
    );
    await closeStoreShift(
      ctx,
      day,
      shift,
      ctx.random.fork(`day${day.index}:shifts:${storeIndex}`),
    );
  }
}
