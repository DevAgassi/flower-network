import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { FiscalModule } from '../fiscal/fiscal.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { CashShifts } from './cash-shifts.service.js';
import { DiscountApprovals } from './discount-approvals.service.js';
import { PosController } from './pos.controller.js';
import { PosFeed } from './pos-feed.service.js';
import { PosFeedPublisher } from './pos-feed-publisher.service.js';
import { PosQueue } from './pos-queue.service.js';
import { PosHandovers } from './pos-handovers.service.js';
import { PosSales } from './pos-sales.service.js';

/**
 * POS: counter sales through the orders module (POS-01, channel `pos`) and
 * the cash shifts of the drawer (POS-02, tables `cash_shifts` and
 * `cash_operations`). Composes `orders` and `payments` because `payments`
 * already imports `orders`.
 */
@Module({
  imports: [
    CatalogModule,
    FiscalModule,
    IdentityModule,
    InventoryModule,
    LocationsModule,
    OrdersModule,
    PaymentsModule,
  ],
  controllers: [PosController],
  providers: [
    PosSales,
    DiscountApprovals,
    PosHandovers,
    CashShifts,
    PosQueue,
    PosFeed,
    PosFeedPublisher,
  ],
  exports: [CashShifts],
})
export class PosModule {}
