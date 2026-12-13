import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import type { Transaction } from '../database/database.module.js';
import type { ReceiptLine } from '../fiscal/receipt-lines.js';
import { ShipmentsService } from '../fulfillment/shipments.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { Notifications } from '../notifications/notifications.service.js';
import {
  InvalidNotificationError,
  isHttpUrl,
} from '../notifications/notification-templates.js';
import { SettingsService } from '../settings/settings.service.js';
import type { OrderEvent } from './order-state-machine.js';
import type { TransitionActor } from './order-transitions.service.js';
import { type OrderRow, type OrderState, orders } from './orders.schema.js';

/** What the notifier needs to know about the transition besides the order. */
export interface OrderNotifierContext {
  /** The order's state before the event. */
  previousState: OrderState;
  /** Who caused it: a staff user's id, or `null` for the system. */
  actor: TransitionActor;
}

/**
 * Customer emails about an order's progress (NTF-02). Called by
 * `OrderTransitions.changeState` in the transition's transaction, right after
 * its `state_changes` row: the mail is queued exactly when the transition
 * commits. Payment events send nothing. A template or data bug
 * (`InvalidNotificationError`) is logged and never blocks the transition.
 */
@Injectable()
export class OrderNotifier {
  private readonly logger = new Logger(OrderNotifier.name);

  constructor(
    private readonly notifications: Notifications,
    private readonly shipments: ShipmentsService,
    private readonly locations: LocationsService,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  /** Queues the email of `event` for `order` (the updated row), if there is one. */
  async stateChanged(
    tx: Transaction,
    order: OrderRow,
    event: OrderEvent,
    context: OrderNotifierContext,
  ): Promise<void> {
    // No email: nothing to send (SMS and Viber are later channels).
    if (!order.contactEmail) return;
    // A counter sale has no customer to write to.
    if (event === 'start_assembly' || event === 'sell') return;
    let template: string | undefined;
    try {
      const prepared = await this.prepare(tx, order, event, context);
      if (!prepared) return;
      template = prepared.template;
      await this.notifications.enqueue(tx, {
        ...prepared,
        recipient: order.contactEmail,
        orderId: order.id,
        dedupeKey: `order:${order.id}:${event}`,
      } as Parameters<Notifications['enqueue']>[1]);
    } catch (err) {
      if (!(err instanceof InvalidNotificationError)) throw err;
      // Our template or data is wrong; the message holds no address.
      this.logger.error(
        `Order ${order.number}: notification ${template ?? event} not queued: ${err.message}`,
      );
    }
  }

  /**
   * Queues the customer's copy of a registered online fiscal receipt (FSC-02),
   * in the transaction that registers it: the mail exists exactly when the
   * registration does. Nothing for an order without a contact email. The
   * dedupe key is the document, so a repeated step queues one mail.
   */
  async fiscalReceipt(
    tx: Transaction,
    input: {
      orderId: string;
      documentId: string;
      kind: 'sale' | 'return';
      fiscalNumber: string;
      receiptUrl: string | null;
      registeredAt: Date;
      amount: bigint;
      lines: readonly ReceiptLine[];
    },
  ): Promise<void> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId));
    if (!order?.contactEmail) return;
    const template =
      input.kind === 'sale'
        ? 'order.fiscal_receipt'
        : 'order.fiscal_return_receipt';
    try {
      const { locale, timeZone, currency, common } = await this.basics(
        tx,
        order,
      );
      await this.notifications.enqueue(tx, {
        template,
        locale,
        variables: {
          ...common,
          fiscalNumber: input.fiscalNumber,
          registeredAt: input.registeredAt.toISOString(),
          total: input.amount.toString(),
          currency,
          lines: input.lines.map((line) => ({
            name: line.name,
            quantity: line.quantity,
            amount: line.amount.toString(),
          })),
          // A link that is not http(s) is left out: the mail goes without it.
          ...(input.receiptUrl && isHttpUrl(input.receiptUrl)
            ? { receiptUrl: input.receiptUrl }
            : {}),
          timeZone,
        },
        recipient: order.contactEmail,
        orderId: order.id,
        dedupeKey: `fiscal:${input.documentId}`,
      } as Parameters<Notifications['enqueue']>[1]);
    } catch (err) {
      if (!(err instanceof InvalidNotificationError)) throw err;
      this.logger.error(
        `Order ${order.number}: notification ${template} not queued: ${err.message}`,
      );
    }
  }

  /**
   * Queues the "pickup hold expires soon" reminder (NTF-04), in the
   * transaction of the `PickupReminder` sweep. Nothing for an order without a
   * contact email. The dedupe key keeps one reminder per order.
   */
  async pickupReminder(tx: Transaction, order: OrderRow): Promise<void> {
    if (!order.contactEmail) return;
    const template = 'order.pickup_reminder';
    try {
      const { locale, timeZone, common } = await this.basics(tx, order);
      await this.notifications.enqueue(tx, {
        template,
        locale,
        variables: {
          ...common,
          ...(await this.pickupVariables(tx, order, locale, timeZone)),
        },
        recipient: order.contactEmail,
        orderId: order.id,
        dedupeKey: `order:${order.id}:pickup_reminder`,
      } as Parameters<Notifications['enqueue']>[1]);
    } catch (err) {
      if (!(err instanceof InvalidNotificationError)) throw err;
      this.logger.error(
        `Order ${order.number}: notification ${template} not queued: ${err.message}`,
      );
    }
  }

  /** Store contact and deadline: the variables of the ready and reminder mails. */
  private async pickupVariables(
    tx: Transaction,
    order: OrderRow,
    locale: string,
    timeZone: string,
  ): Promise<Record<string, unknown>> {
    const store = await this.locations.storeContact(
      tx,
      order.locationId,
      locale,
    );
    return {
      storeName: store.name,
      storeAddress: store.address,
      storePhone: store.phone,
      // Set by `mark_ready`.
      pickupUntil: order.pickupExpiresAt?.toISOString(),
      timeZone,
    };
  }

  /** Locale, time zone, currency and the variables every order message has. */
  private async basics(tx: Transaction, order: OrderRow) {
    // Read on `tx`: a second pool connection per transition could starve the pool.
    const settings = await this.settings.read(tx);
    // Unknown locale (orders before NTF-02): the network default, as the renderer does.
    const locale =
      order.locale ??
      settings.defaultLocale ??
      this.config.get('DEFAULT_LOCALE', { infer: true });
    const common = {
      number: order.number,
      name: order.contactName ?? '',
      orderUrl: `${this.config.get('STOREFRONT_URL', { infer: true })}/${locale}/orders/${encodeURIComponent(order.token)}`,
    };
    return {
      locale,
      timeZone: settings.timeZone,
      currency: settings.currency,
      common,
    };
  }

  /** The template, locale and variables of the event; `null` when it sends nothing. */
  private async prepare(
    tx: Transaction,
    order: OrderRow,
    event: OrderEvent,
    context: OrderNotifierContext,
  ): Promise<{
    template: string;
    locale: string;
    variables: Record<string, unknown>;
  } | null> {
    const { locale, timeZone, currency, common } = await this.basics(tx, order);
    const result = (template: string, extra: Record<string, unknown> = {}) => ({
      template,
      locale,
      variables: { ...common, ...extra },
    });
    const slot = async () => {
      const { shipment } = await this.shipments.forOrder(tx, order.id);
      return {
        method: shipment.method,
        window:
          shipment.slotStart && shipment.slotEnd
            ? {
                slotStart: shipment.slotStart.toISOString(),
                slotEnd: shipment.slotEnd.toISOString(),
              }
            : {},
      };
    };
    switch (event) {
      case 'confirm': {
        const { method, window } = await slot();
        const store = await this.locations.storeContact(
          tx,
          order.locationId,
          locale,
        );
        return result('order.confirmed', {
          total: order.total.toString(),
          currency,
          method,
          storeName: store.name,
          storeAddress: store.address,
          ...window,
          timeZone,
        });
      }
      case 'mark_ready':
        return result(
          'order.ready_for_pickup',
          await this.pickupVariables(tx, order, locale, timeZone),
        );
      case 'dispatch': {
        const { window } = await slot();
        return result('order.in_delivery', { ...window, timeZone });
      }
      case 'complete': {
        // A pickup is completed with the customer present.
        const { shipment } = await this.shipments.forOrder(tx, order.id);
        return shipment.method === 'courier' ? result('order.delivered') : null;
      }
      case 'cancel': {
        const unpaid =
          context.actor === null &&
          context.previousState === 'placed' &&
          order.paymentMethod === 'online' &&
          order.paymentState !== 'paid';
        return result('order.cancelled', {
          reason: unpaid ? 'unpaid' : 'store',
        });
      }
      case 'expire_pickup': {
        const store = await this.locations.storeContact(
          tx,
          order.locationId,
          locale,
        );
        return result('order.pickup_expired', { storeName: store.name });
      }
      default:
        return null;
    }
  }
}
