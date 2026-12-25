// Uses the real PostgreSQL and Redis: run `pnpm infra:up`. The seed runs into
// its own database, created here and dropped afterwards.
import { randomUUID } from 'node:crypto';
import { exactLocale } from '@flower/i18n';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql, type SQL } from 'drizzle-orm';
import { ANALYTICS_CHECKS } from '../src/analytics/analytics-checks.js';
import { loadEnv } from '../src/config/env-files.js';
import { runDataChecks } from '../src/database/data-checks.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { ContentLocales } from '../src/i18n/content-locales.js';
import { addDemoContent } from '../src/seed/demo-content.js';
import { checkInvariants } from '../src/seed/invariants.js';
import {
  mediaStorageKeys,
  nonEmptyTables,
  resetBusinessData,
} from '../src/seed/reset.js';
import { runSeed, type SeedSummary } from '../src/seed/seed-runner.js';
import { SeedModule } from '../src/seed/seed.module.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';
import { ObjectStorage } from '../src/storage/object-storage.js';

const SEED = 7;
const OWNER_ID = randomUUID();
const DATABASE_NAME = `flower_seed_e2e_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
/** A fixed "today" keeps the run independent of the weekday; its 14 days include the 1st of June. */
const TODAY = new Date('2026-06-10T09:00:00Z');

describe('Seed generator (e2e)', () => {
  const adminUrl = loadEnv().DATABASE_URL;
  let app: INestApplicationContext;
  let db: Database;
  let first: SeedSummary;

  const withoutTime = ({ elapsedMs: _elapsed, ...rest }: SeedSummary) => rest;

  beforeAll(async () => {
    const url = await prepareDatabase(adminUrl, DATABASE_NAME);
    app = await NestFactory.createApplicationContext(
      SeedModule.forDatabase(url),
      { logger: ['warn', 'fatal'] },
    );
    db = app.get<Database>(DATABASE, { strict: false });
    first = (
      await runSeed(app, db, { profile: 'tiny', seed: SEED, today: TODAY })
    ).summary;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await dropDatabase(adminUrl, DATABASE_NAME);
  }, 60_000);

  it('passes every invariant', async () => {
    const results = await checkInvariants(db);
    expect(results.length).toBeGreaterThan(10);
    const failed = results.filter((r) => r.violations > 0);
    expect(
      failed,
      failed.map((r) => `${r.name}: ${JSON.stringify(r.samples)}`).join('\n'),
    ).toEqual([]);
  });

  it('creates the master data of the profile', () => {
    expect(first.locations).toEqual({ warehouses: 1, stores: 2 });
    expect(first.staff).toBe(1 + 2 + 1);
    expect(first.suppliers).toBe(3);
    expect(first.products).toBeGreaterThan(10);
    expect(first.variants).toBeGreaterThan(30);
    expect(first.kits.stocked).toBeGreaterThan(0);
    expect(first.kits.madeToOrder).toBeGreaterThan(0);
  });

  it('fills the address books of the customers with a profile (IAM-06)', async () => {
    const { rows } = await db.execute<{ name: string | null; n: string }>(sql`
      select c.name, count(a.id) as n
      from customers c left join customer_addresses a on a.customer_id = c.id
      group by c.id, c.name
    `);
    expect(rows).toHaveLength(3);
    for (const { name, n } of rows) {
      if (name === null) expect(Number(n)).toBe(0);
      else expect(Number(n)).toBeGreaterThan(0);
    }
  });

  it('creates accounts with an email, a phone and both (IAM-05, IAM-09)', async () => {
    const { rows } = await db.execute<{ email: boolean; phone: boolean }>(sql`
      select email is not null as email, verified_phone is not null as phone
      from customers order by 1, 2
    `);
    expect(rows).toEqual([
      { email: false, phone: true },
      { email: true, phone: false },
      { email: true, phone: true },
    ]);
  });

  it('simulates receipts, transfers, write-offs and counts', () => {
    expect(first.receipts.posted).toBeGreaterThan(0);
    expect(first.transfers.closed).toBeGreaterThan(0);
    // Losses, and the last week's ones still wait for review.
    expect(first.transfersWithLoss).toBeGreaterThan(0);
    expect(first.transfers.shipped).toBeGreaterThan(0);
    expect(first.wiltedWithBatch).toBeGreaterThan(0);
    expect(first.writeOffs.posted).toBeGreaterThan(0);
    expect(first.counts.posted).toBeGreaterThan(0);
    expect(first.movements.count_adjustment).toBeGreaterThan(0);
    expect(first.movements.transfer_loss).toBeGreaterThan(0);
    expect(first.batches).toBeGreaterThan(0);
  });

  it('simulates online orders through checkout (PLT-21)', async () => {
    const online = first.onlineOrders;
    expect(online.completed).toBeGreaterThan(0);
    expect(online.cancelled).toBeGreaterThan(0);
    const rows = async (query: SQL): Promise<Record<string, string>[]> =>
      (await db.execute<Record<string, string>>(query)).rows;
    const methods = await rows(sql`
      select p.method::text as key, count(*) as n from payments p
      join orders o on o.id = p.order_id where o.channel = 'online'
      group by 1
    `);
    const byMethod = Object.fromEntries(methods.map((r) => [r.key, +r.n]));
    expect(byMethod.online_card).toBeGreaterThan(0);
    expect(byMethod.pos_cash ?? 0).toBeGreaterThan(0);
    expect(byMethod.pos_card ?? 0).toBeGreaterThan(0);
    const finished = await rows(sql`
      select sh.method::text || ':' || o.state::text as key, count(*) as n
      from orders o join shipments sh on sh.order_id = o.id
      where o.channel = 'online' group by 1
    `);
    const byFinish = Object.fromEntries(finished.map((r) => [r.key, +r.n]));
    expect(byFinish['pickup:completed'] ?? 0).toBeGreaterThan(0);
    expect(byFinish['courier:completed'] ?? 0).toBeGreaterThan(0);
    // Courier orders hold slots of past days (moved from an upcoming slot).
    const [slots] = await rows(sql`
      select count(*) as n from delivery_slots
      where booked > 0 and starts_at < now()
    `);
    expect(+slots.n).toBeGreaterThan(0);
    const [upcoming] = await rows(sql`
      select count(*) as n from delivery_slots where starts_at >= now()
    `);
    expect(+upcoming.n).toBe(0);
    // The history sent its mail: no notification waits, and the seed left no outbox message.
    const notes = await rows(sql`
      select status::text as key, count(*) as n from notifications group by 1
    `);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.map((r) => r.key)).toEqual(['sent']);
    const tables = await rows(sql`
      select table_name as key from information_schema.tables
      where table_schema = 'nest_outbox' and table_type = 'BASE TABLE'
        and table_name <> 'migrations'
    `);
    expect(tables.length).toBeGreaterThan(0);
    for (const { key } of tables) {
      const [count] = await rows(
        sql`select count(*) as n from nest_outbox.${sql.identifier(key)}`,
      );
      expect(+count.n, `nest_outbox.${key}`).toBe(0);
    }
  });

  it('records an online receipt for every online payment and refund (FSC-02)', async () => {
    const rows = async (query: SQL): Promise<Record<string, string>[]> =>
      (await db.execute<Record<string, string>>(query)).rows;
    const [missing] = await rows(sql`
      select
        (select count(*) from payments p
          where p.state = 'completed' and p.provider <> 'pos'
            and not exists (select 1 from fiscal_documents d
              where d.payment_id = p.id and d.kind = 'sale' and d.register = 'online'))
        + (select count(*) from refunds r
          where r.state = 'completed' and r.provider <> 'pos'
            and not exists (select 1 from fiscal_documents d
              where d.refund_id = r.id and d.kind = 'return' and d.register = 'online'))
        as n
    `);
    expect(+missing.n).toBe(0);
    const [shifts] = await rows(
      sql`select count(*) as n from fiscal_online_shifts`,
    );
    expect(+shifts.n).toBeGreaterThan(0);
  });

  it('simulates returns of the sold orders (ORD-04)', async () => {
    const rows = async (query: SQL): Promise<Record<string, string>[]> =>
      (await db.execute<Record<string, string>>(query)).rows;
    const states = await rows(sql`
      select state::text as key, count(*) as n from return_authorizations
      group by 1
    `);
    const byState = Object.fromEntries(states.map((r) => [r.key, +r.n]));
    expect(byState.received ?? 0).toBeGreaterThan(0);
    expect(byState.authorized ?? 0).toBeGreaterThan(0);
    expect(byState.cancelled ?? 0).toBeGreaterThan(0);
    // A received return posted its movements at the order's store.
    const [moved] = await rows(sql`
      select count(*) as n from stock_movements
      where source_type = 'return' and type = 'return'
    `);
    expect(+moved.n).toBeGreaterThan(0);
  });

  it('refuses a second run without a reset (the CLI guard)', async () => {
    expect((await nonEmptyTables(db)).length).toBeGreaterThan(0);
  });

  it('gives the same counts for the same seed after a reset', async () => {
    await resetBusinessData(db);
    expect(await nonEmptyTables(db)).toEqual([]);
    const { summary: second } = await runSeed(app, db, {
      profile: 'tiny',
      seed: SEED,
      today: TODAY,
    });
    expect(withoutTime(second)).toEqual(withoutTime(first));
    const failed = (await checkInvariants(db)).filter((r) => r.violations > 0);
    expect(failed).toEqual([]);
  }, 180_000);

  it('names the language of its texts as the default one', async () => {
    const { locales } = app.get(ContentLocales, { strict: false });
    const { rows } = await db.execute<{ locale: string | null }>(
      sql`select default_locale as locale from settings`,
    );
    expect(rows).toEqual([{ locale: exactLocale('uk', locales) ?? null }]);
  });

  it('writes content pages, articles and news in every state (CNT-01, CNT-04, CNT-06)', async () => {
    const result = await db.execute<{ slug: string; state: string }>(sql`
      select p.slug, case when r.id is null then 'draft'
        when r.publish_at > now() then 'scheduled' else 'published' end as state
      from content_pages p left join content_revisions r on r.page_id = p.id
      order by p.kind, p.slug
    `);
    expect(result.rows).toEqual([
      { slug: 'contacts', state: 'published' },
      { slug: 'delivery', state: 'published' },
      { slug: 'flower-guide', state: 'published' },
      { slug: 'returns', state: 'published' },
      { slug: 'wedding-flowers', state: 'draft' },
      { slug: 'winter-flowers', state: 'scheduled' },
      { slug: 'wrapping', state: 'published' },
      { slug: 'bouquet-for-a-birthday', state: 'published' },
      { slug: 'first-day-of-a-bouquet', state: 'published' },
      { slug: 'how-many-flowers', state: 'published' },
      { slug: 'how-to-keep-roses', state: 'published' },
      { slug: 'spring-bulbs', state: 'draft' },
      { slug: 'what-rose-colours-mean', state: 'published' },
      { slug: 'courier-on-sundays', state: 'published' },
      { slug: 'first-peonies', state: 'draft' },
      { slug: 'holiday-hours', state: 'published' },
    ]);
  });

  it('fills the holiday calendar: ready ones and one of the network (CNT-05)', async () => {
    const { rows } = await db.execute<Record<string, number>>(sql`
      select count(code)::int as ready,
        (count(*) - count(code))::int as own,
        (count(*) filter (where not shown))::int as hidden,
        count(taxon_id)::int as with_category,
        count(article_id)::int as with_article
      from holidays where country = 'UA'
    `);
    expect(rows).toEqual([
      { ready: 12, own: 1, hidden: 1, with_category: 4, with_article: 2 },
    ]);
  });

  it('gives every product one photo whose URL serves', async () => {
    const result = await db.execute<{ id: string; photos: string }>(sql`
      select p.id, count(m.id) as photos from products p
      left join product_media m on m.product_id = p.id
      group by p.id
    `);
    expect(result.rows.length).toBeGreaterThan(10);
    expect(result.rows.filter((r) => Number(r.photos) !== 1)).toEqual([]);

    const keys = await mediaStorageKeys(db);
    const storage = app.get(ObjectStorage, { strict: false });
    const sample = [keys[0], keys[keys.length - 1]];
    for (const key of sample) {
      const response = await fetch(storage.publicUrl(key));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
    }
  });

  it('adds demo content that is missing and leaves the rest alone (db:seed:content)', async () => {
    const pages = async () =>
      (
        await db.execute<{ slug: string; title: string; version: number }>(sql`
          select slug, draft -> 'base' ->> 'title' as title,
            draft_version as version
          from content_pages order by kind, slug
        `)
      ).rows;
    const nothing = { page: [], article: [], news: [] };
    const seeded = await pages();
    expect(await addDemoContent(app)).toEqual(nothing);
    expect(await pages()).toEqual(seeded);

    // A network of its own: English first, a real owner, a page staff changed.
    await db.execute(sql`update settings set default_locale = 'en'`);
    await db.execute(sql`
      insert into users (id, email, name, password_hash, role)
      values (${OWNER_ID}, 'owner@example.test', 'Owner', 'x', 'owner')
    `);
    await db.execute(
      sql`update content_pages
        set draft = jsonb_set(draft, '{base,title}', '"Changed"')
        where slug = 'wrapping'`,
    );
    const cover = await db.execute<{ key: string }>(sql`
      select m.storage_key as key from content_media m
      join content_pages p on p.id = m.page_id
      where p.slug = 'how-to-keep-roses'
    `);
    await app
      .get(ObjectStorage, { strict: false })
      .deleteMany(cover.rows.map(({ key }) => key));
    await db.execute(sql`
      delete from content_pages
      where slug in ('delivery', 'how-to-keep-roses', 'holiday-hours')
    `);
    expect(await addDemoContent(app)).toEqual({
      page: ['delivery'],
      article: ['how-to-keep-roses'],
      news: ['holiday-hours'],
    });
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select p.slug, p.created_by as author, r.id is not null as live,
        r.content -> 'base' ->> 'title' as base,
        r.content -> 'translations' -> 'uk' ->> 'title' as uk
      from content_pages p left join content_revisions r on r.page_id = p.id
      where p.slug in ('delivery', 'how-to-keep-roses', 'wrapping')
      order by p.slug
    `);
    expect(rows).toEqual([
      {
        slug: 'delivery',
        author: OWNER_ID,
        live: true,
        base: 'Delivery and payment',
        uk: 'Доставка та оплата',
      },
      {
        slug: 'how-to-keep-roses',
        author: OWNER_ID,
        live: true,
        base: 'How to keep roses longer',
        uk: 'Як зберегти троянди довше',
      },
      expect.objectContaining({ slug: 'wrapping', base: 'Пакування' }),
    ]);
    expect((await pages()).find(({ slug }) => slug === 'wrapping')?.title).toBe(
      'Changed',
    );
    const failed = (await checkInvariants(db)).filter((r) => r.violations > 0);
    expect(failed).toEqual([]);
    expect(await addDemoContent(app)).toEqual(nothing);
  });

  // Seeds again, which also undoes the changes of the test above.
  it('removes the objects of the old rows on a reset', async () => {
    const keys = await mediaStorageKeys(db);
    const storage = app.get(ObjectStorage, { strict: false });
    expect(keys.length).toBeGreaterThan(0);

    // The steps of `db:seed --reset`: objects first, then the rows.
    await storage.deleteMany(keys);
    await resetBusinessData(db);

    for (const key of [keys[0], keys[keys.length - 1]]) {
      expect((await fetch(storage.publicUrl(key))).status).not.toBe(200);
    }
    // Seed again so the tests below (and the cleanup) find the data.
    await runSeed(app, db, { profile: 'tiny', seed: SEED, today: TODAY });
    expect((await mediaStorageKeys(db)).length).toBeGreaterThan(0);
  }, 180_000);

  it('posts a count at a warehouse (the 1st of the month)', async () => {
    const result = await db.execute<{ n: string }>(sql`
      select count(*) as n from stock_counts c
      join locations l on l.id = c.location_id
      where c.status = 'posted' and l.kind = 'warehouse'
    `);
    expect(Number(result.rows[0].n)).toBeGreaterThan(0);
  });

  it('leaves no row stamped with the real time', async () => {
    const result = await db.execute<{ latest: Date | string }>(sql`
      select greatest(
        (select max(created_at) from stock_movements),
        (select max(created_at) from stock_batches),
        (select max(created_at) from stock_batch_consumptions),
        (select max(created_at) from goods_receipts),
        (select max(created_at) from write_offs),
        (select max(created_at) from stock_counts),
        (select max(created_at) from stock_transfers),
        (select max(updated_at) from location_stocks)
      ) as latest
    `);
    expect(new Date(result.rows[0].latest).getTime()).toBeLessThan(
      TODAY.getTime(),
    );
  });

  describe('invariants catch corruption', () => {
    class Rollback extends Error {}

    /** Corrupts the data in a transaction, checks inside it, rolls back. */
    const violatedBy = async (corrupt: SQL): Promise<string[]> => {
      let violated: string[] = [];
      await db
        .transaction(async (tx) => {
          await tx.execute(corrupt);
          violated = (await checkInvariants(tx))
            .filter((r) => r.violations > 0)
            .map((r) => r.name);
          throw new Rollback();
        })
        .catch((err: unknown) => {
          if (!(err instanceof Rollback)) throw err;
        });
      return violated;
    };

    it('stock changed without a movement', async () => {
      const violated = await violatedBy(sql`
        update location_stocks set physical_qty = physical_qty + 1
        where id = (select id from location_stocks limit 1)
      `);
      expect(violated).toContain('stock_equals_ledger');
      expect(violated).toContain('batches_equal_stock');
    });

    it('a photo left on a deleted category', async () => {
      expect(
        await violatedBy(sql`
          update taxons set deleted_at = now()
          where id = (select taxon_id from taxon_photos limit 1)
        `),
      ).toContain('taxon_photos_consistent');
    });

    it('a batch that lost pieces without a consumption', async () => {
      expect(
        await violatedBy(sql`
          update stock_batches set qty_remaining = qty_remaining - 1
          where id = (select id from stock_batches where qty_remaining > 0 limit 1)
        `),
      ).toContain('batch_remaining_equals_consumptions');
    });

    it('a removing movement not covered by consumptions', async () => {
      expect(
        await violatedBy(sql`
          delete from stock_batch_consumptions
          where ctid = (select ctid from stock_batch_consumptions limit 1)
        `),
      ).toContain('movements_match_batches');
    });

    it('a movement far from the time of its document', async () => {
      expect(
        await violatedBy(sql`
          update stock_movements set created_at = created_at - interval '2 days'
          where id = (select id from stock_movements limit 1)
        `),
      ).toContain('ledger_times_match_documents');
    });

    it('a document posted before it was created', async () => {
      expect(
        await violatedBy(sql`
          update write_offs set posted_at = created_at - interval '1 day'
          where id = (select id from write_offs where status = 'posted' limit 1)
        `),
      ).toContain('document_times_ordered');
    });

    it('a price on a master that is not sold', async () => {
      expect(
        await violatedBy(sql`
          insert into prices (id, variant_id, amount)
          select gen_random_uuid(), v.id, 1000
          from product_variants v
          where v.is_master and v.deleted_at is null
            and exists (
              select 1 from product_variants o
              where o.product_id = v.product_id and not o.is_master
                and o.deleted_at is null
            )
          limit 1
        `),
      ).toContain('prices_only_on_sellable');
    });

    it('a counter discount above the limit without an approver (POS-06)', async () => {
      const { rows } = await db.execute<Record<string, number>>(sql`
        select
          count(*) filter (where reason = 'florist_fee')::int as fees,
          count(*) filter (where limit_percent is not null)::int as discounts,
          count(approved_by)::int as approved,
          (select count(*)::int from pos_discount_approvals where order_id is not null) as approvals,
          (select count(*)::int from promotion_redemptions r
            join orders o on o.id = r.order_id where o.channel = 'pos') as codes
        from order_adjustments
      `);
      for (const [what, count] of Object.entries(rows[0]!)) {
        expect(count, what).toBeGreaterThan(0);
      }
      const violated = await violatedBy(sql`
        update order_adjustments set approved_by = null
        where order_id = (select order_id from pos_discount_approvals where order_id is not null limit 1)
      `);
      expect(violated).toContain('pos_discounts_within_limit');
      expect(violated).toContain('pos_discount_approvals_match_sale');
    });

    it('a discount approval used for a bigger discount (POS-06)', async () => {
      expect(
        await violatedBy(sql`
          update pos_discount_approvals set max_percent = 1
          where id = (select id from pos_discount_approvals where order_id is not null limit 1)
        `),
      ).toContain('pos_discount_approvals_match_sale');
    });

    it('a state change dated before the order step that preceded it', async () => {
      expect(
        await violatedBy(sql`
          update state_changes set created_at = created_at - interval '2 days'
          where id = (
            select s.id from state_changes s join orders o on o.id = s.order_id
            where o.channel = 'online' and s.event = 'mark_ready' limit 1
          )
        `),
      ).toContain('state_change_times_follow_order');
    });

    it('a pickup expired before its deadline', async () => {
      expect(
        await violatedBy(sql`
          update orders set pickup_expires_at = pickup_expires_at + interval '3 days'
          where id = (select id from orders where state = 'pickup_expired' limit 1)
        `),
      ).toContain('pickup_expired_after_deadline');
    });

    it('a courier order delivered outside its slot', async () => {
      expect(
        await violatedBy(sql`
          update state_changes set created_at = created_at + interval '1 day'
          where id = (
            select s.id from state_changes s join orders o on o.id = s.order_id
            join shipments sh on sh.order_id = o.id
            where sh.method = 'courier' and s.event = 'complete' limit 1
          )
        `),
      ).toContain('courier_slot_holds_delivery');
    });

    it('more pieces returned than the order line holds', async () => {
      expect(
        await violatedBy(sql`
          update return_items set qty = qty + 1000
          where id = (select id from return_items limit 1)
        `),
      ).toContain('return_qty_within_order_line');
    });

    it('a received return whose cost differs from its batches', async () => {
      expect(
        await violatedBy(sql`
          update return_authorizations set total_cost = total_cost + 1
          where id = (
            select id from return_authorizations
            where state = 'received' and total_cost > 0 limit 1)
        `),
      ).toContain('return_movements_only_when_received');
    });

    it('a return movement of a return that is not received', async () => {
      expect(
        await violatedBy(sql`
          update return_authorizations
          set state = 'cancelled', cancelled_at = now(), total_cost = null,
            received_at = null, received_by = null, refund_value = 0,
            refund_waived_at = null, refund_waived_by = null,
            refund_waive_note = null
          where id = (
            select source_id from stock_movements
            where source_type = 'return' limit 1)
        `),
      ).toContain('return_movements_only_when_received');
    });

    it('an order marked returned that is not fully back', async () => {
      expect(
        await violatedBy(sql`
          update orders set state = 'returned'
          where id = (select id from orders where state = 'completed' limit 1)
        `),
      ).toContain('returned_orders_fully_returned');
    });

    it('a return of an order that was never sold', async () => {
      expect(
        await violatedBy(sql`
          update orders set state = 'cancelled'
          where id = (select order_id from return_authorizations limit 1)
        `),
      ).toContain('returns_only_of_sold_orders');
    });

    it('a refund larger than its payment', async () => {
      expect(
        await violatedBy(sql`
          update refunds set amount = amount + (
            select p.amount from payments p where p.id = refunds.payment_id)
          where id = (select id from refunds where state = 'completed' limit 1)
        `),
      ).toContain('refunds_within_payment');
    });

    it('an order whose refund_total forgot a refund', async () => {
      expect(
        await violatedBy(sql`
          update orders set refund_total = 0
          where id = (select order_id from refunds where state = 'completed' limit 1)
        `),
      ).toContain('order_refund_total_matches');
    });

    it('a partly refunded order marked refunded', async () => {
      expect(
        await violatedBy(sql`
          update orders set payment_state = 'refunded'
          where id = (select id from orders
            where payment_state = 'partially_refunded' limit 1)
        `),
      ).toContain('payment_state_matches_refunds');
    });

    it('a return refund above the value of the returned goods', async () => {
      expect(
        await violatedBy(sql`
          update refunds set amount = amount * 1000
          where id = (select id from refunds where reason = 'return' limit 1)
        `),
      ).toContain('return_refunds_within_returned_value');
    });

    it('a return whose refunded sum forgot a refund', async () => {
      expect(
        await violatedBy(sql`
          update return_authorizations set refunded = refunded + 1
          where id = (select return_authorization_id from refunds
            where reason = 'return' and state <> 'failed' limit 1)
        `),
      ).toContain('return_refunds_within_returned_value');
    });

    it('an address book over its limit (IAM-06)', async () => {
      expect(
        await violatedBy(sql`
          insert into customer_recipients (id, customer_id, name, phone)
          select gen_random_uuid(), (select id from customers limit 1),
            'Recipient ' || n, '+380 50 000 00 00'
          from generate_series(1, 21) n
        `),
      ).toContain('address_book_within_limit');
    });

    it('a waiting revision that would replace a newer one (CNT-01)', async () => {
      expect(
        await violatedBy(sql`
          update content_revisions set number = 2,
            publish_at = now() - interval '1 day'
          where page_id = (select id from content_pages
            where slug = 'winter-flowers');
          insert into content_revisions
            (id, page_id, number, content, draft_version, publish_at, published_by)
          select gen_random_uuid(), page_id, 1, content, draft_version,
            now() + interval '1 day', published_by
          from content_revisions where page_id = (select id from content_pages
            where slug = 'winter-flowers')
        `),
      ).toContain('content_waiting_revision_is_last');
    });

    it('a content page that shows a photo it does not have (CNT-01)', async () => {
      expect(await violatedBy(sql`delete from content_media`)).toContain(
        'content_photos_exist',
      );
    });

    it('a cover that is gone (CNT-04)', async () => {
      expect(
        await violatedBy(sql`
          delete from content_media
          where page_id = (select id from content_pages
            where slug = 'spring-bulbs')
        `),
      ).toContain('content_photos_exist');
    });

    it('a rubric among the tags of an article (CNT-04)', async () => {
      expect(
        await violatedBy(sql`
          insert into content_page_tags (page_id, topic_id)
          select id, rubric_id from content_pages where slug = 'spring-bulbs'
        `),
      ).toContain('content_topics_match_kind');
    });

    it('live news without a summary (CNT-06)', async () => {
      expect(
        await violatedBy(sql`
          update content_revisions
          set content = content #- '{base,summary}'
          where page_id = (select id from content_pages
            where slug = 'holiday-hours')
        `),
      ).toContain('live_articles_are_complete');
    });

    it('a holiday that leads to a page (CNT-05)', async () => {
      expect(
        await violatedBy(sql`
          update holidays set article_id = (select id from content_pages
            where slug = 'delivery')
          where code = 'easter'
        `),
      ).toContain('holiday_links_are_articles');
    });

    it('a holiday translation with nothing in it (CNT-05)', async () => {
      expect(
        await violatedBy(sql`
          insert into holiday_translations (holiday_id, locale)
          select id, 'xx' from holidays limit 1
        `),
      ).toContain('translations_not_empty');
    });

    it('a live article without a summary (CNT-04)', async () => {
      expect(
        await violatedBy(sql`
          update content_revisions
          set content = content #- '{base,summary}'
          where page_id = (select id from content_pages
            where slug = 'how-many-flowers')
        `),
      ).toContain('live_articles_are_complete');
    });

    it("an order under someone else's mobile number (IAM-05)", async () => {
      expect(
        await violatedBy(sql`
          update orders set contact_mobile = '+380670000001'
          where id = (select id from orders
            where contact_mobile is not null limit 1)
        `),
      ).toContain('contact_mobile_matches_phone');
    });

    it('an ordered cart that still exists (IAM-07)', async () => {
      expect(
        await violatedBy(sql`
          insert into carts (id, token_hash, expires_at)
          select cart_id, 'seed-e2e-ordered-cart', now() + interval '1 day'
          from orders where cart_id is not null limit 1
        `),
      ).toContain('ordered_cart_is_gone');
    });

    it('a return whose refund value does not add up', async () => {
      expect(
        await violatedBy(sql`
          update return_authorizations set refund_value = refund_value + 1
          where id = (select id from return_authorizations
            where state = 'received' limit 1)
        `),
      ).toContain('return_values_add_up');
    });

    it('a counter refund without its cash operation', async () => {
      expect(
        // Its fiscal return document goes with it (foreign key).
        await violatedBy(sql`
          with op as (
            select id from cash_operations where kind::text = 'refund' limit 1
          ), gone as (
            delete from fiscal_documents
            where cash_operation_id in (select id from op)
          )
          delete from cash_operations where id in (select id from op)
        `),
      ).toContain('pos_refunds_have_cash_operation');
    });

    it('a refund operation with another amount than its refund', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set amount = amount + 1
          where id = (select id from cash_operations where kind::text = 'refund' limit 1)
        `),
      ).toContain('pos_refunds_have_cash_operation');
    });

    it('a refund operation with another method than its payment', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set method = 'card'
          where id = (
            select id from cash_operations
            where kind::text = 'refund' and method = 'cash' limit 1)
        `),
      ).toContain('pos_refunds_have_cash_operation');
    });

    it('a refund operation of an order of another store', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set order_id = (
            select o2.id from orders o2
            where o2.location_id <> (
              select o1.location_id from orders o1 where o1.id = cash_operations.order_id)
            limit 1)
          where id = (select id from cash_operations where kind::text = 'refund' limit 1)
        `),
      ).toContain('pos_refunds_have_cash_operation');
    });

    it('a refund operation in a shift of another store', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set shift_id = (
            select s2.id from cash_shifts s2
            where s2.location_id <> (
              select s1.location_id from cash_shifts s1 where s1.id = cash_operations.shift_id)
            limit 1)
          where id = (select id from cash_operations where kind::text = 'refund' limit 1)
        `),
      ).toContain('pos_refunds_have_cash_operation');
    });

    it('a cash payment whose rounding does not match the shift step', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set cash_rounding = cash_rounding + 1
          where id = (
            select c.id from cash_operations c
            join cash_shifts s on s.id = c.shift_id
            where c.kind::text = 'payment' and c.method = 'cash'
              and s.cash_rounding_step is not null limit 1)
        `),
      ).toContain('cash_rounding_matches_shift_step');
    });

    it('a cash refund that takes the expected cash of a shift below zero', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set amount = amount + 1000000000
          where id = (
            select id from cash_operations
            where kind::text = 'refund' and method = 'cash' limit 1)
        `),
      ).toContain('shift_expected_cash_never_negative');
    });

    it('a refunded cancelled order with a late payment on top is not a violation', async () => {
      const violated = await violatedBy(sql`
        update orders set state = 'cancelled', payment_total = payment_total + 500
        where id = (select id from orders where payment_state = 'refunded' limit 1)
      `);
      expect(violated).not.toContain('payment_state_matches_refunds');
    });

    it('a refunded completed order paid more than it got back', async () => {
      expect(
        await violatedBy(sql`
          update orders set state = 'completed', payment_total = payment_total + 500
          where id = (select id from orders where payment_state = 'refunded' limit 1)
        `),
      ).toContain('payment_state_matches_refunds');
    });

    it('a closed shift that ignores a cash refund', async () => {
      expect(
        await violatedBy(sql`
          update cash_operations set amount = amount + 1
          where id = (select c.id from cash_operations c
            join cash_shifts s on s.id = c.shift_id
            where c.kind::text = 'refund' and c.method = 'cash'
              and s.closed_at is not null limit 1)
        `),
      ).toContain('closed_shift_expected_cash_adds_up');
    });

    it('a sale document of the shift is missing', async () => {
      expect(
        await violatedBy(sql`
          delete from fiscal_documents
          where id = (
            select d.id from fiscal_documents d
            where d.kind = 'sale' and d.register = 'counter' and not exists (
              select 1 from fiscal_documents r where r.related_document_id = d.id)
            limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a document with another amount than its cash operation', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set amount = amount + 1
          where id = (select id from fiscal_documents where kind = 'cash_out' limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a receipt with another method than its cash operation', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents
          set method = case method when 'cash' then 'card'::fiscal_payment_method
            else 'cash'::fiscal_payment_method end
          where id = (select id from fiscal_documents
            where kind = 'sale' and register = 'counter'
              and cash_rounding = 0 limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a closed shift without its shift_close document', async () => {
      expect(
        await violatedBy(sql`
          delete from fiscal_documents
          where id = (select id from fiscal_documents
            where kind = 'shift_close' and register = 'counter' limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a shift_open that is not the first document of its shift', async () => {
      expect(
        // `seq` is GENERATED ALWAYS: allow the update inside the rollback.
        await violatedBy(sql`
          do $$ begin
            alter table fiscal_documents alter column seq set generated by default;
            update fiscal_documents set seq = (
              select max(seq) + 1000000 from fiscal_documents d2 where d2.cash_shift_id = (
                select d3.cash_shift_id from fiscal_documents d3
                where d3.kind = 'shift_close' and d3.register = 'counter' limit 1))
            where kind = 'shift_open' and cash_shift_id = (
              select d4.cash_shift_id from fiscal_documents d4
              where d4.kind = 'shift_close' and d4.register = 'counter' limit 1);
          end $$
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a fiscal document of another store than its shift', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set location_id = (
            select l.id from locations l
            where l.id <> fiscal_documents.location_id and l.kind::text = 'store'
            limit 1)
          where id = (select id from fiscal_documents
            where register = 'counter' limit 1)
        `),
      ).toContain('fiscal_documents_same_store');
    });

    it('a sale registered before its fiscal shift was opened', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents d
          set registered_at = o.registered_at - interval '1 minute'
          from fiscal_documents o
          where o.cash_shift_id = d.cash_shift_id and o.kind = 'shift_open'
            and d.id = (
              select id from fiscal_documents
              where kind = 'sale' and state = 'registered'
                and register = 'counter' limit 1)
        `),
      ).toContain('fiscal_shift_registered_in_order');
    });

    it('a receipt whose lines do not add up to its amount', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents
          set payload = jsonb_set(payload, '{lines,0,amount}', '"99999999"'::jsonb)
          where id = (select id from fiscal_documents where kind = 'sale' limit 1)
        `),
      ).toContain('fiscal_receipt_lines_add_up');
    });

    it('a return that does not point at the sale of its payment', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set related_document_id = null
          where id = (
            select id from fiscal_documents
            where kind = 'return' and related_document_id is not null limit 1)
        `),
      ).toContain('fiscal_return_related_sale');
    });

    it('an online shift without its shift_open document', async () => {
      expect(
        await violatedBy(sql`
          delete from fiscal_documents
          where id = (select id from fiscal_documents
            where register = 'online' and kind = 'shift_open' limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('a closed online shift without its shift_close document', async () => {
      expect(
        await violatedBy(sql`
          delete from fiscal_documents
          where id = (select id from fiscal_documents
            where register = 'online' and kind = 'shift_close' limit 1)
        `),
      ).toContain('fiscal_shift_documents_complete');
    });

    it('an online receipt of another store than its order', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set location_id = (
            select l.id from locations l
            where l.id <> fiscal_documents.location_id and l.kind::text = 'store'
            limit 1)
          where id = (select id from fiscal_documents
            where register = 'online' and kind = 'sale' limit 1)
        `),
      ).toContain('fiscal_documents_same_store');
    });

    it('an online sale registered before its shift was opened', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents d
          set registered_at = o.registered_at - interval '1 minute'
          from fiscal_documents o
          where o.online_shift_id = d.online_shift_id and o.kind = 'shift_open'
            and d.id = (
              select id from fiscal_documents
              where kind = 'sale' and state = 'registered'
                and register = 'online' limit 1)
        `),
      ).toContain('fiscal_shift_registered_in_order');
    });

    it('an online receipt whose lines do not add up to its amount', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents
          set payload = jsonb_set(payload, '{lines,0,amount}', '"99999999"'::jsonb)
          where id = (select id from fiscal_documents
            where kind = 'sale' and register = 'online' limit 1)
        `),
      ).toContain('fiscal_receipt_lines_add_up');
    });

    it('an online return that does not point at the sale of its payment', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set related_document_id = null
          where id = (
            select id from fiscal_documents
            where kind = 'return' and register = 'online'
              and related_document_id is not null limit 1)
        `),
      ).toContain('fiscal_return_related_sale');
    });

    it('two open online shifts', async () => {
      expect(
        await violatedBy(sql`
          do $$ begin
            drop index fiscal_online_shifts_one_open;
            insert into fiscal_online_shifts (id, provider, business_day)
            select gen_random_uuid(), 'stub', current_date
            from generate_series(1, 2);
          end $$
        `),
      ).toContain('fiscal_online_one_open_shift');
    });

    it('an online sale of another amount than its payment', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set amount = amount + 1
          where id = (select id from fiscal_documents
            where kind = 'sale' and register = 'online' limit 1)
        `),
      ).toContain('fiscal_online_receipt_matches_money');
    });

    it('an online return of another amount than its refund', async () => {
      expect(
        await violatedBy(sql`
          update fiscal_documents set amount = amount + 1
          where id = (select id from fiscal_documents
            where kind = 'return' and register = 'online' limit 1)
        `),
      ).toContain('fiscal_online_receipt_matches_money');
    });

    it('an online sale of a payment that is not completed', async () => {
      expect(
        await violatedBy(sql`
          update payments set state = 'failed'
          where id = (select payment_id from fiscal_documents
            where kind = 'sale' and register = 'online' limit 1)
        `),
      ).toContain('fiscal_online_receipt_matches_money');
    });

    /**
     * `checkInvariants` refreshes the analytics views first, so corrupting
     * the documents moves the views with them. The views themselves are
     * corrupted instead: inside the rolled-back transaction the view is
     * replaced by a plain table of the same name (DDL is transactional), one
     * row of it is changed, and the checks run without a refresh.
     */
    const analyticsViolatedBy = async (
      view: string,
      column: string,
    ): Promise<string[]> => {
      const name = sql.identifier(view);
      const copy = sql.identifier(`${view}_copy`);
      const col = sql.identifier(column);
      let violated: string[] = [];
      await db
        .transaction(async (tx) => {
          await tx.execute(sql`create table ${copy} as select * from ${name}`);
          await tx.execute(sql`drop materialized view ${name}`);
          await tx.execute(sql`alter table ${copy} rename to ${name}`);
          await tx.execute(sql`
            update ${name} set ${col} = ${col} + 1
            where ctid = (select ctid from ${name} limit 1)
          `);
          violated = (await runDataChecks(tx, ANALYTICS_CHECKS))
            .filter((r) => r.violations > 0)
            .map((r) => r.name);
          throw new Rollback();
        })
        .catch((err: unknown) => {
          if (!(err instanceof Rollback)) throw err;
        });
      return violated;
    };

    it('a sales view whose cost differs from the orders', async () => {
      expect(
        await analyticsViolatedBy('mv_daily_location_sales', 'cost'),
      ).toContain('analytics_sales_match_orders');
    });

    it('a rollup row that differs from the sales view', async () => {
      let violated: string[] = [];
      await db
        .transaction(async (tx) => {
          await tx.execute(sql`
            update realtime_location_sales set cost = cost + 1
            where id = (select id from realtime_location_sales limit 1)
          `);
          violated = (await runDataChecks(tx, ANALYTICS_CHECKS))
            .filter((r) => r.violations > 0)
            .map((r) => r.name);
          throw new Rollback();
        })
        .catch((err: unknown) => {
          if (!(err instanceof Rollback)) throw err;
        });
      expect(violated).toContain('analytics_realtime_sales_match_views');
    });

    it('a variant view that does not add up to the location view', async () => {
      expect(
        await analyticsViolatedBy('mv_daily_variant_sales', 'qty'),
      ).toContain('analytics_variant_sales_match_location_sales');
    });

    it('a returns view whose value differs from the returns', async () => {
      expect(
        await analyticsViolatedBy(
          'mv_daily_location_returns',
          'returned_value',
        ),
      ).toContain('analytics_returns_match_documents');
    });

    it('a waste view whose quantity differs from the documents', async () => {
      expect(
        await analyticsViolatedBy('mv_daily_location_waste', 'qty'),
      ).toContain('analytics_waste_matches_documents');
    });

    it('leaves the data valid after the rollbacks', async () => {
      const failed = (await checkInvariants(db)).filter(
        (r) => r.violations > 0,
      );
      expect(failed).toEqual([]);
    });
  });
});
