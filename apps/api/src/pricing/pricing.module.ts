import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { PriceCalculator } from './price-calculator.service.js';
import { PromotionsAdmin } from './promotions-admin.service.js';
import { PromotionsController } from './promotions.controller.js';
import { Promotions } from './promotions.service.js';

/**
 * Pricing: shared price calculation (PRI-01, `PriceCalculator`) and
 * promotions with coupon codes (PRI-02): `Promotions` evaluates, redeems and
 * releases codes for `cart` and `orders`; the staff API manages them.
 */
@Module({
  imports: [CatalogModule, LocationsModule],
  controllers: [PromotionsController],
  providers: [PriceCalculator, Promotions, PromotionsAdmin],
  exports: [PriceCalculator, Promotions],
})
export class PricingModule {}
