import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import type { Transaction } from '../database/database.module.js';
import { ShipmentsService } from '../fulfillment/shipments.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { Notifications } from '../notifications/notifications.service.js';
import { InvalidNotificationError } from '../notifications/notification-templates.js';
import { SettingsService } from '../settings/settings.service.js';
import type { OrderEvent } from './order-state-machine.js';
import type { TransitionActor } from './order-transitions.service.js';
import type { OrderRow, OrderState } from './orders.schema.js';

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
    // Read on `tx`: a second pool connection per transition could starve the pool.
    const settings = await this.settings.read(tx);
    // Unknown locale (orders before NTF-02): the network default, as the renderer does.
    const locale =
      order.locale ??
      settings.defaultLocale ??
      this.config.get('DEFAULT_LOCALE', { infer: true });
    const { timeZone, currency } = settings;
    const common = {
      number: order.number,
      name: order.contactName ?? '',
      orderUrl: `${this.config.get('STOREFRONT_URL', { infer: true })}/${locale}/orders/${encodeURIComponent(order.token)}`,
    };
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
      case 'mark_ready': {
        const store = await this.locations.storeContact(
          tx,
          order.locationId,
          locale,
        );
        return result('order.ready_for_pickup', {
          storeName: store.name,
          storeAddress: store.address,
          storePhone: store.phone,
          // Set by `mark_ready` in the same transition.
          pickupUntil: order.pickupExpiresAt?.toISOString(),
          timeZone,
        });
      }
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
