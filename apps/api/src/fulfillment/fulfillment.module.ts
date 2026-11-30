import { Module } from '@nestjs/common';
import { ShipmentsService } from './shipments.service.js';

/**
 * Fulfillment: how an order reaches the customer — shipments with their
 * method and state machine (FUL-01). Used by the orders module inside its
 * transactions; it never reads orders itself. Later: zones and cost (FUL-02),
 * slots (FUL-03), recipient (FUL-04).
 */
@Module({
  providers: [ShipmentsService],
  exports: [ShipmentsService],
})
export class FulfillmentModule {}
