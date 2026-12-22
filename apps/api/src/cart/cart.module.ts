import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { FulfillmentModule } from '../fulfillment/fulfillment.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { CartCleanup } from './cart-cleanup.service.js';
import { CartController } from './cart.controller.js';
import { CART_REPOSITORY, PgCartRepository } from './cart.repository.js';
import { CartService } from './cart.service.js';

/**
 * Storefront cart (CRT-01, ADR-9): PostgreSQL behind `CartRepository`, live
 * prices from `pricing`, availability from `inventory`. `orders` (ORD-01)
 * imports this module and uses `CartService.checkout` / `complete`.
 */
@Module({
  imports: [
    CatalogModule,
    CustomersModule,
    FulfillmentModule,
    InventoryModule,
    LocationsModule,
    PricingModule,
  ],
  controllers: [CartController],
  providers: [
    { provide: CART_REPOSITORY, useClass: PgCartRepository },
    CartService,
    CartCleanup,
  ],
  exports: [CartService],
})
export class CartModule {}
