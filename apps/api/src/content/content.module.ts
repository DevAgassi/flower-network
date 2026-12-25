import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { I18nModule } from '../i18n/content-locales.js';
import { ContentMediaService } from './content-media.service.js';
import { ContentPagesController } from './content-pages.controller.js';
import { ContentPagesService } from './content-pages.service.js';
import { LivePagesService } from './live-pages.service.js';
import { PagePreviewsService } from './page-previews.service.js';

/**
 * Pages of blocks that staff write (CNT-01). Visitors read them through
 * `LivePagesService`; its controller lives in `StorefrontModule`.
 */
@Module({
  imports: [CatalogModule, I18nModule],
  controllers: [ContentPagesController],
  providers: [
    ContentPagesService,
    ContentMediaService,
    LivePagesService,
    PagePreviewsService,
  ],
  exports: [LivePagesService, PagePreviewsService],
})
export class ContentModule {}
