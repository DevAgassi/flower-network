import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { I18nModule } from '../i18n/content-locales.js';
import { ArticleLinksService } from './article-links.service.js';
import { ContentMediaService } from './content-media.service.js';
import { ContentPagesController } from './content-pages.controller.js';
import { ContentPagesService } from './content-pages.service.js';
import { ContentTopicsController } from './content-topics.controller.js';
import { ContentTopicsService } from './content-topics.service.js';
import { LiveArticlesService } from './live-articles.service.js';
import { LivePagesService } from './live-pages.service.js';
import { PagePreviewsService } from './page-previews.service.js';

/**
 * Pages of blocks that staff write (CNT-01) and articles, which are such
 * pages with a rubric and links (CNT-04). Visitors read them through
 * `LivePagesService` and `LiveArticlesService`; their controllers live in
 * `StorefrontModule`.
 */
@Module({
  imports: [CatalogModule, I18nModule],
  controllers: [ContentPagesController, ContentTopicsController],
  providers: [
    ContentPagesService,
    ContentMediaService,
    ContentTopicsService,
    ArticleLinksService,
    LivePagesService,
    LiveArticlesService,
    PagePreviewsService,
  ],
  exports: [LivePagesService, LiveArticlesService, PagePreviewsService],
})
export class ContentModule {}
