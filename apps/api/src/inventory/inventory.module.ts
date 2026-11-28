import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';
import { StockLedger } from './stock-ledger.service.js';

/**
 * Stock per location and its ledger (INV-01). Document features (receipts,
 * transfers, counts, sales…) import this module and change stock only through
 * `StockLedger`, never the tables.
 */
@Module({
  imports: [CatalogModule, LocationsModule],
  controllers: [InventoryController],
  providers: [StockLedger, InventoryService],
  exports: [StockLedger],
})
export class InventoryModule {}
