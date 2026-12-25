import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ContentModule } from '../content/content.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { StorefrontArticlesController } from './storefront-articles.controller.js';
import { StorefrontContentController } from './storefront-content.controller.js';
import { StorefrontFooterController } from './storefront-footer.controller.js';
import { StorefrontHolidaysController } from './storefront-holidays.controller.js';
import { StorefrontNewsController } from './storefront-news.controller.js';
import { StorefrontPreviewsController } from './storefront-previews.controller.js';
import { StorefrontController } from './storefront.controller.js';

/**
 * The public storefront HTTP API (STF-01, STF-02). Composes `catalog` (read
 * model), `inventory` (availability), `locations` (active stores) and
 * `content` (published pages, articles, news and holidays, CNT-01, CNT-04 to CNT-06);
 * `catalog` cannot import `inventory`, so the controller lives here.
 */
@Module({
  imports: [CatalogModule, ContentModule, InventoryModule, LocationsModule],
  controllers: [
    StorefrontController,
    StorefrontContentController,
    StorefrontPreviewsController,
    StorefrontFooterController,
    StorefrontArticlesController,
    StorefrontHolidaysController,
    StorefrontNewsController,
  ],
})
export class StorefrontModule {}
