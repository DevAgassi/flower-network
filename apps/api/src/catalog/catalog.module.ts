import { Module } from '@nestjs/common';
import { I18nModule } from '../i18n/content-locales.js';
import { CatalogService } from './catalog.service.js';
import { ProductMediaService } from './media.service.js';
import {
  OptionTypesController,
  OptionValuesController,
} from './option-types.controller.js';
import { OptionTypeService } from './option-types.service.js';
import { ProductMediaController } from './product-media.controller.js';
import { ProductsController } from './products.controller.js';
import { StorefrontCatalogService } from './storefront.service.js';
import {
  TaxonomiesController,
  TaxonsController,
} from './taxonomies.controller.js';
import { TaxonPhotoService } from './taxon-photo.service.js';
import { TaxonomyService } from './taxonomy.service.js';

/**
 * Products and variants (CAT-01), taxonomies and taxons (CAT-02) with their photos (STF-06), option types (CAT-03),
 * prices (CAT-04), photos (CAT-05), bouquet recipes (CAT-06), the public storefront read model (STF-01, `StorefrontCatalogService`; its controller lives in `StorefrontModule`). Other modules use `CatalogService`.
 */
@Module({
  imports: [I18nModule],
  controllers: [
    ProductsController,
    ProductMediaController,
    TaxonomiesController,
    TaxonsController,
    OptionTypesController,
    OptionValuesController,
  ],
  providers: [
    CatalogService,
    ProductMediaService,
    TaxonomyService,
    TaxonPhotoService,
    OptionTypeService,
    StorefrontCatalogService,
  ],
  exports: [CatalogService, StorefrontCatalogService],
})
export class CatalogModule {}
