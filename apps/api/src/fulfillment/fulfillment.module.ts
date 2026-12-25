import { Module } from '@nestjs/common';
import { LocationsModule } from '../locations/locations.module.js';
import { DeliverySlotsController } from './delivery-slots.controller.js';
import { DeliverySlotsService } from './delivery-slots.service.js';
import { DeliveryZonesController } from './delivery-zones.controller.js';
import { DeliveryZonesService } from './delivery-zones.service.js';
import { StateChangesModule } from '../state-changes/state-changes.module.js';
import { ShipmentsService } from './shipments.service.js';
import { StorefrontDeliveryController } from './storefront-delivery.controller.js';

/**
 * Fulfillment: how an order reaches the customer — shipments with their
 * method and state machine (FUL-01), delivery zones and frozen shipping rates
 * (FUL-02), delivery schedules and slots with capacity (FUL-03), the recipient and card on the shipment (FUL-04). Used by the
 * orders and cart modules inside their transactions; it never reads orders
 * or carts itself.
 */
@Module({
  imports: [LocationsModule, StateChangesModule],
  controllers: [
    DeliveryZonesController,
    DeliverySlotsController,
    StorefrontDeliveryController,
  ],
  providers: [ShipmentsService, DeliveryZonesService, DeliverySlotsService],
  exports: [ShipmentsService, DeliveryZonesService, DeliverySlotsService],
})
export class FulfillmentModule {}
