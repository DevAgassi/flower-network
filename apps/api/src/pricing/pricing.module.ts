import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PriceCalculator } from './price-calculator.service.js';

/**
 * Shared price calculation (PRI-01). No tables and no endpoints yet: `cart`
 * and `orders` import this module and compute every sum through
 * `PriceCalculator`. Promotions (PRI-02) will live here too.
 */
@Module({
  imports: [CatalogModule],
  providers: [PriceCalculator],
  exports: [PriceCalculator],
})
export class PricingModule {}
