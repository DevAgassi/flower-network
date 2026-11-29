import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { GoodsReceiptsController } from './goods-receipts.controller.js';
import { GoodsReceiptsService } from './goods-receipts.service.js';
import { SuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';

/**
 * Procurement: the supplier directory (PRC-01) and goods receipts (PRC-02).
 * Other modules import this module and use `SuppliersService`.
 */
@Module({
  imports: [CatalogModule, InventoryModule, LocationsModule],
  controllers: [SuppliersController, GoodsReceiptsController],
  providers: [SuppliersService, GoodsReceiptsService],
  exports: [SuppliersService],
})
export class ProcurementModule {}
