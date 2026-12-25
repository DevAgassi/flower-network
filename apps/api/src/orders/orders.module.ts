import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { FulfillmentModule } from '../fulfillment/fulfillment.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { StateChangesModule } from '../state-changes/state-changes.module.js';
import { OnlinePaymentGate } from './online-payment-gate.js';
import { OrderReceiptLines } from './order-receipt-lines.service.js';
import { OrderNotifier } from './order-notifier.service.js';
import { OrderPaymentTotals } from './order-payment-totals.js';
import { OrderTransitions } from './order-transitions.service.js';
import { OrderUpdater } from './order-updater.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { PaymentExpiry } from './payment-expiry.service.js';
import { PickupExpiry } from './pickup-expiry.service.js';
import { PosTickets } from './pos-tickets.service.js';
import { PickupReminder } from './pickup-reminder.service.js';
import { ReturnsController } from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

/**
 * Orders: placing a cart as an order with a snapshot, the guest view and
 * staff reads (ORD-01); state machines and `OrderTransitions` (ORD-02), which
 * also move the order's shipment (FUL-01); the delivery cost of the
 * shipment's zone (FUL-02); stock reservations and the pickup expiry
 * sweep (ORD-03); the payment deadline sweep (PAY-01); returns (ORD-04). `OrderUpdater` (ORD-06) recomputes the order's amounts.
 */
@Module({
  imports: [
    CartModule,
    CatalogModule,
    FulfillmentModule,
    IdentityModule,
    InventoryModule,
    LocationsModule,
    NotificationsModule,
    CustomersModule,
    PricingModule,
    StateChangesModule,
  ],
  controllers: [OrdersController, ReturnsController],
  providers: [
    OrdersService,
    OrderTransitions,
    OrderNotifier,
    OnlinePaymentGate,
    OrderPaymentTotals,
    OrderUpdater,
    OrderReceiptLines,
    PaymentExpiry,
    PosTickets,
    PickupExpiry,
    PickupReminder,
    ReturnsService,
  ],
  exports: [
    OrderNotifier,
    OrderReceiptLines,
    OrdersService,
    ReturnsService,
    OrderTransitions,
    OnlinePaymentGate,
    OrderPaymentTotals,
    OrderUpdater,
    PosTickets,
  ],
})
export class OrdersModule {}
