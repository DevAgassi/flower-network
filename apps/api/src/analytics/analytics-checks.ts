import { sql } from 'drizzle-orm';
import type { DataCheck } from '../database/data-checks.js';

/**
 * Checks of the analytics views against the documents they summarise
 * (docs/modules/analytics/). They read the views as they are: `db:verify`
 * (seed/invariants.ts) refreshes the views inside a transaction it rolls
 * back first, so the checks never write. Each query selects the rows that
 * differ; a side that is missing counts as zero (a full join), so an order
 * without lines, which has a sales row but no variant row, is not a
 * difference. The real-time rollup check holds when the outbox is drained: a
 * waiting `orders.sale-posted` message counts as a difference until consumed.
 */
export const ANALYTICS_CHECKS: readonly DataCheck[] = [
  {
    name: 'analytics_sales_match_orders',
    description:
      'per location, the orders, goods revenue, shipping revenue and cost of mv_daily_location_sales equal those of the orders that have a sale movement (cost: the sum of their order_items.cost)',
    query: sql`
      select coalesce(v.location_id, o.location_id) as location_id,
        v.orders_count, o.orders_count as expected_orders_count,
        v.goods_revenue, o.goods_revenue as expected_goods_revenue,
        v.shipping_revenue, o.shipping_revenue as expected_shipping_revenue,
        v.cost, o.cost as expected_cost
      from (
        select location_id, sum(orders_count)::bigint as orders_count,
          sum(goods_revenue)::bigint as goods_revenue,
          sum(shipping_revenue)::bigint as shipping_revenue,
          sum(cost)::bigint as cost
        from mv_daily_location_sales group by location_id
      ) v
      full join (
        select o.location_id, count(*)::bigint as orders_count,
          sum(o.item_total + o.adjustment_total)::bigint as goods_revenue,
          sum(o.shipment_total)::bigint as shipping_revenue,
          coalesce(sum(l.cost), 0)::bigint as cost
        from orders o
        left join (
          select order_id, sum(cost) as cost from order_items group by order_id
        ) l on l.order_id = o.id
        where exists (
          select 1 from stock_movements m
          where m.source_type = 'order' and m.source_id = o.id
            and m.type in ('sale_online', 'sale_pos'))
        group by o.location_id
      ) o on o.location_id = v.location_id
      where (coalesce(v.orders_count, 0), coalesce(v.goods_revenue, 0),
          coalesce(v.shipping_revenue, 0), coalesce(v.cost, 0))
        is distinct from (coalesce(o.orders_count, 0), coalesce(o.goods_revenue, 0),
          coalesce(o.shipping_revenue, 0), coalesce(o.cost, 0))
    `,
  },
  {
    name: 'analytics_realtime_sales_match_views',
    description:
      'per business day, location and channel, the buckets of realtime_location_sales grouped by the network time zone equal mv_daily_location_sales (holds when the outbox is drained: a waiting orders.sale-posted message is a difference until consumed)',
    query: sql`
      select coalesce(d.business_date, v.business_date) as business_date,
        coalesce(d.location_id, v.location_id) as location_id,
        coalesce(d.channel, v.channel) as channel,
        d.orders_count, v.orders_count as expected_orders_count,
        d.items_qty, v.items_qty as expected_items_qty,
        d.goods_revenue, v.goods_revenue as expected_goods_revenue,
        d.shipping_revenue, v.shipping_revenue as expected_shipping_revenue,
        d.cost, v.cost as expected_cost
      from (
        select (r.bucket_start at time zone s.time_zone)::date as business_date,
          r.location_id, r.channel,
          sum(r.orders_count)::bigint as orders_count, sum(r.items_qty)::bigint as items_qty,
          sum(r.goods_revenue)::bigint as goods_revenue,
          sum(r.shipping_revenue)::bigint as shipping_revenue, sum(r.cost)::bigint as cost
        from realtime_location_sales r cross join settings s
        where s.singleton
        group by 1, 2, 3
      ) d
      full join mv_daily_location_sales v
        on v.business_date = d.business_date and v.location_id = d.location_id and v.channel = d.channel
      where (coalesce(d.orders_count, 0), coalesce(d.items_qty, 0), coalesce(d.goods_revenue, 0),
          coalesce(d.shipping_revenue, 0), coalesce(d.cost, 0))
        is distinct from (coalesce(v.orders_count, 0), coalesce(v.items_qty, 0),
          coalesce(v.goods_revenue, 0), coalesce(v.shipping_revenue, 0), coalesce(v.cost, 0))
    `,
  },
  {
    name: 'analytics_variant_sales_match_location_sales',
    description:
      'per business day and location, the quantity and cost of mv_daily_variant_sales equal items_qty and cost of mv_daily_location_sales (summed over channels)',
    query: sql`
      select coalesce(v.business_date, s.business_date) as business_date,
        coalesce(v.location_id, s.location_id) as location_id,
        v.qty, s.qty as expected_qty, v.cost, s.cost as expected_cost
      from (
        select business_date, location_id, sum(qty)::bigint as qty,
          sum(cost)::bigint as cost
        from mv_daily_variant_sales group by business_date, location_id
      ) v
      full join (
        select business_date, location_id, sum(items_qty)::bigint as qty,
          sum(cost)::bigint as cost
        from mv_daily_location_sales group by business_date, location_id
      ) s on s.business_date = v.business_date and s.location_id = v.location_id
      where (coalesce(v.qty, 0), coalesce(v.cost, 0))
        is distinct from (coalesce(s.qty, 0), coalesce(s.cost, 0))
    `,
  },
  {
    name: 'analytics_returns_match_documents',
    description:
      'per location, the count, refund value and cost of mv_daily_location_returns equal those of the received return authorizations',
    query: sql`
      select coalesce(v.location_id, r.location_id) as location_id,
        v.returns_count, r.returns_count as expected_returns_count,
        v.returned_value, r.returned_value as expected_returned_value,
        v.returned_cost, r.returned_cost as expected_returned_cost
      from (
        select location_id, sum(returns_count)::bigint as returns_count,
          sum(returned_value)::bigint as returned_value,
          sum(returned_cost)::bigint as returned_cost
        from mv_daily_location_returns group by location_id
      ) v
      full join (
        select location_id, count(*)::bigint as returns_count,
          sum(refund_value)::bigint as returned_value,
          sum(total_cost)::bigint as returned_cost
        from return_authorizations where state = 'received'
        group by location_id
      ) r on r.location_id = v.location_id
      where (coalesce(v.returns_count, 0), coalesce(v.returned_value, 0),
          coalesce(v.returned_cost, 0))
        is distinct from (coalesce(r.returns_count, 0), coalesce(r.returned_value, 0),
          coalesce(r.returned_cost, 0))
    `,
  },
  {
    name: 'analytics_waste_matches_documents',
    description:
      'per location and reason, the quantity and cost of mv_daily_location_waste equal those of the documents: posted write-offs (their reasons), received returns written off (returned: cost of the lines, quantity of the write_off movements), received transfers with a loss (transfer_loss, at the receiver), posted stock counts with a shortage (count_shortage)',
    query: sql`
      select coalesce(v.location_id, d.location_id) as location_id,
        coalesce(v.reason, d.reason) as reason,
        v.qty, d.qty as expected_qty, v.cost, d.cost as expected_cost
      from (
        select location_id, reason, sum(qty)::bigint as qty,
          sum(cost)::bigint as cost
        from mv_daily_location_waste group by location_id, reason
      ) v
      full join (
        select location_id, reason, sum(qty)::bigint as qty,
          sum(cost)::bigint as cost
        from (
          select w.location_id, i.reason::text as reason, i.qty, i.cost
          from write_offs w
          join write_off_items i on i.write_off_id = w.id
          where w.status = 'posted'
          union all
          -- A returned made-to-order kit is written off piece by piece (its
          -- components): the cost is the line's, the quantity that of the
          -- return's write_off movements.
          select r.location_id, 'returned', 0, i.cost
          from return_authorizations r
          join return_items i on i.return_authorization_id = r.id
          where r.state = 'received' and i.decision = 'write_off'
          union all
          select r.location_id, 'returned', -m.qty, 0
          from return_authorizations r
          join stock_movements m
            on m.source_type = 'return' and m.source_id = r.id
            and m.type = 'write_off'
          where r.state = 'received'
          union all
          select t.to_location_id, 'transfer_loss',
            i.qty_sent - i.qty_received, i.loss_cost
          from stock_transfers t
          join stock_transfer_items i on i.transfer_id = t.id
          where t.status in ('received', 'closed')
            and i.qty_sent - i.qty_received > 0
          union all
          select c.location_id, 'count_shortage',
            i.expected_qty - i.counted_qty, i.cost
          from stock_counts c
          join stock_count_items i on i.count_id = c.id
          where c.status = 'posted' and i.counted_qty < i.expected_qty
        ) lines
        group by location_id, reason
      ) d on d.location_id = v.location_id and d.reason = v.reason
      where (coalesce(v.qty, 0), coalesce(v.cost, 0))
        is distinct from (coalesce(d.qty, 0), coalesce(d.cost, 0))
    `,
  },
];
