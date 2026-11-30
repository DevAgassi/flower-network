import { Module } from '@nestjs/common';
import { LocationsModule } from '../locations/locations.module.js';
import { DeliveryZonesController } from './delivery-zones.controller.js';
import { DeliveryZonesService } from './delivery-zones.service.js';
import { ShipmentsService } from './shipments.service.js';

/**
 * Fulfillment: how an order reaches the customer — shipments with their
 * method and state machine (FUL-01), delivery zones and frozen shipping rates
 * (FUL-02). Used by the orders and cart modules inside their transactions; it
 * never reads orders or carts itself. Later: slots (FUL-03), recipient
 * (FUL-04).
 */
@Module({
  imports: [LocationsModule],
  controllers: [DeliveryZonesController],
  providers: [ShipmentsService, DeliveryZonesService],
  exports: [ShipmentsService, DeliveryZonesService],
})
export class FulfillmentModule {}
