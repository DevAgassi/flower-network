import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { eq, sql } from 'drizzle-orm';
import { StockReservations } from '../inventory/stock-reservations.service.js';
import { LocationsService } from '../locations/locations.service.js';
import type { Database, Transaction } from '../database/database.module.js';
import { ShipmentsService } from '../fulfillment/shipments.service.js';
import {
  nextOrderState,
  nextPaymentState,
  type OrderEvent,
  type PaymentEvent,
  refundEvent,
  SHIPMENT_EVENT_OF,
} from './order-state-machine.js';
import type { AppOutbox } from '../outbox/outbox.module.js';
import { Promotions } from '../pricing/promotions.service.js';
import { StateChanges } from '../state-changes/state-changes.service.js';
import {
  ORDER_SALE_POSTED_TOPIC,
  ORDER_STATE_CHANGED_TOPIC,
  type OrderSalePostedPayload,
  type OrderStateChangedPayload,
} from './order-events.js';
import { OrderNotifier } from './order-notifier.service.js';
import { OrderUpdater } from './order-updater.service.js';
import { type OrderRow, orderItems, orders } from './orders.schema.js';
import { pickupReminderAt } from './pickup-reminder.js';

/** Code of the `409` that refuses `complete` for an order not paid yet. */
export const PAYMENT_REQUIRED = 'payment_required';

/** Who caused a transition: a staff user's id, or `null` for the system. */
export type TransitionActor = string | null;

/** An online order locked for a payment attempt (`lockAwaitingPayment`). */
export interface AwaitingPayment {
  id: string;
  number: string;
  /** `total - payment_total`, `> 0`: the amount the attempt asks for. */
  outstanding: bigint;
  paymentExpiresAt: Date;
}

/**
 * The only writer of `orders.state`, `orders.payment_state` and
 * `orders.shipment_state` after placement (rule §8.8). Runs in the caller's
 * transaction, so a transition commits together with its consequences
 * (ORD-03): `cancel` and `expire_pickup` release the order's stock
 * reservations; the goods leaving the store (`complete` of a pickup order,
 * `dispatch` of a courier order) turn them into the sale and fill the cost of
 * the order items; `mark_ready` sets the pickup deadline. Payments (PAY-01)
 * reach the order only through `recordPayment` / `recordPaymentFailure`. The
 * customer's email (NTF-02) is queued by `OrderNotifier` right after the
 * `state_changes` row; the outbox event of POS-03 goes there too.
 * Every state change writes its `state_changes` row here (ORD-05), with the
 * actor and the event.
 */
@Injectable()
export class OrderTransitions {
  private readonly logger = new Logger(OrderTransitions.name);

  constructor(
    private readonly shipments: ShipmentsService,
    private readonly reservations: StockReservations,
    private readonly promotions: Promotions,
    private readonly locations: LocationsService,
    private readonly stateChanges: StateChanges,
    private readonly updater: OrderUpdater,
    private readonly notifier: OrderNotifier,
    @Inject(Outbox) private readonly outbox: AppOutbox,
  ) {}

  /**
   * Applies `event` to the order's fulfilment state and the matching event
   * to its shipment (FUL-01); `409` when the order's state or the shipment's
   * method does not allow it, `404` for an unknown order.
   */
  async changeState(
    tx: Transaction,
    orderId: string,
    event: OrderEvent,
    // Written to `state_changes.user_id`; `null` for the system.
    actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const to = nextOrderState(order.state, event);
    if (!to) throw forbidden(event, order.state);
    if (
      event === 'confirm' &&
      order.paymentMethod === 'online' &&
      order.paymentState !== 'paid'
    ) {
      // docs/modules/orders/order-states.md: an online order is confirmed only once paid.
      throw new ConflictException(
        'Cannot confirm an order that awaits its online payment',
      );
    }
    if (
      event === 'sell' &&
      (order.channel !== 'pos' || order.paymentState !== 'paid')
    ) {
      // POS-01: only a counter sale that is already paid.
      throw new ConflictException(
        'Only a paid counter sale can be sold at the counter',
      );
    }
    if (
      event === 'complete' &&
      order.paymentState !== 'paid' &&
      order.paymentState !== 'partially_refunded'
    ) {
      // POS-05: goods leave the store only for a paid order. A partly
      // refunded one (a return refund while it was still in delivery, PAY-03)
      // was paid, too.
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: PAYMENT_REQUIRED,
        message: 'Take the payment before handing the order over',
      });
    }
    const shipmentEvent = SHIPMENT_EVENT_OF[event];
    let shipmentState = order.shipmentState;
    let method: 'pickup' | 'courier' | null = null;
    if (shipmentEvent) {
      const result = await this.shipments.apply(
        tx,
        orderId,
        shipmentEvent,
        actor,
      );
      if (!result.applied) {
        // The order machine allowed it, so the shipment refused the method.
        throw new ConflictException(
          `Cannot apply ${event} to a ${result.shipment.method} order`,
        );
      }
      shipmentState = result.shipment.state;
      method = result.shipment.method;
    }
    const source = { type: 'order' as const, id: orderId };
    const changes: Partial<OrderRow> = { state: to, shipmentState };
    if (event === 'mark_ready') {
      const hours = await this.locations.pickupHoldHours(order.locationId, tx);
      const now = new Date();
      changes.pickupExpiresAt = new Date(now.getTime() + hours * 3_600_000);
      changes.pickupReminderAt = pickupReminderAt(now, changes.pickupExpiresAt);
    }
    const [updated] = await tx
      .update(orders)
      .set(changes)
      .where(eq(orders.id, orderId))
      .returning();
    await this.record(tx, order, 'state', order.state, to, event, actor);
    await this.notifier.stateChanged(tx, updated!, event, {
      previousState: order.state,
      actor,
    });
    if (order.channel !== 'pos') {
      // POS-03: counter sales never wait in a queue, so they publish nothing.
      const payload: OrderStateChangedPayload = {
        orderId,
        number: order.number,
        locationId: order.locationId,
        channel: order.channel,
        event,
        previousState: order.state,
        state: to,
        shipmentMethod: method,
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.add(tx, {
        topic: ORDER_STATE_CHANGED_TOPIC,
        key: orderId,
        payload,
      });
    }
    if (event === 'cancel' || event === 'expire_pickup') {
      await this.reservations.release(tx, source);
      await this.promotions.release(tx, orderId);
    } else if (event === 'sell') {
      const costs = await this.reservations.consume(
        tx,
        source,
        actor,
        'sale_pos',
      );
      await this.setCosts(tx, orderId, costs);
      await this.publishSale(tx, updated!, costs);
    } else if (
      event === 'dispatch' ||
      (event === 'complete' && method === 'pickup')
    ) {
      // A courier order was sold at dispatch; its `complete` posts nothing.
      const costs = await this.reservations.consume(
        tx,
        source,
        actor,
        'sale_online',
      );
      await this.setCosts(tx, orderId, costs);
      await this.publishSale(tx, updated!, costs);
    }
    return updated!;
  }

  /**
   * Locks the order `FOR UPDATE` for a pickup handover (POS-05) and returns
   * its row; `404` for an unknown order. The caller checks state and payment.
   */
  lockForHandover(tx: Transaction, orderId: string): Promise<OrderRow> {
    return this.lock(tx, orderId);
  }

  /**
   * Applies `event` to the order's payment state; `409` when the event is
   * not allowed from the current one, `404` for an unknown order.
   */
  async changePaymentState(
    tx: Transaction,
    orderId: string,
    event: PaymentEvent,
    actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const to = nextPaymentState(order.paymentState, event);
    if (!to) throw forbidden(event, `payment ${order.paymentState}`);
    const [updated] = await tx
      .update(orders)
      .set({ paymentState: to })
      .where(eq(orders.id, orderId))
      .returning();
    await this.record(
      tx,
      order,
      'payment_state',
      order.paymentState,
      to,
      event,
      actor,
    );
    return updated!;
  }

  /**
   * Records money received for the order (PAY-01), in the caller's
   * transaction, under the order's row lock: the payment must already be
   * stored as completed. `OrderUpdater` recomputes `payment_total` from the
   * payments; once it covers `total`, applies `pay`, clears the payment
   * deadline and confirms an online order still `placed`. A payment that
   * lands on a cancelled or expired order is still recorded (the money was
   * taken) and logged: it needs a refund (PAY-03).
   */
  async recordPayment(
    tx: Transaction,
    orderId: string,
    actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const totals = await this.updater.update(tx, orderId);
    const covered = totals.paymentTotal >= totals.total;
    const changes: Partial<OrderRow> = {};
    if (covered) {
      const to = nextPaymentState(order.paymentState, 'pay');
      // Already `paid` (an overpayment) keeps its state.
      if (to) changes.paymentState = to;
      changes.paymentExpiresAt = null;
    }
    if (totals.paymentTotal > totals.total) {
      this.logger.warn(
        `Order ${order.number} overpaid: ${totals.paymentTotal} of ${totals.total}`,
      );
    }
    let updated = totals;
    if (Object.keys(changes).length) {
      [updated] = await tx
        .update(orders)
        .set(changes)
        .where(eq(orders.id, orderId))
        .returning();
    }
    if (changes.paymentState) {
      await this.record(
        tx,
        order,
        'payment_state',
        order.paymentState,
        changes.paymentState,
        'pay',
        actor,
      );
    }
    if (!covered) return updated!;
    if (TERMINAL_STATES.has(order.state)) {
      this.logger.warn(
        `Order ${order.number} paid while ${order.state}: refund needed`,
      );
      return updated!;
    }
    if (order.paymentMethod === 'online' && order.state === 'placed') {
      return this.changeState(tx, orderId, 'confirm', actor);
    }
    return updated!;
  }

  /**
   * Records money paid back for the order (PAY-03), in the caller's
   * transaction, under the order's row lock: the refund must already be
   * stored as completed. `OrderUpdater` recomputes `refund_total`; the net
   * paid then decides the payment event (`refundEvent`): `refund`,
   * `refund_partially` or none (a surplus went back, the order stays
   * `paid`). Returns the order as it is after.
   */
  async recordRefund(
    tx: Transaction,
    orderId: string,
    actor: TransitionActor,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const updated = await this.updater.update(tx, orderId);
    const event = refundEvent(updated);
    if (!event) return updated;
    const to = nextPaymentState(order.paymentState, event)!;
    const [moved] = await tx
      .update(orders)
      .set({ paymentState: to })
      .where(eq(orders.id, orderId))
      .returning();
    await this.record(
      tx,
      order,
      'payment_state',
      order.paymentState,
      to,
      event,
      actor,
    );
    return moved!;
  }

  /**
   * Locks the order with this number `FOR UPDATE` for a refund (PAY-03) and
   * returns its row; `404` for an unknown number.
   */
  async lockForRefund(tx: Transaction, number: string): Promise<OrderRow> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.number, number))
      .for('update');
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /** The order with this number, read without a lock; `404` for an unknown number. */
  async findByNumber(
    db: Database | Transaction,
    number: string,
  ): Promise<OrderRow> {
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.number, number));
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /**
   * Locks the guest's order for starting an online payment (PAY-01) and
   * returns what is still owed. Concurrent starts of one order serialize on
   * this lock. `404` unknown token; `409` when the order does not await an
   * online payment: paid in the store, already paid, no longer `placed`, or
   * past its payment deadline (the sweep is about to cancel it).
   */
  async lockAwaitingPayment(
    tx: Transaction,
    token: string,
    now: Date,
  ): Promise<AwaitingPayment> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.token, token))
      .for('update');
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentMethod !== 'online') {
      throw new ConflictException('The order is paid in the store');
    }
    if (order.paymentState !== 'pending' && order.paymentState !== 'failed') {
      throw new ConflictException(
        `The order's payment is already ${order.paymentState}`,
      );
    }
    if (order.state !== 'placed') {
      throw new ConflictException(`The order is ${order.state}`);
    }
    if (!order.paymentExpiresAt || order.paymentExpiresAt <= now) {
      throw new ConflictException('The payment time of the order is over');
    }
    const outstanding = order.total - order.paymentTotal;
    if (outstanding <= 0n) {
      throw new ConflictException('Nothing is left to pay');
    }
    return {
      id: order.id,
      number: order.number,
      outstanding,
      paymentExpiresAt: order.paymentExpiresAt,
    };
  }

  /**
   * Records a failed payment attempt (PAY-01): `pending` → `failed`. An
   * order already `failed` (a second failed attempt) or paid is left as it
   * is: one failed attempt never undoes a successful one.
   */
  async recordPaymentFailure(
    tx: Transaction,
    orderId: string,
  ): Promise<OrderRow> {
    const order = await this.lock(tx, orderId);
    const to = nextPaymentState(order.paymentState, 'fail');
    if (!to) return order;
    const [updated] = await tx
      .update(orders)
      .set({ paymentState: to })
      .where(eq(orders.id, orderId))
      .returning();
    await this.record(
      tx,
      order,
      'payment_state',
      order.paymentState,
      to,
      'fail',
      null,
    );
    return updated!;
  }

  /**
   * Publishes `orders.sale-posted` (ANL-02) in the transaction that posted the
   * sale. `costs` is what `consume` returned: empty when the order reserved
   * nothing, i.e. wrote no sale movement, and then nothing is published (the
   * views do not count such an order either). Reads after `setCosts`, so the
   * cost is the FIFO cost just written; `now()` is the transaction time, the
   * `created_at` default of the sale movements.
   */
  private async publishSale(
    tx: Transaction,
    order: OrderRow,
    costs: ReadonlyMap<string, bigint>,
  ): Promise<void> {
    if (!costs.size) return;
    const [lines] = await tx
      .select({
        qty: sql<string>`coalesce(sum(${orderItems.qty}), 0)::text`,
        cost: sql<string>`coalesce(sum(${orderItems.cost}), 0)::text`,
        // JSON of a timestamptz keeps the microseconds (a JS Date would not).
        postedAt: sql<string>`to_json(now()) #>> '{}'`,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    const payload: OrderSalePostedPayload = {
      orderId: order.id,
      locationId: order.locationId,
      channel: order.channel,
      postedAt: lines!.postedAt,
      itemsQty: Number(lines!.qty),
      goodsRevenue: (order.itemTotal + order.adjustmentTotal).toString(),
      shippingRevenue: order.shipmentTotal.toString(),
      cost: lines!.cost,
    };
    await this.outbox.add(tx, {
      topic: ORDER_SALE_POSTED_TOPIC,
      key: order.id,
      payload,
    });
  }

  /** Fills `cost` and `unit_cost` (half up) of the items the sale consumed. */
  private async setCosts(
    tx: Transaction,
    orderId: string,
    costs: ReadonlyMap<string, bigint>,
  ): Promise<void> {
    if (!costs.size) return;
    const items = await tx
      .select({ id: orderItems.id, qty: orderItems.qty })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    for (const item of items) {
      const cost = costs.get(item.id);
      if (cost === undefined) continue;
      const qty = BigInt(item.qty);
      await tx
        .update(orderItems)
        .set({ cost, unitCost: (2n * cost + qty) / (2n * qty) })
        .where(eq(orderItems.id, item.id));
    }
  }

  private record(
    tx: Transaction,
    order: OrderRow,
    field: 'state' | 'payment_state',
    previousState: string,
    nextState: string,
    event: string,
    actor: TransitionActor,
  ): Promise<void> {
    return this.stateChanges.record(tx, {
      orderId: order.id,
      entityType: 'order',
      entityId: order.id,
      field,
      previousState,
      nextState,
      event,
      userId: actor,
    });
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

/** Fulfilment states nothing leaves; a payment there needs a refund. */
const TERMINAL_STATES: ReadonlySet<OrderRow['state']> = new Set([
  'completed',
  'returned',
  'cancelled',
  'pickup_expired',
]);

const forbidden = (event: string, state: string) =>
  new ConflictException(`Cannot apply ${event} to an order that is ${state}`);
