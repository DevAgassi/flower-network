import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { AvailabilityController } from './availability.controller.js';
import { AvailabilityService } from './availability.service.js';
import { AssembliesController } from './assemblies.controller.js';
import { AssembliesService } from './assemblies.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';
import { StockCountsController } from './stock-counts.controller.js';
import { StockCountsService } from './stock-counts.service.js';
import { LedgerReconciliation } from './ledger-reconciliation.service.js';
import { StockLedger } from './stock-ledger.service.js';
import { StockReservations } from './stock-reservations.service.js';
import { StockTransfersController } from './stock-transfers.controller.js';
import { StockTransfersService } from './stock-transfers.service.js';
import { WriteOffsController } from './write-offs.controller.js';
import { WriteOffsService } from './write-offs.service.js';

/**
 * Stock per location and its ledger (INV-01). Document features (receipts,
 * transfers, counts, sales…) import this module and change stock only through
 * `StockLedger`, never the tables.
 */
@Module({
  imports: [CatalogModule, LocationsModule],
  controllers: [
    InventoryController,
    WriteOffsController,
    AssembliesController,
    StockTransfersController,
    StockCountsController,
    AvailabilityController,
  ],
  providers: [
    StockLedger,
    StockReservations,
    InventoryService,
    WriteOffsService,
    AssembliesService,
    StockTransfersService,
    StockCountsService,
    AvailabilityService,
    LedgerReconciliation,
  ],
  exports: [StockLedger, StockReservations, AvailabilityService],
})
export class InventoryModule {}
