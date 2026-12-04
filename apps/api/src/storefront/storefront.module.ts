import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { StorefrontController } from './storefront.controller.js';

/**
 * The public storefront HTTP API (STF-01, STF-02). Composes `catalog` (read
 * model), `inventory` (availability) and `locations` (active stores);
 * `catalog` cannot import `inventory`, so the controller lives here.
 */
@Module({
  imports: [CatalogModule, InventoryModule, LocationsModule],
  controllers: [StorefrontController],
})
export class StorefrontModule {}
