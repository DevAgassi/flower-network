import { Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import { OrderPaymentTotals } from './order-payment-totals.js';
import { recalculateOrder } from './order-totals.js';
import {
  type OrderRow,
  orderAdjustments,
  orderItems,
  orders,
} from './orders.schema.js';

/**
 * The only writer of the order's denormalized amounts after placement (rule
 * CLAUDE.md, docs/modules/orders/orders.md): the totals of the order, the amounts of its items
 * and the applied amounts of its adjustments. Placement writes the initial
 * snapshot from the checkout quote. `update` recomputes everything from the
 * rows (`recalculateOrder`, snapshot prices, requested adjustment amounts)
 * and `payment_total` / `refund_total` from the completed payments and
 * refunds, so it is idempotent and
 * nothing drifts. It never touches the states: those belong to
 * `OrderTransitions`, which depends on this class (not the other way round).
 */
@Injectable()
export class OrderUpdater {
  constructor(private readonly paymentTotals: OrderPaymentTotals) {}

  /**
   * Recomputes and stores the order's amounts in the caller's transaction,
   * under the order's row lock; writes only what changed. `404` for an
   * unknown order.
   */
  async update(tx: Transaction, orderId: string): Promise<OrderRow> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    if (!order) throw new NotFoundException('Order not found');
    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.id));
    const adjustments = await tx
      .select()
      .from(orderAdjustments)
      .where(eq(orderAdjustments.orderId, orderId))
      .orderBy(asc(orderAdjustments.id));

    const result = recalculateOrder(items, adjustments);

    for (const item of items) {
      const next = result.items.get(item.id)!;
      if (
        item.amount === next.amount &&
        item.adjustmentTotal === next.adjustmentTotal &&
        item.total === next.total
      ) {
        continue;
      }
      await tx.update(orderItems).set(next).where(eq(orderItems.id, item.id));
    }
    for (const adjustment of adjustments) {
      const amount = result.adjustments.get(adjustment.id)!;
      if (adjustment.amount === amount) continue;
      await tx
        .update(orderAdjustments)
        .set({ amount })
        .where(eq(orderAdjustments.id, adjustment.id));
    }

    const next = {
      ...result.order,
      paymentTotal: await this.paymentTotals.paidFor(tx, orderId),
      refundTotal: await this.paymentTotals.refundedFor(tx, orderId),
    };
    const unchanged = (Object.keys(next) as (keyof typeof next)[]).every(
      (key) => order[key] === next[key],
    );
    if (unchanged) return order;
    const [updated] = await tx
      .update(orders)
      .set(next)
      .where(eq(orders.id, orderId))
      .returning();
    return updated!;
  }
}
