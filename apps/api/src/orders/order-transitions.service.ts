import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import { ShipmentsService } from '../fulfillment/shipments.service.js';
import {
  nextOrderState,
  nextPaymentState,
  type OrderEvent,
  type PaymentEvent,
  SHIPMENT_EVENT_OF,
} from './order-state-machine.js';
import { type OrderRow, orders } from './orders.schema.js';

/** Who caused a transition: a staff user's id, or `null` for the system. */
export type TransitionActor = string | null;

/**
 * The only writer of `orders.state`, `orders.payment_state` and
 * `orders.shipment_state` after placement (rule §8.8). Runs in the caller's
 * transaction, so a transition commits together with its consequences. One
 * place to extend: the history row (ORD-05) and the outbox event (NTF-02,
 * POS-03) go next to the update.
 */
@Injectable()
export class OrderTransitions {
  constructor(private readonly shipments: ShipmentsService) {}

  /**
   * Applies `event` to the order's fulfilment state and the matching event
   * to its shipment (FUL-01); `409` when the order's state or the shipment's
   * method does not allow it, `404` for an unknown order.
   */
  async changeState(
    tx: Transaction,
    orderId: string,
    event: OrderEvent,
    // Recorded by ORD-05 (`state_changes.user_id`).
    _actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const to = nextOrderState(order.state, event);
    if (!to) throw forbidden(event, order.state);
    const shipmentEvent = SHIPMENT_EVENT_OF[event];
    let shipmentState = order.shipmentState;
    if (shipmentEvent) {
      const result = await this.shipments.apply(tx, orderId, shipmentEvent);
      if (!result.applied) {
        // The order machine allowed it, so the shipment refused the method.
        throw new ConflictException(
          `Cannot apply ${event} to a ${result.shipment.method} order`,
        );
      }
      shipmentState = result.shipment.state;
    }
    const [updated] = await tx
      .update(orders)
      .set({ state: to, shipmentState })
      .where(eq(orders.id, orderId))
      .returning();
    return updated!;
  }

  /**
   * Applies `event` to the order's payment state; `409` when the event is
   * not allowed from the current one, `404` for an unknown order.
   */
  async changePaymentState(
    tx: Transaction,
    orderId: string,
    event: PaymentEvent,
    _actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const to = nextPaymentState(order.paymentState, event);
    if (!to) throw forbidden(event, `payment ${order.paymentState}`);
    const [updated] = await tx
      .update(orders)
      .set({ paymentState: to })
      .where(eq(orders.id, orderId))
      .returning();
    return updated!;
  }

  /** Concurrent transitions of one order serialize here. */
  private async lock(tx: Transaction, orderId: string): Promise<OrderRow> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }
}

const forbidden = (event: string, state: string) =>
  new ConflictException(`Cannot apply ${event} to an order that is ${state}`);
