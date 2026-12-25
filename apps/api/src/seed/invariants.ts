import { type SQL, sql } from 'drizzle-orm';
import {
  runDataChecks,
  type DataCheck,
  type DataCheckResult,
} from '../database/data-checks.js';
import type { Database, Transaction } from '../database/database.module.js';
import { ANALYTICS_CHECKS } from '../analytics/analytics-checks.js';
import { ANALYTICS_VIEWS } from '../analytics/analytics.schema.js';
import { MAX_SAVED_ENTRIES } from '../customers/address-book.contract.js';
import { LEDGER_CHECKS } from '../inventory/ledger-checks.js';

/**
 * A rule the data must always satisfy. `query` selects the rows that break
 * it; an empty result means the rule holds. Every feature that adds data adds
 * its rules here (docs/modules/platform/seed-data.md); checks the production
 * jobs also run live in their module (the ledger checks: inventory).
 */
export type Invariant = DataCheck;

/**
 * Tolerance of the time checks. Within one service call PostgreSQL's `now()`
 * (transaction start) and Node's `new Date()` differ by milliseconds, and
 * concurrent transactions may commit out of start order; a forgotten
 * backdating step is off by hours or days.
 */
const CLOCK_SKEW_SECONDS = 60;
const SKEW = sql.raw(`interval '${CLOCK_SKEW_SECONDS} seconds'`);

/**
 * CTEs `line_bases` (a line with its florist fee) and `discounts` (what the
 * manual discounts of an order take off, and who allowed them), POS-06.
 */
const MANUAL_DISCOUNTS = sql`
  line_bases as (
    select i.order_id, i.id, i.amount + coalesce(sum(a.amount), 0)::bigint as base
    from order_items i
    left join order_adjustments a
      on a.order_item_id = i.id and a.reason = 'florist_fee'
    group by i.id
  ),
  discounts as (
    select order_id, -sum(amount) as discount, min(limit_percent) as limit_percent,
      min(approved_by::text)::uuid as approved_by
    from order_adjustments
    where reason <> 'florist_fee'
    group by order_id
  )`;

/** The largest discount of order `d` that is `percent` of it: `discountShare` in SQL. */
const allowedDiscount = (percent: SQL) => sql`(
  select greatest(
    (sum(b.base)::bigint * ${percent} + 50) / 100,
    sum((b.base * ${percent} + 50) / 100)
  )
  from line_bases b where b.order_id = d.order_id
)`;

export const INVARIANTS: readonly Invariant[] = [
  ...LEDGER_CHECKS,
  ...ANALYTICS_CHECKS,
  {
    name: 'movement_source_state',
    description:
      'every movement of a known document type has the matching movement type and comes from a document that moved stock (posted, shipped, received, closed; a return: received)',
    query: sql`
      select m.id, m.type, m.source_type, m.source_id
      from stock_movements m
      where case m.source_type
        when 'goods_receipt' then m.type <> 'receipt' or not exists (
          select 1 from goods_receipts d
          where d.id = m.source_id and d.status = 'posted'
            and d.location_id = m.location_id)
        when 'write_off' then m.type <> 'write_off' or not exists (
          select 1 from write_offs d
          where d.id = m.source_id and d.status = 'posted'
            and d.location_id = m.location_id)
        when 'assembly' then m.type not in ('assembly_consume', 'assembly_produce')
          or not exists (
            select 1 from assemblies d
            where d.id = m.source_id and d.status = 'posted'
              and d.location_id = m.location_id)
        when 'stock_count' then m.type <> 'count_adjustment' or not exists (
          select 1 from stock_counts d
          where d.id = m.source_id and d.status = 'posted'
            and d.location_id = m.location_id)
        when 'stock_transfer' then not exists (
          select 1 from stock_transfers d
          where d.id = m.source_id and (
            (m.type = 'transfer_out' and d.status in ('shipped', 'received', 'closed')
              and d.from_location_id = m.location_id)
            or (m.type in ('transfer_in', 'transfer_loss') and d.status in ('received', 'closed')
              and d.to_location_id = m.location_id)))
        when 'return' then m.type not in ('return', 'write_off') or not exists (
          select 1 from return_authorizations d
          where d.id = m.source_id and d.state = 'received'
            and d.location_id = m.location_id)
        else false
      end
    `,
  },
  {
    name: 'document_lines_match_movements',
    description:
      'lines of documents that moved stock point to a movement of their variant and quantity; lines of drafts and cancelled documents point to none',
    query: sql`
      select 'goods_receipt' as document, d.id, i.variant_id, d.status::text as status
      from goods_receipts d
      join goods_receipt_items i on i.receipt_id = d.id
      left join stock_movements m on m.id = i.movement_id
      where (d.status = 'posted') <> (m.id is not null)
        or m.variant_id <> i.variant_id or m.qty <> i.qty
      union all
      select 'write_off', d.id, i.variant_id, d.status::text as status
      from write_offs d
      join write_off_items i on i.write_off_id = d.id
      left join stock_movements m on m.id = i.movement_id
      where (d.status = 'posted') <> (m.id is not null)
        or m.variant_id <> i.variant_id or m.qty <> -i.qty
      union all
      select 'stock_count', d.id, i.variant_id, d.status::text as status
      from stock_counts d
      join stock_count_items i on i.count_id = d.id
      left join stock_movements m on m.id = i.movement_id
      where (d.status = 'posted' and i.counted_qty <> i.expected_qty) <> (m.id is not null)
        or m.variant_id <> i.variant_id
        or m.qty <> i.counted_qty - i.expected_qty
      union all
      select 'stock_transfer', d.id, i.variant_id, d.status::text as status
      from stock_transfers d
      join stock_transfer_items i on i.transfer_id = d.id
      left join stock_movements m on m.id = i.out_movement_id
      where (d.status in ('shipped', 'received', 'closed')) <> (m.id is not null)
        or m.variant_id <> i.variant_id or m.qty <> -i.qty_sent
    `,
  },
  {
    name: 'assembly_movements_match_lines',
    description:
      'every assembly_consume / assembly_produce movement is referenced by exactly one component / item row of a posted assembly; every item and component of a posted assembly has its movement (variant, quantity and location match); drafts and cancelled assemblies have none',
    query: sql`
      select 'movement' as row, m.id, m.type::text as detail
      from stock_movements m
      where m.type = 'assembly_consume' and (
        select count(*) from assembly_components c
        join assembly_items i on i.id = c.assembly_item_id
        join assemblies a on a.id = i.assembly_id
        where c.movement_id = m.id and a.status = 'posted'
          and a.id = m.source_id and a.location_id = m.location_id) <> 1
      union all
      select 'movement', m.id, m.type::text
      from stock_movements m
      where m.type = 'assembly_produce' and (
        select count(*) from assembly_items i
        join assemblies a on a.id = i.assembly_id
        where i.movement_id = m.id and a.status = 'posted'
          and a.id = m.source_id and a.location_id = m.location_id) <> 1
      union all
      select 'item', i.id, a.status::text
      from assembly_items i
      join assemblies a on a.id = i.assembly_id
      left join stock_movements m on m.id = i.movement_id
      where (a.status = 'posted') <> (m.id is not null)
        or m.variant_id <> i.variant_id or m.qty <> i.qty
        or m.type <> 'assembly_produce'
      union all
      select 'component', c.id, a.status::text
      from assembly_components c
      join assembly_items i on i.id = c.assembly_item_id
      join assemblies a on a.id = i.assembly_id
      join stock_movements m on m.id = c.movement_id
      where a.status <> 'posted'
        or m.variant_id <> c.variant_id or m.qty <> -c.qty
        or m.type <> 'assembly_consume'
        or c.qty <> c.qty_per_kit * i.qty
      union all
      select 'item without components', i.id, a.status::text
      from assembly_items i
      join assemblies a on a.id = i.assembly_id
      where a.status = 'posted' and not exists (
        select 1 from assembly_components c where c.assembly_item_id = i.id)
    `,
  },
  {
    name: 'assembly_costs_add_up',
    description:
      'a posted assembly costs the sum of its items and an item the sum of its components; the produced batch unit cost is the item cost per bouquet rounded half up (|unit_cost x qty - cost| x 2 <= qty)',
    query: sql`
      select 'assembly' as row, a.id, a.total_cost as expected, s.total as actual
      from assemblies a
      join (
        select assembly_id, sum(cost) as total from assembly_items group by assembly_id
      ) s on s.assembly_id = a.id
      where a.status = 'posted' and a.total_cost is distinct from s.total
      union all
      select 'item', i.id, i.cost, s.total
      from assembly_items i
      join assemblies a on a.id = i.assembly_id
      left join (
        select assembly_item_id, sum(cost) as total
        from assembly_components group by assembly_item_id
      ) s on s.assembly_item_id = i.id
      where a.status = 'posted' and i.cost is distinct from s.total
      union all
      select 'unit cost', i.id, i.cost, i.unit_cost * i.qty
      from assembly_items i
      join assemblies a on a.id = i.assembly_id
      where a.status = 'posted'
        and (i.unit_cost is null or abs(i.unit_cost * i.qty - i.cost) * 2 > i.qty)
      union all
      select 'batch', i.id, i.unit_cost, b.unit_cost
      from assembly_items i
      join stock_batches b on b.movement_id = i.movement_id
      where i.unit_cost is distinct from b.unit_cost
    `,
  },
  {
    name: 'assembled_variants_are_stocked_kits',
    description:
      'assembly lines name kit variants (a seeded catalog never changes a kit type after assembling)',
    query: sql`
      select i.id, i.variant_id, v.kit_type
      from assembly_items i
      join product_variants v on v.id = i.variant_id
      where v.kit_type <> 'stocked'
    `,
  },
  {
    name: 'transfer_received_balances',
    description:
      'a received or closed transfer brings in what it shipped and loses the shortfall: per line, transfer_in = qty_sent and transfer_loss = qty_received - qty_sent; a shipped one has neither yet',
    query: sql`
      select d.id, d.status, i.variant_id, i.qty_sent, i.qty_received,
        coalesce(m.qty_in, 0) as qty_in, coalesce(m.qty_lost, 0) as qty_lost
      from stock_transfers d
      join stock_transfer_items i on i.transfer_id = d.id
      left join (
        select source_id, variant_id,
          sum(qty) filter (where type = 'transfer_in')::int as qty_in,
          sum(qty) filter (where type = 'transfer_loss')::int as qty_lost
        from stock_movements where source_type = 'stock_transfer'
        group by source_id, variant_id
      ) m on m.source_id = d.id and m.variant_id = i.variant_id
      where case
        when d.status in ('received', 'closed') then
          i.qty_received is null
          or coalesce(m.qty_in, 0) <> i.qty_sent
          or coalesce(m.qty_lost, 0) <> i.qty_received - i.qty_sent
        else m.qty_in is not null or m.qty_lost is not null
      end
    `,
  },
  {
    name: 'kits_not_nested',
    description: 'a kit component is not itself a kit',
    query: sql`
      select c.kit_variant_id, c.component_variant_id, v.kit_type
      from variant_components c
      join product_variants v on v.id = c.component_variant_id
      where v.kit_type <> 'none'
    `,
  },
  {
    name: 'components_only_on_kits',
    description: 'only kit variants have components',
    query: sql`
      select c.kit_variant_id, v.kit_type
      from variant_components c
      join product_variants v on v.id = c.kit_variant_id
      where v.kit_type = 'none'
    `,
  },
  {
    name: 'made_to_order_has_no_stock',
    description: 'made_to_order variants have no movements',
    query: sql`
      select m.id, m.variant_id, m.location_id
      from stock_movements m
      join product_variants v on v.id = m.variant_id
      where v.kit_type = 'made_to_order'
    `,
  },
  {
    name: 'prices_only_on_sellable',
    description:
      'no price on the live master of a live product that has live non-master variants (the master is not sold)',
    query: sql`
      select p.variant_id, v.product_id
      from prices p
      join product_variants v on v.id = p.variant_id
      join products pr on pr.id = v.product_id
      where v.is_master and v.deleted_at is null and pr.deleted_at is null
        and exists (
          select 1 from product_variants o
          where o.product_id = v.product_id and not o.is_master
            and o.deleted_at is null
        )
    `,
  },
  {
    name: 'media_variant_of_product',
    description:
      'a photo bound to a variant is bound to a variant of its own product',
    query: sql`
      select m.id, m.product_id, m.variant_id
      from product_media m
      where m.variant_id is not null and not exists (
        select 1 from product_variants v
        where v.id = m.variant_id and v.product_id = m.product_id
      )
    `,
  },
  {
    name: 'media_positions',
    description: 'photo positions are not negative',
    query: sql`
      select id, product_id, position from product_media where position < 0
    `,
  },
  {
    name: 'media_storage_key_format',
    description: 'a photo object key is media/products/<product_id>/<file>',
    query: sql`
      select id, product_id, storage_key
      from product_media
      where storage_key not like 'media/products/' || product_id::text || '/%'
    `,
  },
  {
    name: 'taxon_photos_consistent',
    description:
      'a taxon photo belongs to a live taxon and its object key is media/taxons/<taxon_id>/<file>',
    query: sql`
      select p.taxon_id, p.storage_key
      from taxon_photos p
      join taxons t on t.id = p.taxon_id
      where t.deleted_at is not null
        or p.storage_key not like 'media/taxons/' || p.taxon_id::text || '/%'
    `,
  },
  {
    // The CHECK constraints say the same; this catches one dropped by mistake.
    name: 'translations_not_empty',
    description:
      'a content translation row has at least one translated field and no blank one',
    query: sql`
      select 'product' as entity, product_id as owner_id, locale
      from product_translations
      where num_nonnulls(name, description) = 0 or btrim(name) = ''
      union all
      select 'taxonomy', taxonomy_id, locale from taxonomy_translations
      where name is null or btrim(name) = ''
      union all
      select 'taxon', taxon_id, locale from taxon_translations
      where num_nonnulls(name, description) = 0
        or btrim(name) = '' or btrim(description) = ''
      union all
      select 'option_type', option_type_id, locale from option_type_translations
      where name is null or btrim(name) = ''
      union all
      select 'option_value', option_value_id, locale
      from option_value_translations
      where name is null or btrim(name) = ''
      union all
      select 'media', media_id, locale from product_media_translations
      where alt is null or btrim(alt) = ''
      union all
      select 'location', location_id, locale from location_translations
      where num_nonnulls(name, address) = 0
        or btrim(name) = '' or btrim(address) = ''
      union all
      select 'content_topic', topic_id, locale from content_topic_translations
      where name is null or btrim(name) = ''
      union all
      select 'holiday', holiday_id, locale from holiday_translations
      where num_nonnulls(name, description) = 0
        or btrim(name) = '' or btrim(description) = ''
    `,
  },
  {
    name: 'no_future_timestamps',
    description:
      'documents, movements, orders, state changes, payments and notifications are not dated in the future',
    query: sql`
      select 'stock_movements' as source, id, created_at as at
      from stock_movements where created_at > now()
      union all
      select 'stock_batches', id, received_at
      from stock_batches where received_at > now()
      union all
      select 'goods_receipts', id, coalesce(received_at, created_at)
      from goods_receipts where coalesce(received_at, created_at) > now()
      union all
      select 'orders', id, placed_at from orders where placed_at > now()
      union all
      select 'state_changes', id, created_at
      from state_changes where created_at > now()
      union all
      select 'payments', id, greatest(created_at, coalesce(settled_at, created_at))
      from payments
      where greatest(created_at, coalesce(settled_at, created_at)) > now()
      union all
      select 'notifications', id, greatest(created_at, coalesce(sent_at, created_at))
      from notifications
      where greatest(created_at, coalesce(sent_at, created_at)) > now()
    `,
  },
  {
    name: 'ledger_times_match_documents',
    description:
      'a movement is stamped at the step of its document that moved stock (posted_at; shipped_at for transfer_out; received_at for transfer_in, transfer_loss and a return), and its batch and consumptions at the movement time',
    query: sql`
      select 'movement' as row, m.id, m.type, m.created_at, d.step_at
      from stock_movements m
      join (
        select 'goods_receipt' as source_type, id, posted_at as step_at,
          null::text as phase
        from goods_receipts
        union all
        select 'write_off', id, posted_at, null from write_offs
        union all
        select 'assembly', id, posted_at, null from assemblies
        union all
        select 'stock_count', id, posted_at, null from stock_counts
        union all
        select 'stock_transfer', id, shipped_at, 'out' from stock_transfers
        union all
        select 'stock_transfer', id, received_at, 'in' from stock_transfers
        union all
        select 'return', id, received_at, null from return_authorizations
      ) d on d.source_type = m.source_type::text and d.id = m.source_id
        and (d.phase is null
          or d.phase = case when m.type = 'transfer_out' then 'out' else 'in' end)
      where d.step_at is null
        or abs(extract(epoch from m.created_at - d.step_at)) > ${CLOCK_SKEW_SECONDS}
      union all
      select 'batch', b.id, m.type, b.created_at, m.created_at
      from stock_batches b join stock_movements m on m.id = b.movement_id
      where abs(extract(epoch from b.created_at - m.created_at)) > ${CLOCK_SKEW_SECONDS}
      union all
      select 'consumption', c.id, m.type, c.created_at, m.created_at
      from stock_batch_consumptions c join stock_movements m on m.id = c.movement_id
      where abs(extract(epoch from c.created_at - m.created_at)) > ${CLOCK_SKEW_SECONDS}
    `,
  },
  {
    name: 'ledger_time_follows_order',
    description:
      'within a stock key, movement time does not go backwards in ledger (id) order',
    query: sql`
      select id, location_id, variant_id, type, created_at, previous_at
      from (
        select id, location_id, variant_id, type, created_at,
          lag(created_at) over (
            partition by location_id, variant_id order by id
          ) as previous_at
        from stock_movements
      ) m
      where extract(epoch from previous_at - created_at) > ${CLOCK_SKEW_SECONDS}
    `,
  },
  {
    name: 'document_times_ordered',
    description:
      'document steps happen in order: created → (counted) → posted / shipped → received → closed; cancelled after created; a return is received after it was created; goods are received before the receipt is posted',
    query: sql`
      select 'goods_receipt' as document, id, status::text as status
      from goods_receipts
      where posted_at < created_at - ${SKEW}
        or cancelled_at < created_at - ${SKEW}
        or received_at > coalesce(posted_at, now()) + ${SKEW}
      union all
      select 'write_off', id, status::text from write_offs
      where posted_at < created_at - ${SKEW} or cancelled_at < created_at - ${SKEW}
      union all
      select 'assembly', id, status::text from assemblies
      where posted_at < created_at - ${SKEW} or cancelled_at < created_at - ${SKEW}
      union all
      select 'stock_count', id, status::text from stock_counts
      where counted_at < created_at - ${SKEW}
        or posted_at < counted_at - ${SKEW}
        or cancelled_at < created_at - ${SKEW}
      union all
      select 'stock_transfer', id, status::text from stock_transfers
      where shipped_at < created_at - ${SKEW}
        or received_at < shipped_at - ${SKEW}
        or closed_at < received_at - ${SKEW}
        or cancelled_at < created_at - ${SKEW}
      union all
      select 'return', id, state::text from return_authorizations
      where received_at < created_at - ${SKEW}
        or cancelled_at < created_at - ${SKEW}
    `,
  },
  {
    name: 'orders_have_their_shipment',
    description:
      'every order has its one shipment (ADR-2), at the order store, and orders.shipment_state equals the shipment state',
    query: sql`
      select o.id as order_id, s.id as shipment_id, o.location_id,
        s.location_id as shipment_location_id,
        o.shipment_state, s.state as shipment_state_actual
      from orders o
      left join shipments s on s.order_id = o.id
      where s.id is null
        or s.location_id <> o.location_id
        or o.shipment_state::text <> s.state::text
    `,
  },
  {
    name: 'order_state_matches_shipment',
    description:
      'the order state fits the shipment method and state: ready_for_pickup only for a ready pickup, in_delivery only for a shipped courier, completed ⇔ delivered, cancelled / pickup_expired ⇔ cancelled, returned ⇔ returned, earlier states ⇔ pending',
    query: sql`
      select o.id as order_id, o.state, s.method, s.state as shipment_state
      from orders o
      join shipments s on s.order_id = o.id
      where (o.state::text, s.method::text, s.state::text) not in (
        ('placed', 'pickup', 'pending'), ('placed', 'courier', 'pending'),
        ('confirmed', 'pickup', 'pending'), ('confirmed', 'courier', 'pending'),
        ('assembling', 'pickup', 'pending'), ('assembling', 'courier', 'pending'),
        ('ready_for_pickup', 'pickup', 'ready'),
        ('in_delivery', 'courier', 'shipped'),
        ('completed', 'pickup', 'delivered'), ('completed', 'courier', 'delivered'),
        ('cancelled', 'pickup', 'cancelled'), ('cancelled', 'courier', 'cancelled'),
        ('pickup_expired', 'pickup', 'cancelled'),
        ('returned', 'pickup', 'returned'), ('returned', 'courier', 'returned')
      )
    `,
  },
  {
    name: 'shipments_have_their_selected_rate',
    description:
      'every shipment has exactly one selected shipping rate, of its own method (FUL-02)',
    query: sql`
      select s.id as shipment_id, s.method,
        count(r.id) filter (where r.is_selected)::int as selected,
        count(r.id) filter (where r.is_selected and r.method <> s.method)::int as wrong_method
      from shipments s
      left join shipping_rates r on r.shipment_id = s.id
      group by s.id, s.method
      having count(r.id) filter (where r.is_selected) <> 1
        or count(r.id) filter (where r.is_selected and r.method <> s.method) > 0
    `,
  },
  {
    name: 'order_shipping_matches_rate',
    description:
      'orders.shipment_total equals the cost of the selected rate and the sum of shipping adjustments; every shipment-level adjustment is on the order own shipment (FUL-02)',
    query: sql`
      select o.id as order_id, o.shipment_total, r.cost as selected_cost,
        coalesce(sum(a.amount) filter (where a.source_type = 'shipping'), 0) as shipping_adjustments,
        count(a.id) filter (where a.shipment_id is not null and a.shipment_id <> s.id)::int as foreign_adjustments
      from orders o
      join shipments s on s.order_id = o.id
      join shipping_rates r on r.shipment_id = s.id and r.is_selected
      left join order_adjustments a on a.order_id = o.id
      group by o.id, s.id, r.cost
      having o.shipment_total <> r.cost
        or o.shipment_total <> coalesce(sum(a.amount) filter (where a.source_type = 'shipping'), 0)
        or count(a.id) filter (where a.shipment_id is not null and a.shipment_id <> s.id) > 0
    `,
  },
  {
    name: 'delivery_slots_booked_matches_shipments',
    description:
      'delivery_slots.booked equals the number of non-cancelled shipments holding the slot (FUL-03)',
    query: sql`
      select d.id as slot_id, d.booked,
        count(s.id) filter (where s.state <> 'cancelled')::int as held
      from delivery_slots d
      left join shipments s on s.delivery_slot_id = d.id
      group by d.id, d.booked
      having d.booked <> count(s.id) filter (where s.state <> 'cancelled')
    `,
  },
  {
    name: 'shipment_slot_matches_slot_row',
    description:
      'a shipment with a slot copies its window: slot_start / slot_end equal the slot row starts_at / ends_at, at the same store (FUL-03)',
    query: sql`
      select s.id as shipment_id, s.slot_start, s.slot_end,
        d.starts_at, d.ends_at
      from shipments s
      join delivery_slots d on d.id = s.delivery_slot_id
      where s.slot_start <> d.starts_at
        or s.slot_end <> d.ends_at
        or s.location_id <> d.location_id
    `,
  },
  {
    name: 'settings_single_row',
    description: 'exactly one settings row exists',
    query: sql`
      select count(*)::int as settings_rows from settings
      having count(*) <> 1
    `,
  },
  {
    name: 'settings_valid',
    description:
      'the settings currency and country are well-formed and the time zone is known to PostgreSQL',
    query: sql`
      select id, currency, country, time_zone from settings
      where currency !~ '^[A-Z]{3}$'
        or country !~ '^[A-Z]{2}$'
        or not exists (select 1 from pg_timezone_names where name = time_zone)
    `,
  },
  {
    name: 'no_active_reservation_of_closed_order',
    description:
      'no active reservation belongs to an order that is completed, returned, cancelled, expired or already with the courier',
    query: sql`
      select r.id, r.source_id, o.state
      from stock_reservations r
      join orders o on o.id = r.source_id
      where r.source_type = 'order' and r.state = 'active'
        and o.state in ('completed', 'cancelled', 'pickup_expired', 'in_delivery', 'returned')
    `,
  },
  {
    name: 'order_payment_total_matches_payments',
    description:
      'orders.payment_total equals the sum of the amounts of the order completed payments (PAY-01)',
    query: sql`
      select o.id as order_id, o.payment_total,
        coalesce(sum(p.amount) filter (where p.state = 'completed'), 0) as completed_payments
      from orders o
      left join payments p on p.order_id = o.id
      group by o.id
      having o.payment_total <> coalesce(sum(p.amount) filter (where p.state = 'completed'), 0)
    `,
  },
  {
    name: 'order_totals_match_rows',
    description:
      'order totals equal the sums of the order items and adjustments, and an item adjustment_total equals the sum of its own adjustments (ORD-06)',
    query: sql`
      select o.id as order_id, null::uuid as order_item_id
      from orders o
      where o.item_total <> coalesce((select sum(i.amount) from order_items i where i.order_id = o.id), 0)
        or o.shipment_total <> coalesce((select sum(a.amount) from order_adjustments a where a.order_id = o.id and a.source_type = 'shipping'), 0)
        or o.adjustment_total <> coalesce((select sum(a.amount) from order_adjustments a where a.order_id = o.id and a.source_type <> 'shipping'), 0)
        or o.promo_total <> coalesce((select sum(a.amount) from order_adjustments a where a.order_id = o.id and a.source_type = 'promotion'), 0)
      union all
      select i.order_id, i.id
      from order_items i
      where i.adjustment_total <> coalesce((select sum(a.amount) from order_adjustments a where a.order_item_id = i.id), 0)
    `,
  },
  {
    name: 'state_changes_match_current',
    description:
      'every order (state, payment_state), payment, shipment, return and refund has state history and its latest next_state equals the current column (ORD-05, PAY-03)',
    query: sql`
      with current as (
        select 'order' as entity_type, id as entity_id, 'state' as field, state::text as state from orders
        union all
        select 'order', id, 'payment_state', payment_state::text from orders
        union all
        select 'payment', id, 'state', state::text from payments
        union all
        select 'shipment', id, 'state', state::text from shipments
        union all
        select 'return', id, 'state', state::text from return_authorizations
        union all
        select 'refund', id, 'state', state::text from refunds
      ),
      latest as (
        select distinct on (entity_type, entity_id, field)
          entity_type::text as entity_type, entity_id, field, next_state
        from state_changes
        order by entity_type, entity_id, field, id desc
      )
      select c.entity_type, c.entity_id, c.field, c.state as current_state,
        l.next_state as latest_state
      from current c
      left join latest l
        on l.entity_type = c.entity_type and l.entity_id = c.entity_id and l.field = c.field
      where l.next_state is distinct from c.state
    `,
  },
  {
    name: 'state_changes_chain_continuous',
    description:
      'the first state change of each entity machine has previous_state null and every next one starts where the prior ended (ORD-05)',
    query: sql`
      select entity_type, entity_id, field, id as state_change_id
      from (
        select id, entity_type, entity_id, field, previous_state,
          lag(next_state) over (
            partition by entity_type, entity_id, field order by id
          ) as prior_next_state
        from state_changes
      ) chain
      where previous_state is distinct from prior_next_state
    `,
  },
  {
    name: 'online_orders_past_placed_are_paid',
    description:
      'an online order whose state is not placed, cancelled or pickup_expired has payment_state paid, or partially_refunded / refunded after a refund (PAY-01, PAY-03)',
    query: sql`
      select id as order_id, state, payment_state
      from orders
      where payment_method = 'online'
        and state::text not in ('placed', 'cancelled', 'pickup_expired')
        and payment_state::text not in ('paid', 'partially_refunded', 'refunded')
    `,
  },
  {
    name: 'payment_deadline_only_while_awaiting_payment',
    description:
      'orders.payment_expires_at is set exactly for online orders whose payment_state is pending or failed (PAY-01)',
    query: sql`
      select id as order_id, payment_method, payment_state, payment_expires_at
      from orders
      where (payment_expires_at is not null)
        <> (payment_method = 'online' and payment_state::text in ('pending', 'failed'))
    `,
  },
  {
    name: 'order_payment_method_fits_shipment',
    description:
      'a courier order is paid online, and an in_store order has no online_card payment (PAY-01)',
    query: sql`
      select o.id as order_id, o.payment_method, s.method as shipment_method
      from orders o
      join shipments s on s.order_id = o.id
      where (s.method = 'courier' and o.payment_method <> 'online')
        or (o.payment_method = 'in_store' and exists (
          select 1 from payments p where p.order_id = o.id and p.method = 'online_card'
        ))
    `,
  },
  {
    name: 'pos_orders_are_completed_sales',
    description:
      'a pos order is completed (or returned later) and paid in full by a pos payment, has its sale key and no contact (POS-01)',
    query: sql`
      select o.id as order_id, o.state, o.payment_state, o.payment_total, o.total
      from orders o
      where o.channel = 'pos' and (
        o.state::text not in ('completed', 'returned')
        or o.payment_state::text not in ('paid', 'partially_refunded', 'refunded')
        or o.payment_total <> o.total or o.pos_sale_key is null
        or o.contact_name is not null or o.contact_phone is not null
        or o.contact_email is not null
        or not exists (
          select 1 from payments p
          where p.order_id = o.id and p.provider = 'pos'
            and p.method in ('pos_cash', 'pos_card') and p.state = 'completed')
        or exists (
          select 1 from payments p
          where p.order_id = o.id
            and (p.provider <> 'pos' or p.method not in ('pos_cash', 'pos_card')))
      )
    `,
  },
  {
    name: 'sale_movements_match_order_channel',
    description:
      'a sale_pos movement comes from a pos order and a sale_online one from an online order (POS-01)',
    query: sql`
      select m.id as movement_id, m.type, m.source_id
      from stock_movements m
      where m.type::text in ('sale_pos', 'sale_online')
        and not exists (
          select 1 from orders o
          where o.id = m.source_id and m.source_type::text = 'order'
            and o.channel::text = case m.type::text
              when 'sale_pos' then 'pos' else 'online' end)
    `,
  },
  {
    name: 'custom_bouquet_lines_match_components',
    description:
      'a custom_bouquet line has at least one component and unit_price equals the sum of component unit_price x qty; a variant line has no component (POS-04)',
    query: sql`
      select i.id as order_item_id, i.order_id, i.kind::text as kind,
        (select count(*) from order_item_components c where c.order_item_id = i.id) as components
      from order_items i
      where i.kind = 'custom_bouquet' and (
        not exists (select 1 from order_item_components c where c.order_item_id = i.id)
        or i.unit_price <> (
          select sum(c.unit_price * c.qty)
          from order_item_components c where c.order_item_id = i.id)
      )
      union all
      select i.id, i.order_id, i.kind::text,
        (select count(*) from order_item_components c where c.order_item_id = i.id)
      from order_items i
      where i.kind = 'variant'
        and exists (select 1 from order_item_components c where c.order_item_id = i.id)
    `,
  },
  {
    name: 'custom_bouquets_only_at_pos',
    description:
      'custom_bouquet lines belong to orders of channel pos only (POS-04)',
    query: sql`
      select i.id as order_item_id, o.id as order_id, o.channel::text as channel
      from order_items i
      join orders o on o.id = i.order_id
      where i.kind = 'custom_bouquet' and o.channel::text <> 'pos'
    `,
  },
  {
    name: 'custom_bouquet_movements_match_components',
    description:
      'a sold custom_bouquet line consumed, per variant, its components x line qty (its stock_reservations rows), and the sale_pos movements of its order equal, per variant, the consumed reservations of the order (POS-04)',
    query: sql`
      with bouquet_lines as (
        select i.id, i.order_id, i.qty
        from order_items i
        join orders o on o.id = i.order_id
        where i.kind = 'custom_bouquet' and o.state::text in ('completed', 'returned')
      ),
      expected_line as (
        select b.order_id, b.id as line_id, c.variant_id, b.qty::bigint * c.qty as qty
        from bouquet_lines b
        join order_item_components c on c.order_item_id = b.id
      ),
      actual_line as (
        select r.source_id as order_id, r.source_line_id as line_id, r.variant_id, sum(r.qty)::bigint as qty
        from stock_reservations r
        where r.source_type::text = 'order' and r.state::text = 'consumed'
          and r.source_line_id in (select id from bouquet_lines)
        group by r.source_id, r.source_line_id, r.variant_id
      ),
      reserved_order as (
        select r.source_id as order_id, r.variant_id, sum(r.qty)::bigint as qty
        from stock_reservations r
        where r.source_type::text = 'order' and r.state::text = 'consumed'
          and r.source_id in (select order_id from bouquet_lines)
        group by r.source_id, r.variant_id
      ),
      moved_order as (
        select m.source_id as order_id, m.variant_id, sum(-m.qty)::bigint as qty
        from stock_movements m
        where m.type::text = 'sale_pos' and m.source_type::text = 'order'
          and m.source_id in (select order_id from bouquet_lines)
        group by m.source_id, m.variant_id
      )
      select coalesce(e.order_id, a.order_id) as order_id,
        coalesce(e.line_id, a.line_id) as order_item_id,
        coalesce(e.variant_id, a.variant_id) as variant_id,
        e.qty as expected_qty, a.qty as actual_qty
      from expected_line e
      full join actual_line a on a.line_id = e.line_id and a.variant_id = e.variant_id
      where e.qty is distinct from a.qty
      union all
      select coalesce(r.order_id, m.order_id), null::uuid,
        coalesce(r.variant_id, m.variant_id), r.qty, m.qty
      from reserved_order r
      full join moved_order m on m.order_id = r.order_id and m.variant_id = r.variant_id
      where r.qty is distinct from m.qty
    `,
  },
  {
    name: 'pos_payments_have_cash_operation',
    description:
      'every counter payment (pos_cash / pos_card) has exactly one payment operation with the same amount, cash rounding and method, in a shift of the order store, and every payment operation points at such a payment (POS-02, POS-07)',
    query: sql`
      select p.id as payment_id, p.order_id, 'operations: ' || (
        select count(*) from cash_operations c where c.payment_id = p.id
      ) as problem
      from payments p
      where p.method in ('pos_cash', 'pos_card')
        and (select count(*) from cash_operations c where c.payment_id = p.id) <> 1
      union all
      select c.payment_id, c.order_id, 'operation does not match its payment'
      from cash_operations c
      left join payments p on p.id = c.payment_id
      left join orders o on o.id = p.order_id
      left join cash_shifts s on s.id = c.shift_id
      where c.kind = 'payment' and (
        p.id is null
        or p.method not in ('pos_cash', 'pos_card')
        or c.amount <> p.amount
        or c.cash_rounding <> p.cash_rounding
        or c.order_id <> p.order_id
        or c.method::text <> case p.method::text
          when 'pos_cash' then 'cash' else 'card' end
        or s.location_id <> o.location_id
      )
    `,
  },
  {
    name: 'cash_rounding_matches_shift_step',
    description:
      'the cash rounding of a payment or refund operation is the amount rounded half up to the step of its shift, minus the amount, for cash with a step; 0 for card and for a shift without a step (POS-07)',
    query: sql`
      select c.id as operation_id, c.shift_id, c.kind, c.method, c.amount,
        c.cash_rounding, s.cash_rounding_step
      from cash_operations c
      join cash_shifts s on s.id = c.shift_id
      where c.kind::text in ('payment', 'refund')
        and c.cash_rounding <> case
          when c.method = 'cash' and s.cash_rounding_step is not null
            then ((c.amount * 2 + s.cash_rounding_step)
              / (2 * s.cash_rounding_step)) * s.cash_rounding_step - c.amount
          else 0 end
    `,
  },
  {
    name: 'refund_cash_rounding_only_counter_cash',
    description:
      'only a refund of a pos_cash payment has a cash rounding; refunds of card and online payments have 0 (the refunds table has no method column for a CHECK) (POS-07)',
    query: sql`
      select r.id as refund_id, r.cash_rounding, p.method
      from refunds r
      join payments p on p.id = r.payment_id
      where r.cash_rounding <> 0 and p.method <> 'pos_cash'
    `,
  },
  {
    name: 'completed_orders_are_paid',
    description:
      'a completed or returned order was paid (payment_state paid, or partially_refunded / refunded after a refund) and has payment_total >= total: the goods leave only for a paid order (POS-05, PAY-03)',
    query: sql`
      select id, number, payment_state, payment_total, total
      from orders
      where state::text in ('completed', 'returned')
        and (payment_state::text not in ('paid', 'partially_refunded', 'refunded')
          or payment_total < total)
    `,
  },
  {
    name: 'counter_payments_on_in_store_orders',
    description:
      'a pos_cash / pos_card payment belongs to an order with payment_method = in_store: a counter sale or an in-store pickup (POS-05)',
    query: sql`
      select p.id as payment_id, p.order_id, o.payment_method
      from payments p
      join orders o on o.id = p.order_id
      where p.method in ('pos_cash', 'pos_card')
        and o.payment_method <> 'in_store'
    `,
  },
  {
    name: 'cash_operations_inside_shift',
    description:
      'a cash operation lies inside its shift: opened_at <= created_at <= closed_at (now while the shift is open) (POS-02)',
    query: sql`
      select c.id as operation_id, c.shift_id, c.created_at, s.opened_at, s.closed_at
      from cash_operations c
      join cash_shifts s on s.id = c.shift_id
      where c.created_at < s.opened_at - ${SKEW}
        or c.created_at > coalesce(s.closed_at, now()) + ${SKEW}
    `,
  },
  {
    name: 'closed_shift_expected_cash_adds_up',
    description:
      'a closed shift stores expected_cash = opening cash + cash payments + their rounding + cash in - cash out - cash refunds - their rounding (POS-02, PAY-03, POS-07)',
    query: sql`
      select s.id as shift_id, s.expected_cash, s.opening_cash + t.net as computed
      from cash_shifts s
      cross join lateral (
        select coalesce(sum(case
          when (c.kind = 'payment' and c.method = 'cash') or c.kind = 'cash_in'
            then c.amount + c.cash_rounding
          when c.kind = 'cash_out' or (c.kind::text = 'refund' and c.method = 'cash')
            then -(c.amount + c.cash_rounding)
          else 0 end), 0) as net
        from cash_operations c where c.shift_id = s.id
      ) t
      where s.closed_at is not null and s.expected_cash <> s.opening_cash + t.net
    `,
  },
  {
    name: 'shift_expected_cash_never_negative',
    description:
      'the running expected cash of a shift (operations in time order, cash payments and refunds with their rounding) never goes below zero (POS-02, POS-07)',
    query: sql`
      select shift_id, id as operation_id, running
      from (
        select c.shift_id, c.id,
          s.opening_cash + sum(case
            when (c.kind = 'payment' and c.method = 'cash') or c.kind = 'cash_in'
              then c.amount + c.cash_rounding
            when c.kind = 'cash_out' or (c.kind::text = 'refund' and c.method = 'cash')
              then -(c.amount + c.cash_rounding)
            else 0 end) over (
              partition by c.shift_id order by c.created_at, c.id
            ) as running
        from cash_operations c
        join cash_shifts s on s.id = c.shift_id
      ) r
      where running < 0
    `,
  },
  {
    name: 'online_orders_have_contact',
    description:
      'an online order has the name and phone of its buyer (POS-01 made them nullable for pos orders)',
    query: sql`
      select id as order_id
      from orders
      where channel = 'online'
        and (contact_name is null or contact_phone is null)
    `,
  },
  {
    name: 'contact_mobile_matches_phone',
    description:
      'the normalised mobile number of an order is its contact phone (IAM-05): it shows guest orders to the owner of the number',
    query: sql`
      select id as order_id
      from orders
      where contact_mobile is not null
        and right(contact_mobile, 7) is distinct from
          right(regexp_replace(contact_phone, '[^0-9]', '', 'g'), 7)
    `,
  },
  {
    name: 'address_book_within_limit',
    description: `a customer has at most ${MAX_SAVED_ENTRIES} saved addresses and ${MAX_SAVED_ENTRIES} saved recipients (IAM-06)`,
    query: sql`
      select customer_id, 'addresses' as list, count(*) as entries
      from customer_addresses
      group by customer_id
      having count(*) > ${MAX_SAVED_ENTRIES}
      union all
      select customer_id, 'recipients', count(*)
      from customer_recipients
      group by customer_id
      having count(*) > ${MAX_SAVED_ENTRIES}
    `,
  },
  {
    name: 'ordered_cart_is_gone',
    description:
      'the cart an order was placed from no longer exists: placing the order deletes it in the same transaction, so it cannot be ordered twice (IAM-07)',
    query: sql`
      select o.id as order_id, c.id as cart_id
      from orders o
      join carts c on c.id = o.cart_id
    `,
  },
  {
    name: 'active_redemption_has_promotion_adjustment',
    description:
      'every unreleased promotion redemption belongs to an order with at least one promotion adjustment whose source_id is that promotion (PRI-02)',
    query: sql`
      select r.id as redemption_id, r.order_id, r.promotion_id
      from promotion_redemptions r
      where r.released_at is null
        and not exists (
          select 1 from order_adjustments a
          where a.order_id = r.order_id
            and a.source_type = 'promotion'
            and a.source_id = r.promotion_id
        )
    `,
  },
  {
    name: 'promotion_adjustments_have_one_redemption',
    description:
      'an order with promotion adjustments has exactly one redemption, for the promotion of those adjustments (PRI-02)',
    query: sql`
      select o.order_id, o.promotions, count(r.id) as redemptions
      from (
        select order_id, count(distinct source_id) as promotions
        from order_adjustments
        where source_type = 'promotion'
        group by order_id
      ) o
      left join promotion_redemptions r
        on r.order_id = o.order_id
        and r.promotion_id in (
          select source_id from order_adjustments
          where order_id = o.order_id and source_type = 'promotion'
        )
      group by o.order_id, o.promotions
      having o.promotions <> 1 or count(r.id) <> 1
    `,
  },
  {
    name: 'redemption_released_with_order',
    description:
      'a promotion redemption is released exactly when its order is cancelled or its pickup expired (PRI-02)',
    query: sql`
      select r.id as redemption_id, r.order_id, o.state, r.released_at
      from promotion_redemptions r
      join orders o on o.id = r.order_id
      where (r.released_at is not null)
        <> (o.state::text in ('cancelled', 'pickup_expired'))
    `,
  },
  {
    name: 'pos_discounts_within_limit',
    description:
      'a counter discount above the limit of its moment names who allowed it, and no order has both a promotion and a manual discount (POS-06)',
    query: sql`
      with ${MANUAL_DISCOUNTS}
      select d.order_id, d.discount, d.limit_percent
      from discounts d
      where (d.approved_by is null and d.discount > ${allowedDiscount(sql`d.limit_percent`)})
        or exists (
          select 1 from order_adjustments a
          where a.order_id = d.order_id and a.source_type = 'promotion'
        )
    `,
  },
  {
    name: 'pos_discount_approvals_match_sale',
    description:
      'a used discount approval belongs to a sale at its store by its approver, of at most its percent (POS-06)',
    query: sql`
      with ${MANUAL_DISCOUNTS}
      select p.id as approval_id, p.order_id
      from pos_discount_approvals p
      join orders o on o.id = p.order_id
      left join discounts d on d.order_id = p.order_id
      where o.location_id <> p.location_id
        or d.approved_by is distinct from p.approver_id
        or d.discount > ${allowedDiscount(sql`p.max_percent`)}
    `,
  },
  {
    name: 'state_change_times_follow_order',
    description:
      'within an order, state_changes.created_at does not go backwards in id order, and the first row is at placed_at (PLT-21)',
    query: sql`
      select order_id, id, created_at, previous_at, placed_at, n
      from (
        select s.order_id, s.id, s.created_at, o.placed_at,
          lag(s.created_at) over (partition by s.order_id order by s.id) as previous_at,
          row_number() over (partition by s.order_id order by s.id) as n
        from state_changes s
        join orders o on o.id = s.order_id
      ) t
      where extract(epoch from previous_at - created_at) > ${CLOCK_SKEW_SECONDS}
        or (n = 1 and abs(extract(epoch from created_at - placed_at)) > ${CLOCK_SKEW_SECONDS})
    `,
  },
  {
    name: 'pickup_expired_after_deadline',
    description:
      'a pickup_expired order has a pickup deadline and its expire_pickup row is at or after it (ORD-03)',
    query: sql`
      select o.id as order_id, o.pickup_expires_at, s.created_at as expired_at
      from orders o
      left join state_changes s
        on s.order_id = o.id and s.entity_type = 'order'
          and s.field = 'state' and s.event = 'expire_pickup'
      where o.state = 'pickup_expired'
        and (s.id is null or o.pickup_expires_at is null
          or s.created_at < o.pickup_expires_at - ${SKEW})
    `,
  },
  {
    name: 'return_qty_within_order_line',
    description:
      'the items of the authorized and received returns of an order line add up to at most the line quantity, and an item points at a line of its own return order (ORD-04)',
    query: sql`
      select i.order_item_id, l.order_id, l.qty as line_qty,
        sum(i.qty)::int as returned_qty
      from return_items i
      join return_authorizations r on r.id = i.return_authorization_id
      join order_items l on l.id = i.order_item_id
      where r.state in ('authorized', 'received')
      group by i.order_item_id, l.order_id, l.qty
      having sum(i.qty) > l.qty
      union all
      select i.order_item_id, l.order_id, l.qty, i.qty
      from return_items i
      join return_authorizations r on r.id = i.return_authorization_id
      join order_items l on l.id = i.order_item_id
      where l.order_id <> r.order_id
    `,
  },
  {
    name: 'returns_only_of_sold_orders',
    description:
      'every return belongs to an order that is in_delivery, completed or returned, at the location of the order (ORD-04)',
    query: sql`
      select r.id as return_id, r.order_id, o.state, r.location_id,
        o.location_id as order_location_id
      from return_authorizations r
      join orders o on o.id = r.order_id
      where o.state::text not in ('in_delivery', 'completed', 'returned')
        or r.location_id <> o.location_id
    `,
  },
  {
    name: 'return_movements_only_when_received',
    description:
      'movements with source_type return belong to a received return and are return or write_off; a received return costs the sum of its return batches (qty x unit cost), equal to its items costs; its write_off movements consume only batches its own return movements created; items of a return that is not received have no cost (ORD-04)',
    query: sql`
      select m.id as id, m.type::text as detail,
        'movement of a return that is not received' as problem
      from stock_movements m
      where m.source_type::text = 'return' and (
        m.type::text not in ('return', 'write_off')
        or not exists (
          select 1 from return_authorizations r
          where r.id = m.source_id and r.state = 'received'
            and r.location_id = m.location_id))
      union all
      select r.id, r.total_cost::text,
        'total_cost differs from the cost of the return batches'
      from return_authorizations r
      where r.state = 'received' and r.total_cost <> coalesce((
        select sum(b.qty_received * b.unit_cost)
        from stock_movements m
        join stock_batches b on b.movement_id = m.id
        where m.source_type::text = 'return' and m.source_id = r.id
          and m.type::text = 'return'), 0)
      union all
      select r.id, r.total_cost::text, 'total_cost differs from the item costs'
      from return_authorizations r
      where r.state = 'received' and r.total_cost <> coalesce((
        select sum(i.cost) from return_items i
        where i.return_authorization_id = r.id), 0)
      union all
      select m.id, m.type::text, 'write_off took a batch of another document'
      from stock_movements m
      join stock_batch_consumptions c on c.movement_id = m.id
      join stock_batches b on b.id = c.batch_id
      join stock_movements made on made.id = b.movement_id
      where m.source_type::text = 'return' and m.type::text = 'write_off'
        and (made.source_type::text <> 'return' or made.source_id <> m.source_id
          or made.type::text <> 'return')
      union all
      select i.id, r.state::text, 'item of a return that is not received has a cost'
      from return_items i
      join return_authorizations r on r.id = i.return_authorization_id
      where r.state <> 'received' and i.cost is not null
    `,
  },
  {
    name: 'returned_orders_fully_returned',
    description:
      'an order is returned exactly when the restock and write_off items of its received returns cover every line quantity (ORD-04)',
    query: sql`
      select order_id, state, covered
      from (
        select o.id as order_id, o.state::text as state,
          bool_and(coalesce(b.qty, 0) >= l.qty) as covered
        from orders o
        join order_items l on l.order_id = o.id
        left join (
          select i.order_item_id,
            sum(i.qty) filter (where i.decision <> 'not_returned') as qty
          from return_items i
          join return_authorizations r on r.id = i.return_authorization_id
          where r.state = 'received'
          group by i.order_item_id
        ) b on b.order_item_id = l.id
        where o.state::text in ('in_delivery', 'completed', 'returned')
        group by o.id, o.state
      ) t
      where (state = 'returned') <> covered
    `,
  },
  {
    name: 'refunds_within_payment',
    description:
      'a refund belongs to a completed payment of its own order and store, and the pending and completed refunds of a payment add up to at most its amount (PAY-03)',
    query: sql`
      select p.id as payment_id, p.order_id, p.amount, sum(r.amount) as refunded,
        'refunds exceed the payment' as problem
      from payments p
      join refunds r on r.payment_id = p.id and r.state::text in ('pending', 'completed')
      group by p.id, p.order_id, p.amount
      having sum(r.amount) > p.amount
      union all
      select r.payment_id, r.order_id, r.amount, r.amount,
        'refund does not match its payment or order'
      from refunds r
      join payments p on p.id = r.payment_id
      join orders o on o.id = r.order_id
      where r.state::text <> 'failed' and (
        p.order_id <> r.order_id or p.state::text <> 'completed'
        or o.location_id <> r.location_id or p.provider <> r.provider)
    `,
  },
  {
    name: 'order_refund_total_matches',
    description:
      'orders.refund_total equals the sum of the order completed refunds (PAY-03)',
    query: sql`
      select o.id as order_id, o.refund_total,
        coalesce(sum(r.amount) filter (where r.state::text = 'completed'), 0) as completed_refunds
      from orders o
      left join refunds r on r.order_id = o.id
      group by o.id
      having o.refund_total <> coalesce(sum(r.amount) filter (where r.state::text = 'completed'), 0)
    `,
  },
  {
    name: 'payment_state_matches_refunds',
    description:
      'payment_state is refunded when the completed refunds equal everything paid, partially_refunded while some of it is refunded and some is not (PAY-03). A refunded cancelled or expired order may hold a late payment on top: it is listed by GET /orders?refundDue=true',
    query: sql`
      select o.id as order_id, o.payment_state, o.payment_total, o.refund_total, o.total
      from orders o
      where (o.payment_state::text = 'refunded' and o.payment_total <> o.refund_total
          and not (o.payment_total > o.refund_total
            and o.state::text in ('cancelled', 'pickup_expired')))
        or (o.payment_state::text = 'partially_refunded'
          and (o.refund_total <= 0 or o.payment_total <= o.refund_total))
        or (o.payment_state::text = 'paid' and o.payment_total > 0
          and o.refund_total >= o.payment_total)
    `,
  },
  {
    name: 'return_refunds_within_returned_value',
    description:
      'the refunded sums of an order received returns add up to its pending and completed return refunds, and each return stays within its refund_value; every return refund points at a received return of the same order (PAY-03, PAY-06). Per order, not per return: the PAY-06 backfill spread refunds made under the old per-order limit over the returns in the order they were received',
    query: sql`
      select ra.order_id, ra.id as return_id, ra.refunded, ra.refund_value, null as refunds,
        'refunded exceeds the value of the return' as problem
      from return_authorizations ra
      where ra.refunded > ra.refund_value
      union all
      select o.order_id, null, o.refunded, null, coalesce(s.amount, 0),
        'the refunded sums of the returns do not match the return refunds of the order'
      from (
        select ra.order_id, sum(ra.refunded) as refunded
        from return_authorizations ra
        group by ra.order_id
      ) o
      left join (
        select r.order_id, sum(r.amount) as amount
        from refunds r
        where r.reason::text = 'return' and r.state::text in ('pending', 'completed')
        group by r.order_id
      ) s on s.order_id = o.order_id
      where o.refunded <> coalesce(s.amount, 0)
      union all
      select r.order_id, r.return_authorization_id, r.amount, null, null, 'return refund of a return that is not received or is foreign'
      from refunds r
      left join return_authorizations ra on ra.id = r.return_authorization_id
      where r.reason::text = 'return' and r.state::text <> 'failed'
        and (ra.id is null or ra.order_id <> r.order_id or ra.state <> 'received')
    `,
  },
  {
    name: 'return_values_add_up',
    description:
      'the refund_value of an order received returns add up to the value of the goods in them: pieces x line total, order-level adjustments shared in proportion, rounded down once, as returnedValue computes it (PAY-06)',
    query: sql`
      select o.id as order_id, o.shares, v.value, 'refund values do not add up to the returned value' as problem
      from (
        select ra.order_id as id, sum(ra.refund_value) as shares
        from return_authorizations ra
        where ra.state = 'received'
        group by ra.order_id
      ) o
      cross join lateral (
        select
          case when t.lines_total > 0 and t.lines_total + t.shared > 0
            then t.fraction * (t.lines_total + t.shared) / t.lines_total
            else 0 end as value
        from (
          select coalesce(sum(l.total), 0) as lines_total,
            coalesce(sum(l.total::numeric * coalesce(q.qty, 0) / l.qty), 0) as fraction,
            coalesce((
              select sum(a.amount) from order_adjustments a
              where a.order_id = o.id and a.order_item_id is null
                and a.shipment_id is null), 0) as shared
          from order_items l
          left join (
            select i.order_item_id, sum(i.qty) as qty
            from return_items i
            join return_authorizations ra on ra.id = i.return_authorization_id
            where ra.state = 'received' and ra.order_id = o.id
            group by i.order_item_id
          ) q on q.order_item_id = l.id
          where l.order_id = o.id
        ) t
      ) v
      where o.shares <> floor(v.value + 0.0001)
    `,
  },
  {
    name: 'pos_refunds_have_cash_operation',
    description:
      'a completed refund of a counter payment (pos_cash / pos_card) has exactly one refund operation with the same amount, cash rounding and method, in a shift of the order store, and every refund operation points at such a refund (PAY-03, POS-07)',
    query: sql`
      select r.id as refund_id, r.order_id, 'operations: ' || (
        select count(*) from cash_operations c where c.refund_id = r.id
      ) as problem
      from refunds r
      join payments p on p.id = r.payment_id
      where r.state::text = 'completed' and p.method in ('pos_cash', 'pos_card')
        and (select count(*) from cash_operations c where c.refund_id = r.id) <> 1
      union all
      select c.refund_id, c.order_id, 'operation does not match its refund'
      from cash_operations c
      left join refunds r on r.id = c.refund_id
      left join payments p on p.id = r.payment_id
      left join cash_shifts s on s.id = c.shift_id
      where c.kind::text = 'refund' and (
        r.id is null
        or r.state::text <> 'completed'
        or p.method not in ('pos_cash', 'pos_card')
        or c.amount <> r.amount
        or c.cash_rounding <> r.cash_rounding
        or c.order_id <> r.order_id
        or c.method::text <> case p.method::text
          when 'pos_cash' then 'cash' else 'card' end
        or s.location_id <> r.location_id
      )
    `,
  },
  {
    name: 'courier_slot_holds_delivery',
    description:
      'a courier order with a booked slot is dispatched before the slot ends and, once completed, delivered inside the slot (FUL-03)',
    query: sql`
      select o.id as order_id, o.state, sh.slot_start, sh.slot_end,
        d.created_at as dispatched_at, c.created_at as completed_at
      from orders o
      join shipments sh on sh.order_id = o.id
      left join state_changes d
        on d.order_id = o.id and d.entity_type = 'order'
          and d.field = 'state' and d.event = 'dispatch'
      left join state_changes c
        on c.order_id = o.id and c.entity_type = 'order'
          and c.field = 'state' and c.event = 'complete'
      where sh.method = 'courier' and sh.slot_start is not null
        and o.state in ('in_delivery', 'completed')
        and (d.id is null
          or d.created_at > sh.slot_end + ${SKEW}
          or (o.state = 'completed' and (c.id is null
            or c.created_at < sh.slot_start - ${SKEW}
            or c.created_at > sh.slot_end + ${SKEW})))
    `,
  },
  {
    name: 'fiscal_shift_documents_complete',
    description:
      'in a cash shift with a fiscal shift_open: every cash operation has exactly one document of its kind (payment: sale, refund: return, cash in / out) with its amount and, for a receipt, its method and cash rounding; a closed shift has exactly one shift_close and an open one none; shift_open has the lowest seq and shift_close the highest; the same for every online shift (FSC-01, FSC-02)',
    query: sql`
      select c.shift_id, c.id as cash_operation_id,
        'operation documents: ' || (
          select count(*) from fiscal_documents d where d.cash_operation_id = c.id
        ) as problem
      from cash_operations c
      where exists (
          select 1 from fiscal_documents o
          where o.cash_shift_id = c.shift_id and o.kind = 'shift_open')
        and (select count(*) from fiscal_documents d where d.cash_operation_id = c.id) <> 1
      union all
      select d.cash_shift_id, d.cash_operation_id,
        'document does not match its operation'
      from fiscal_documents d
      join cash_operations c on c.id = d.cash_operation_id
      where d.cash_shift_id <> c.shift_id
        or d.kind::text <> case c.kind::text
          when 'payment' then 'sale'
          when 'refund' then 'return'
          else c.kind::text end
        or d.amount <> c.amount
        or d.cash_rounding <> c.cash_rounding
        or (d.kind in ('sale', 'return') and d.method::text <> c.method::text)
      union all
      select s.id, null::uuid,
        'shift_close documents: ' || (
          select count(*) from fiscal_documents d
          where d.cash_shift_id = s.id and d.kind = 'shift_close')
      from cash_shifts s
      where exists (
          select 1 from fiscal_documents o
          where o.cash_shift_id = s.id and o.kind = 'shift_open')
        and (select count(*) from fiscal_documents d
          where d.cash_shift_id = s.id and d.kind = 'shift_close')
          <> case when s.closed_at is null then 0 else 1 end
      union all
      select s.id, null::uuid, 'shift_open is not first or shift_close is not last'
      from cash_shifts s
      where exists (
          select 1 from fiscal_documents o
          where o.cash_shift_id = s.id and o.kind = 'shift_open')
        and (
          exists (
            select 1 from fiscal_documents d, fiscal_documents o
            where d.cash_shift_id = s.id and o.cash_shift_id = s.id
              and o.kind = 'shift_open' and d.kind <> 'shift_open' and d.seq < o.seq)
          or exists (
            select 1 from fiscal_documents d, fiscal_documents z
            where d.cash_shift_id = s.id and z.cash_shift_id = s.id
              and z.kind = 'shift_close' and d.kind <> 'shift_close' and d.seq > z.seq))
      union all
      select s.id, null::uuid,
        'online shift_open documents: ' || (
          select count(*) from fiscal_documents d
          where d.online_shift_id = s.id and d.kind = 'shift_open')
      from fiscal_online_shifts s
      where (select count(*) from fiscal_documents d
        where d.online_shift_id = s.id and d.kind = 'shift_open') <> 1
      union all
      select s.id, null::uuid,
        'online shift_close documents: ' || (
          select count(*) from fiscal_documents d
          where d.online_shift_id = s.id and d.kind = 'shift_close')
      from fiscal_online_shifts s
      where (select count(*) from fiscal_documents d
        where d.online_shift_id = s.id and d.kind = 'shift_close')
        <> case when s.closed_at is null then 0 else 1 end
      union all
      select s.id, null::uuid, 'online shift_open is not first or shift_close is not last'
      from fiscal_online_shifts s
      where exists (
          select 1 from fiscal_documents d, fiscal_documents o
          where d.online_shift_id = s.id and o.online_shift_id = s.id
            and o.kind = 'shift_open' and d.kind <> 'shift_open' and d.seq < o.seq)
        or exists (
          select 1 from fiscal_documents d, fiscal_documents z
          where d.online_shift_id = s.id and z.online_shift_id = s.id
            and z.kind = 'shift_close' and d.kind <> 'shift_close' and d.seq > z.seq)
    `,
  },
  {
    name: 'fiscal_documents_same_store',
    description:
      'a fiscal document belongs to the store of its cash shift; an online receipt to the store of its order, an online shift document to none (FSC-01, FSC-02)',
    query: sql`
      select d.id as document_id, d.location_id, s.location_id as shift_location_id
      from fiscal_documents d
      join cash_shifts s on s.id = d.cash_shift_id
      where d.location_id <> s.location_id
      union all
      select d.id, d.location_id, o.location_id
      from fiscal_documents d
      join orders o on o.id = d.order_id
      where d.register = 'online' and d.location_id is distinct from o.location_id
      union all
      select d.id, d.location_id, null::uuid
      from fiscal_documents d
      where d.register = 'online' and d.order_id is null
        and d.location_id is not null
    `,
  },
  {
    name: 'fiscal_shift_registered_in_order',
    description:
      'within a cash shift or an online shift, no document is registered before its shift_open or after its shift_close (FSC-01, FSC-02)',
    query: sql`
      select d.id as document_id, d.kind, d.registered_at,
        o.registered_at as opened_at, c.registered_at as closed_at
      from fiscal_documents d
      join fiscal_documents o
        on o.cash_shift_id = d.cash_shift_id and o.kind = 'shift_open'
      left join fiscal_documents c
        on c.cash_shift_id = d.cash_shift_id and c.kind = 'shift_close'
      where d.state = 'registered'
        and d.kind <> 'shift_open'
        and (
          o.registered_at is null
          or d.registered_at < o.registered_at
          or (d.kind <> 'shift_close' and c.registered_at < d.registered_at)
        )
      union all
      select d.id, d.kind, d.registered_at,
        o.registered_at, c.registered_at
      from fiscal_documents d
      join fiscal_documents o
        on o.online_shift_id = d.online_shift_id and o.kind = 'shift_open'
      left join fiscal_documents c
        on c.online_shift_id = d.online_shift_id and c.kind = 'shift_close'
      where d.state = 'registered'
        and d.kind <> 'shift_open'
        and (
          o.registered_at is null
          or d.registered_at < o.registered_at
          or (d.kind <> 'shift_close' and c.registered_at < d.registered_at)
        )
    `,
  },
  {
    name: 'fiscal_receipt_lines_add_up',
    description:
      'the line amounts of a sale or return document, counter or online, add up to its amount (FSC-01, FSC-02)',
    query: sql`
      select d.id as document_id, d.amount, t.lines_total
      from fiscal_documents d
      cross join lateral (
        select coalesce(sum((l.line ->> 'amount')::bigint), 0) as lines_total
        from jsonb_array_elements(coalesce(d.payload -> 'lines', '[]'::jsonb)) as l(line)
      ) t
      where d.kind in ('sale', 'return') and t.lines_total <> d.amount
    `,
  },
  {
    name: 'fiscal_return_related_sale',
    description:
      'the related document of a return, counter or online, is the sale document of the same payment, and null when that payment has none (FSC-01, FSC-02)',
    query: sql`
      select d.id as document_id, d.related_document_id
      from fiscal_documents d
      where d.kind = 'return'
        and d.related_document_id is distinct from (
          select s.id from fiscal_documents s
          where s.kind = 'sale' and s.payment_id = d.payment_id)
    `,
  },
  {
    name: 'fiscal_online_one_open_shift',
    description:
      'at most one online fiscal shift is open: receipts and the close meet on it (FSC-02)',
    query: sql`
      select count(*) as open_shifts
      from fiscal_online_shifts
      where closed_at is null
      having count(*) > 1
    `,
  },
  {
    name: 'fiscal_online_receipt_matches_money',
    description:
      'every online sale belongs to a completed payment of a provider (not the counter) and has its amount, every online return to a completed refund of that payment with its amount (FSC-02)',
    query: sql`
      select d.id as document_id, d.kind::text as kind, d.amount
      from fiscal_documents d
      where d.register = 'online' and d.kind = 'sale'
        and not exists (
          select 1 from payments p
          where p.id = d.payment_id and p.state = 'completed'
            and p.provider <> 'pos' and p.amount = d.amount)
      union all
      select d.id, d.kind::text, d.amount
      from fiscal_documents d
      where d.register = 'online' and d.kind = 'return'
        and not exists (
          select 1 from refunds r
          where r.id = d.refund_id and r.payment_id = d.payment_id
            and r.state = 'completed' and r.provider <> 'pos'
            and r.amount = d.amount)
    `,
  },
  {
    name: 'content_waiting_revision_is_last',
    description:
      'a content page has at most one revision that waits for its time, and nothing published after it that it would replace (CNT-01)',
    query: sql`
      select r.page_id, r.number, r.publish_at
      from content_revisions r
      where r.withdrawn_at is null and r.publish_at > now()
        and exists (
          select 1 from content_revisions later
          where later.page_id = r.page_id and later.number > r.number
            and later.withdrawn_at is null)
    `,
  },
  {
    name: 'content_photos_exist',
    description:
      'every photo named in the draft or a revision of a content page belongs to that page (CNT-01)',
    query: sql`
      select distinct used.page_id, used.place, used.media_id
      from (
        select version.page_id, version.place,
          jsonb_path_query(version.content, field.path) #>> '{}' as media_id
        from (
          select id as page_id, 'draft' as place, draft as content
          from content_pages
          union all
          select page_id, 'revision ' || number, content
          from content_revisions
        ) version
        cross join (
          values ('$.**.mediaId'::jsonpath), ('$.**.coverId'::jsonpath)
        ) field (path)
      ) used
      where used.media_id is not null and not exists (
        select 1 from content_media m
        where m.id::text = used.media_id and m.page_id = used.page_id)
    `,
  },
  {
    name: 'holiday_links_are_articles',
    description: 'a holiday leads to an article, not to a page (CNT-05)',
    query: sql`
      select h.id as holiday_id, p.id as page_id, p.kind
      from holidays h join content_pages p on p.id = h.article_id
      where p.kind <> 'article'
    `,
  },
  {
    name: 'content_topics_match_kind',
    description:
      'the rubric of an article is a rubric, its tags are tags, and only articles have tags, categories and products (CNT-04)',
    query: sql`
      select p.id as page_id, 'rubric' as link, t.id as target_id
      from content_pages p join content_topics t on t.id = p.rubric_id
      where t.kind <> 'rubric'
      union all
      select l.page_id, 'tag', t.id
      from content_page_tags l join content_topics t on t.id = l.topic_id
      where t.kind <> 'tag'
      union all
      select l.page_id, l.link, l.target_id
      from (
        select page_id, 'tag' as link, topic_id as target_id
        from content_page_tags
        union all
        select page_id, 'category', taxon_id from content_page_taxons
        union all
        select page_id, 'product', product_id from content_page_products
      ) l
      join content_pages p on p.id = l.page_id
      where p.kind <> 'article'
    `,
  },
  {
    name: 'live_articles_are_complete',
    description:
      'every published version of an article has a summary and a cover (CNT-04), of news a summary (CNT-06)',
    query: sql`
      select r.page_id, r.number
      from content_revisions r
      join content_pages p on p.id = r.page_id and p.kind <> 'page'
      cross join lateral (
        select r.content->'base' as version
        union all
        select value from jsonb_each(r.content->'translations')
      ) v
      where coalesce(btrim(v.version->>'summary'), '') = ''
        or (p.kind = 'article' and v.version->>'coverId' is null)
    `,
  },
];

export type InvariantResult = DataCheckResult;

const ANALYTICS_CHECK_NAMES: ReadonlySet<string> = new Set(
  ANALYTICS_CHECKS.map((check) => check.name),
);

/** Thrown to roll back the transaction that refreshed the views for the analytics checks. */
class RollbackRefresh extends Error {}

/**
 * Runs the analytics checks on freshly refreshed views without leaving a
 * trace: the views are refreshed (plain `REFRESH`, the transaction is
 * private) inside a transaction that is rolled back. Given a `Transaction`
 * this is a savepoint.
 */
async function checkAnalytics(
  db: Database | Transaction,
  checks: readonly Invariant[],
): Promise<InvariantResult[]> {
  let results: InvariantResult[] = [];
  try {
    await db.transaction(async (tx) => {
      for (const view of ANALYTICS_VIEWS) {
        await tx.refreshMaterializedView(view);
      }
      results = await runDataChecks(tx, checks);
      throw new RollbackRefresh();
    });
  } catch (err) {
    if (!(err instanceof RollbackRefresh)) throw err;
  }
  return results;
}

/** Runs every invariant; read-only. Returns each with its violation count and up to five sample rows. */
export async function checkInvariants(
  db: Database | Transaction,
  invariants: readonly Invariant[] = INVARIANTS,
): Promise<InvariantResult[]> {
  const analytics = invariants.filter((i) => ANALYTICS_CHECK_NAMES.has(i.name));
  if (!analytics.length) return runDataChecks(db, invariants);
  const results = new Map<string, InvariantResult>();
  const plain = invariants.filter((i) => !ANALYTICS_CHECK_NAMES.has(i.name));
  for (const result of await runDataChecks(db, plain)) {
    results.set(result.name, result);
  }
  for (const result of await checkAnalytics(db, analytics)) {
    results.set(result.name, result);
  }
  return invariants.map((i) => results.get(i.name)!);
}
