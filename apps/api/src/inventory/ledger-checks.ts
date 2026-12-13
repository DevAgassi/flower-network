import { sql } from 'drizzle-orm';
import type { DataCheck } from '../database/data-checks.js';

/**
 * Checks of the stock ledger and its caches, over the inventory tables only
 * (docs/modules/inventory/ledger.md#reconciliation). The nightly
 * `LedgerReconciliation` runs them in production; `db:verify` runs them
 * with the rest of the invariants. A name is a metric label value: keep the
 * set small and the names stable.
 */
export const LEDGER_CHECKS = [
  {
    name: 'stock_equals_ledger',
    description:
      'location_stocks.physical_qty equals the sum of its movements, and every key with movements has a stock row',
    query: sql`
      select coalesce(s.location_id, m.location_id) as location_id,
        coalesce(s.variant_id, m.variant_id) as variant_id,
        s.physical_qty, m.ledger_qty
      from location_stocks s
      full join (
        select location_id, variant_id, sum(qty)::int as ledger_qty
        from stock_movements group by location_id, variant_id
      ) m on m.location_id = s.location_id and m.variant_id = s.variant_id
      where coalesce(s.physical_qty, -1) <> coalesce(m.ledger_qty, 0)
    `,
  },
  {
    name: 'qty_after_chain',
    description:
      'each movement qty_after equals the previous qty_after of its key (in id order) plus its qty',
    query: sql`
      select id, location_id, variant_id, type, qty, qty_after, previous_after
      from (
        select id, location_id, variant_id, type, qty, qty_after,
          lag(qty_after, 1, 0) over (
            partition by location_id, variant_id order by id
          ) as previous_after
        from stock_movements
      ) m
      where qty_after <> previous_after + qty
    `,
  },
  {
    name: 'batches_equal_stock',
    description: 'open batches of a key add up to its physical_qty',
    query: sql`
      select s.location_id, s.variant_id, s.physical_qty,
        coalesce(b.open_qty, 0) as open_qty
      from location_stocks s
      left join (
        select location_id, variant_id, sum(qty_remaining)::int as open_qty
        from stock_batches group by location_id, variant_id
      ) b on b.location_id = s.location_id and b.variant_id = s.variant_id
      where s.physical_qty <> coalesce(b.open_qty, 0)
    `,
  },
  {
    name: 'batch_remaining_equals_consumptions',
    description:
      'qty_remaining of a batch equals qty_received minus its consumptions',
    query: sql`
      select b.id, b.qty_received, b.qty_remaining,
        coalesce(c.consumed, 0) as consumed
      from stock_batches b
      left join (
        select batch_id, sum(qty)::int as consumed
        from stock_batch_consumptions group by batch_id
      ) c on c.batch_id = b.id
      where b.qty_remaining <> b.qty_received - coalesce(c.consumed, 0)
    `,
  },
  {
    name: 'movements_match_batches',
    description:
      'an adding movement creates exactly one batch of its qty and consumes nothing; a removing one creates no batch and consumes exactly its qty',
    query: sql`
      select m.id, m.type, m.qty, b.qty_received, c.consumed
      from stock_movements m
      left join stock_batches b on b.movement_id = m.id
      left join (
        select movement_id, sum(qty)::int as consumed
        from stock_batch_consumptions group by movement_id
      ) c on c.movement_id = m.id
      where (m.qty > 0 and (b.qty_received is distinct from m.qty or c.consumed is not null))
         or (m.qty < 0 and (b.id is not null or c.consumed is distinct from -m.qty))
    `,
  },
  {
    name: 'batch_location_matches_movement',
    description:
      'a batch and its consumptions belong to the location and variant of their movements',
    query: sql`
      select b.id as batch_id, m.id as movement_id, 'created' as link
      from stock_batches b join stock_movements m on m.id = b.movement_id
      where m.location_id <> b.location_id or m.variant_id <> b.variant_id
      union all
      select b.id, m.id, 'consumed'
      from stock_batch_consumptions c
      join stock_batches b on b.id = c.batch_id
      join stock_movements m on m.id = c.movement_id
      where m.location_id <> b.location_id or m.variant_id <> b.variant_id
    `,
  },
  {
    name: 'reserved_qty_matches_reservations',
    description:
      'location_stocks.reserved_qty equals the sum of the active reservations of its key',
    query: sql`
      select coalesce(s.location_id, r.location_id) as location_id,
        coalesce(s.variant_id, r.variant_id) as variant_id,
        s.reserved_qty, r.reserved_sum
      from location_stocks s
      full join (
        select location_id, variant_id, sum(qty)::int as reserved_sum
        from stock_reservations where state = 'active'
        group by location_id, variant_id
      ) r on r.location_id = s.location_id and r.variant_id = s.variant_id
      where coalesce(s.reserved_qty, -1) <> coalesce(r.reserved_sum, 0)
    `,
  },
] as const satisfies readonly DataCheck[];

export type LedgerCheckName = (typeof LEDGER_CHECKS)[number]['name'];
