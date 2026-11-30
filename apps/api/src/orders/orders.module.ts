import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { FulfillmentModule } from '../fulfillment/fulfillment.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { OrderTransitions } from './order-transitions.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

/**
 * Orders: placing a cart as an order with a snapshot, the guest view and
 * staff reads (ORD-01); state machines and `OrderTransitions` (ORD-02), which
 * also move the order's shipment (FUL-01); the delivery cost of the
 * shipment's zone (FUL-02). Later: reservations (ORD-03),
 * `OrderUpdater` (ORD-06).
 */
@Module({
  imports: [CartModule, CatalogModule, FulfillmentModule, PricingModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrderTransitions],
  exports: [OrdersService, OrderTransitions],
})
export class OrdersModule {}
