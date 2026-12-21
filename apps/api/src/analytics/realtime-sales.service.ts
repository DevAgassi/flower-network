import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { type SQL, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  ORDER_SALE_POSTED_TOPIC,
  type OrderSalePostedPayload,
} from '../orders/order-events.js';
import { realtimeLocationSales } from './analytics.schema.js';

/** Permanent: the outbox inbox is keyed by it. */
export const REALTIME_SALES_CONSUMER = 'analytics.realtime-sales';

/** Rows per INSERT when the rollup is rebuilt. */
const REBUILD_CHUNK = 1000;

/**
 * The bucket of a timestamp: 15 minutes, aligned to UTC midnight. Every
 * current UTC offset is a multiple of 15 minutes, so a bucket lies within
 * one local day in any network time zone.
 */
export function salesBucket(at: SQL): SQL {
  return sql`date_bin('15 minutes', ${at}, timestamptz '2000-01-01 00:00:00+00')`;
}

/** One rollup row as `rebuildFromDocuments` computes it. */
interface RebuiltRow extends Record<string, unknown> {
  bucket_start: string;
  location_id: string;
  channel: 'online' | 'pos';
  orders_count: number;
  items_qty: string;
  goods_revenue: string;
  shipping_revenue: string;
  cost: string;
}

/**
 * The real-time sales rollup (ANL-02): `realtime_location_sales`, one row per
 * 15-minute bucket, location and channel. `orders.sale-posted` adds one sold
 * order to its bucket by an atomic increment; the inbox record commits in the
 * same transaction, so a redelivered message is skipped and never counted
 * twice. The figures equal those of `mv_daily_location_sales` once the views
 * are refreshed and the outbox is drained.
 */
@Injectable()
export class RealtimeSales {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @OnOutboxMessage(ORDER_SALE_POSTED_TOPIC, {
    consumer: REALTIME_SALES_CONSUMER,
  })
  async handle(
    payload: OrderSalePostedPayload,
    ctx: OutboxHandlerContext<Transaction>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await ctx.processInTransaction(tx, () => this.add(tx, payload));
    });
  }

  /**
   * Adds one sold order to its bucket. An upsert: the first sale of a bucket
   * inserts the row, the others increment it under the row lock, so
   * concurrent messages of one bucket serialize and none is lost.
   */
  async add(tx: Transaction, sale: OrderSalePostedPayload): Promise<void> {
    const t = realtimeLocationSales;
    await tx
      .insert(t)
      .values({
        bucketStart: salesBucket(sql`${sale.postedAt}::timestamptz`),
        locationId: sale.locationId,
        channel: sale.channel,
        ordersCount: 1,
        itemsQty: BigInt(sale.itemsQty),
        goodsRevenue: BigInt(sale.goodsRevenue),
        shippingRevenue: BigInt(sale.shippingRevenue),
        cost: BigInt(sale.cost),
      })
      .onConflictDoUpdate({
        target: [t.bucketStart, t.locationId, t.channel],
        set: {
          ordersCount: sql`${t.ordersCount} + excluded.orders_count`,
          itemsQty: sql`${t.itemsQty} + excluded.items_qty`,
          goodsRevenue: sql`${t.goodsRevenue} + excluded.goods_revenue`,
          shippingRevenue: sql`${t.shippingRevenue} + excluded.shipping_revenue`,
          cost: sql`${t.cost} + excluded.cost`,
        },
      });
  }

  /**
   * Replaces the rollup with what the documents say: every order with a sale
   * movement, in the bucket of its first one, the grouping and the figures
   * of `mv_daily_location_sales`. For the seed only, which writes a backdated
   * history on an empty database with no outbox: with live traffic a sale
   * whose message is still waiting would be counted again when it arrives.
   * Reads other modules' tables, the documented exception of analytics.
   * Returns the number of rows written.
   */
  async rebuildFromDocuments(tx: Transaction): Promise<number> {
    const result = await tx.execute<RebuiltRow>(sql`
      with "posted" as (
        select m."source_id" as "order_id", min(m."created_at") as "posted_at"
        from "stock_movements" m
        where m."type" in ('sale_online', 'sale_pos') and m."source_type" = 'order'
        group by m."source_id"
      ),
      "lines" as (
        select i."order_id", sum(i."qty") as "qty", sum(i."cost") as "cost"
        from "order_items" i
        group by i."order_id"
      )
      select
        to_json(${salesBucket(sql`p."posted_at"`)}) #>> '{}' as "bucket_start",
        o."location_id",
        o."channel",
        count(*)::integer as "orders_count",
        coalesce(sum(l."qty"), 0)::text as "items_qty",
        sum(o."item_total" + o."adjustment_total")::text as "goods_revenue",
        sum(o."shipment_total")::text as "shipping_revenue",
        coalesce(sum(l."cost"), 0)::text as "cost"
      from "posted" p
      join "orders" o on o."id" = p."order_id"
      left join "lines" l on l."order_id" = o."id"
      group by 1, 2, 3
    `);
    await tx.delete(realtimeLocationSales);
    const rows = result.rows;
    for (let i = 0; i < rows.length; i += REBUILD_CHUNK) {
      await tx.insert(realtimeLocationSales).values(
        rows.slice(i, i + REBUILD_CHUNK).map((r) => ({
          bucketStart: new Date(r.bucket_start),
          locationId: r.location_id,
          channel: r.channel,
          ordersCount: r.orders_count,
          itemsQty: BigInt(r.items_qty),
          goodsRevenue: BigInt(r.goods_revenue),
          shippingRevenue: BigInt(r.shipping_revenue),
          cost: BigInt(r.cost),
        })),
      );
    }
    return rows.length;
  }
}
