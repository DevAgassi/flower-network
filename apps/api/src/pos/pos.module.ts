import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PosController } from './pos.controller.js';
import { PosSales } from './pos-sales.service.js';

/**
 * POS (POS-01): counter sales through the orders module (channel `pos`).
 * Composes `orders` and `payments` because `payments` already imports
 * `orders`; owns no tables.
 */
@Module({
  imports: [
    CatalogModule,
    InventoryModule,
    LocationsModule,
    OrdersModule,
    PaymentsModule,
  ],
  controllers: [PosController],
  providers: [PosSales],
})
export class PosModule {}
