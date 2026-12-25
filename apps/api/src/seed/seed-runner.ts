import { exactLocale } from '@flower/i18n';
import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.module.js';
import { customers } from '../customers/customers.schema.js';
import { generatePassword } from '../identity/password.js';
import { settings } from '../settings/settings.schema.js';
import { createAccountCarts } from './account-carts.js';
import { backdateMasterData, backdateStockRows } from './backdate.js';
import { createAddressBooks } from './master-address-books.js';
import { createMasterData } from './master-data.js';
import { PROFILES, type ProfileName } from './profiles.js';
import { Random } from './random.js';
import { SEED_STAFF_DOMAIN } from './reset.js';
import { resolveServices } from './services.js';
import { addDays, localTime, utcDay } from './simulation/clock.js';
import { simulateHistory } from './simulation/run.js';

const logger = new Logger('Seed');

/** Language of the base names and texts of the demo data. */
const SEED_LANGUAGE = 'uk';

/** Demo data of the simulated network: Ukraine, hryvnia, Kyiv time. */
const SEED_SETTINGS = {
  currency: 'UAH',
  country: 'UA',
  timeZone: 'Europe/Kyiv',
  /** Cash is rounded to 50 kopecks (NBU resolution 115, POS-07). */
  cashRoundingStep: 50,
} as const;

/**
 * Writes the network settings of the simulated network into the one settings
 * row (the migration inserted it; reset keeps it) and returns its time zone.
 * The default language is the one the base content is written in, because the
 * storefront takes untranslated content for content in the default language.
 */
async function applySeedSettings(
  db: Database,
  locales: readonly string[],
): Promise<string> {
  const [row] = await db
    .update(settings)
    .set({
      ...SEED_SETTINGS,
      defaultLocale: exactLocale(SEED_LANGUAGE, locales) ?? null,
      configuredAt: new Date(),
      updatedAt: new Date(),
    })
    .returning({ timeZone: settings.timeZone });
  return row.timeZone;
}

export interface SeedOptions {
  profile: ProfileName;
  seed: number;
  /** Overrides the profile's days of history. */
  days?: number;
  /** The day the history ends before; defaults to now. */
  today?: Date;
}

/** What the database holds after a run, counted from the database. */
export interface SeedSummary {
  locations: { warehouses: number; stores: number };
  staff: number;
  customers: number;
  suppliers: number;
  products: number;
  variants: number;
  kits: { stocked: number; madeToOrder: number };
  receipts: Record<string, number>;
  transfers: Record<string, number>;
  writeOffs: Record<string, number>;
  assemblies: Record<string, number>;
  counts: Record<string, number>;
  /** Orders by state (counter sales and online orders). */
  orders: Record<string, number>;
  /** Online orders by state. */
  onlineOrders: Record<string, number>;
  /** Transfers that arrived short (`loss_cost > 0`). */
  transfersWithLoss: number;
  /** Write-off lines for wilted flowers pinned to a batch. */
  wiltedWithBatch: number;
  movements: Record<string, number>;
  batches: number;
  elapsedMs: number;
}

/** The run's summary and the one password of all seeded staff (shown once). */
export interface SeedResult {
  summary: SeedSummary;
  staffPassword: string;
}

/**
 * Generates a whole network into the database behind `app`: master data,
 * then the history, with all timestamps moved to the simulated business time.
 * The database must be empty and the environment not production: callers
 * must call `assertCanSeed` (guards.ts) first, `runSeed` has no guard of its own.
 */
export async function runSeed(
  app: INestApplicationContext,
  db: Database,
  options: SeedOptions,
): Promise<SeedResult> {
  const started = Date.now();
  const profile = PROFILES[options.profile];
  const days = options.days ?? profile.days;
  const today = utcDay(options.today ?? new Date());
  const random = new Random(options.seed);
  const services = resolveServices(app);

  logger.log(
    `Profile ${profile.name}, seed ${options.seed}, ${days} days of history`,
  );
  const timeZone = await applySeedSettings(db, services.contentLocales.locales);
  const staffPassword = generatePassword();
  const master = await createMasterData(
    services,
    profile,
    random,
    staffPassword,
  );
  logger.log(
    `Master data: ${master.warehouses.length + master.stores.length} locations, ${master.variants.length} stockable variants, ${master.kits} kits`,
  );
  await createCustomers(db, profile.customers, today);
  const saved = await createAddressBooks(
    services,
    db,
    random.fork('address-books'),
  );
  logger.log(`${saved} saved addresses and recipients`);
  await backdateMasterData(
    db,
    localTime(timeZone, addDays(today, -days - 1), 10),
    SEED_STAFF_DOMAIN,
  );
  const documents = await simulateHistory(
    services,
    db,
    master,
    profile,
    random.fork('history'),
    { days, today, timeZone },
  );
  await backdateStockRows(db);
  logger.log(`History done: ${documents} documents`);
  const openCarts = await createAccountCarts(
    services,
    db,
    master,
    random.fork('account-carts'),
  );
  logger.log(`${openCarts} open carts of customers`);
  // The rollup is rebuilt from the documents: the seed has no outbox.
  const rollupRows = await db.transaction((tx) =>
    services.realtimeSales.rebuildFromDocuments(tx),
  );
  logger.log(`Realtime sales rollup: ${rollupRows} rows`);
  // Last: the views read the finished, backdated history and the settings.
  const refresh = await services.analytics.refresh({ wait: true });
  if (refresh.status !== 'refreshed') {
    throw new Error(
      `The analytics views were not refreshed: ${refresh.status === 'failed' ? refresh.error : refresh.status}`,
    );
  }
  return { summary: await summarize(db, Date.now() - started), staffPassword };
}

/**
 * Customer accounts that can sign in with a link sent to
 * `customer.<n>@seed.flower.test` (the address is the seed's own; read the
 * link from the mail catcher). Some have a profile, some only an email. The
 * second of every three has no email and signs in by phone (IAM-05); every
 * sixth, starting with the first, signs in by either (IAM-09).
 */
async function createCustomers(
  db: Database,
  count: number,
  today: Date,
): Promise<void> {
  if (count === 0) return;
  const names = ['Olena', 'Andrii', 'Maryna', 'Taras', 'Iryna'];
  await db.insert(customers).values(
    Array.from({ length: count }, (_, i) => {
      const phone = `+380 50 000 ${String(i).padStart(2, '0')} 00`;
      const byPhone = i % 3 === 1;
      return {
        email: byPhone ? null : `customer.${i + 1}@${SEED_STAFF_DOMAIN}`,
        verifiedPhone:
          byPhone || i % 6 === 0 ? phone.replaceAll(' ', '') : null,
        name: i % 3 === 2 ? null : `${names[i % names.length]} Seed`,
        phone: i % 3 === 2 ? null : phone,
        createdAt: today,
      };
    }),
  );
  logger.log(`${count} customers`);
}

type Counted = Record<string, number>;

async function countBy(
  db: Database,
  table: string,
  column: string,
): Promise<Counted> {
  const result = await db.execute<{ key: string; n: string }>(
    sql`select ${sql.identifier(column)}::text as key, count(*) as n
        from ${sql.identifier(table)} group by 1 order by 1`,
  );
  return Object.fromEntries(result.rows.map((r) => [r.key, Number(r.n)]));
}

async function countOne(db: Database, query: ReturnType<typeof sql>) {
  const result = await db.execute<{ n: string }>(query);
  return Number(result.rows[0].n);
}

export async function summarize(
  db: Database,
  elapsedMs: number,
): Promise<SeedSummary> {
  const kinds = await countBy(db, 'locations', 'kind');
  const kits = await countBy(db, 'product_variants', 'kit_type');
  return {
    locations: { warehouses: kinds.warehouse ?? 0, stores: kinds.store ?? 0 },
    staff: await countOne(
      db,
      sql`select count(*) as n from users where email like ${`%@${SEED_STAFF_DOMAIN}`}`,
    ),
    customers: await countOne(db, sql`select count(*) as n from customers`),
    suppliers: await countOne(db, sql`select count(*) as n from suppliers`),
    products: await countOne(db, sql`select count(*) as n from products`),
    variants: await countOne(
      db,
      sql`select count(*) as n from product_variants`,
    ),
    kits: { stocked: kits.stocked ?? 0, madeToOrder: kits.made_to_order ?? 0 },
    receipts: await countBy(db, 'goods_receipts', 'status'),
    transfers: await countBy(db, 'stock_transfers', 'status'),
    writeOffs: await countBy(db, 'write_offs', 'status'),
    assemblies: await countBy(db, 'assemblies', 'status'),
    counts: await countBy(db, 'stock_counts', 'status'),
    orders: await countBy(db, 'orders', 'state'),
    onlineOrders: Object.fromEntries(
      (
        await db.execute<{ key: string; n: string }>(
          sql`select state::text as key, count(*) as n from orders
              where channel = 'online' group by 1 order by 1`,
        )
      ).rows.map((r) => [r.key, Number(r.n)]),
    ),
    transfersWithLoss: await countOne(
      db,
      sql`select count(*) as n from stock_transfers where loss_cost > 0`,
    ),
    wiltedWithBatch: await countOne(
      db,
      sql`select count(*) as n from write_off_items
          where reason = 'wilted' and batch_id is not null`,
    ),
    movements: await countBy(db, 'stock_movements', 'type'),
    batches: await countOne(db, sql`select count(*) as n from stock_batches`),
    elapsedMs,
  };
}
