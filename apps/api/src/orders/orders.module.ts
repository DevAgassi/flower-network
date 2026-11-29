import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

/**
 * Orders (ORD-01): placing a cart as an order with a snapshot, the guest view
 * and staff reads. Later: state machine (ORD-02), reservations (ORD-03),
 * `OrderUpdater` (ORD-06).
 */
@Module({
  imports: [CartModule, CatalogModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
