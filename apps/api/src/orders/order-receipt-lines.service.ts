import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import type { ReceiptLineSource } from '../fiscal/receipt-lines.js';
import {
  orderAdjustments,
  orderItems,
  orders,
  returnAuthorizations,
  returnItems,
} from './orders.schema.js';

export interface ReceiptLineSources {
  orderNumber: string;
  /** The order's store (FSC-02: an online receipt is listed under it). */
  locationId: string;
  sources: ReceiptLineSource[];
}

/**
 * What the lines of a fiscal receipt are made of (FSC-01): the goods and the
 * delivery of an order, or the returned pieces of a return authorization,
 * each with what it cost the customer as an exact fraction. The fiscal
 * module shares the receipt amount over them (`allocateReceiptLines`); this
 * service only reads, in the caller's transaction (the order may have been
 * created in that same transaction).
 */
@Injectable()
export class OrderReceiptLines {
  /**
   * Every line of the order, then its delivery: line totals as they are
   * (`total / 1`), delivery as the sum of the adjustments on its shipment.
   */
  async forOrder(
    tx: Transaction,
    orderId: string,
  ): Promise<ReceiptLineSources> {
    const [order] = await tx
      .select({ number: orders.number, locationId: orders.locationId })
      .from(orders)
      .where(eq(orders.id, orderId));
    if (!order) throw new NotFoundException('Order not found');
    const items = await tx
      .select({
        name: orderItems.productName,
        sku: orderItems.sku,
        qty: orderItems.qty,
        total: orderItems.total,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.id));
    // One shipment per order (ADR-2). What its delivery cost the customer is
    // the sum of every adjustment bound to it: the shipping fee plus the
    // promotions on the shipment (free delivery), which `PriceCalculator`
    // never lets go below zero. A free delivery is then worth 0 and dropped.
    const shipping = await tx
      .select({
        total: sql<string>`coalesce(sum(${orderAdjustments.amount}), 0)::text`,
      })
      .from(orderAdjustments)
      .where(
        and(
          eq(orderAdjustments.orderId, orderId),
          isNotNull(orderAdjustments.shipmentId),
        ),
      )
      .groupBy(orderAdjustments.shipmentId)
      .orderBy(asc(orderAdjustments.shipmentId));
    return {
      orderNumber: order.number,
      locationId: order.locationId,
      sources: [
        ...items.map((item): ReceiptLineSource => ({
          kind: 'item',
          name: item.name,
          sku: item.sku,
          quantity: item.qty,
          numerator: item.total,
          denominator: 1n,
        })),
        ...shipping.map((s): ReceiptLineSource => ({
          kind: 'shipping',
          name: '',
          sku: null,
          quantity: 1,
          numerator: BigInt(s.total),
          denominator: 1n,
        })),
      ],
    };
  }

  /**
   * The pieces of a return, grouped by order line (every decision counts, as
   * in `returnedValue`): `k` of `qty` pieces cost `total × k / qty`. No
   * delivery lines.
   */
  async forReturn(
    tx: Transaction,
    returnAuthorizationId: string,
  ): Promise<ReceiptLineSources> {
    const [ra] = await tx
      .select({ orderNumber: orders.number, locationId: orders.locationId })
      .from(returnAuthorizations)
      .innerJoin(orders, eq(orders.id, returnAuthorizations.orderId))
      .where(eq(returnAuthorizations.id, returnAuthorizationId));
    if (!ra) throw new NotFoundException('Return not found');
    const rows = await tx
      .select({
        name: orderItems.productName,
        sku: orderItems.sku,
        qty: orderItems.qty,
        total: orderItems.total,
        returned: sql<number>`sum(${returnItems.qty})::int`,
      })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(eq(returnItems.returnAuthorizationId, returnAuthorizationId))
      .groupBy(orderItems.id)
      .orderBy(asc(orderItems.id));
    return {
      orderNumber: ra.orderNumber,
      locationId: ra.locationId,
      sources: rows.map((row): ReceiptLineSource => ({
        kind: 'item',
        name: row.name,
        sku: row.sku,
        quantity: row.returned,
        numerator: row.total * BigInt(row.returned),
        denominator: BigInt(row.qty),
      })),
    };
  }
}
