import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import {
  OptionTypesController,
  OptionValuesController,
} from './option-types.controller.js';
import { OptionTypeService } from './option-types.service.js';
import { ProductsController } from './products.controller.js';
import {
  TaxonomiesController,
  TaxonsController,
} from './taxonomies.controller.js';
import { TaxonomyService } from './taxonomy.service.js';

/**
 * Products and variants (CAT-01), taxonomies and taxons (CAT-02), option types (CAT-03);
 * prices, media and bouquet recipes join here (CAT-03…06). Other modules use `CatalogService`.
 */
@Module({
  controllers: [
    ProductsController,
    TaxonomiesController,
    TaxonsController,
    OptionTypesController,
    OptionValuesController,
  ],
  providers: [CatalogService, TaxonomyService, OptionTypeService],
  exports: [CatalogService],
})
export class CatalogModule {}
