import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { I18nModule } from '../i18n/content-locales.js';
import { ArticleLinksService } from './article-links.service.js';
import { ContentMediaService } from './content-media.service.js';
import { ContentPagesController } from './content-pages.controller.js';
import { ContentPagesService } from './content-pages.service.js';
import { ContentTopicsController } from './content-topics.controller.js';
import { ContentTopicsService } from './content-topics.service.js';
import { HolidaysController } from './holidays.controller.js';
import { HolidaysService } from './holidays.service.js';
import { LiveArticlesService } from './live-articles.service.js';
import { LiveCardsService } from './live-cards.service.js';
import { LiveNewsService } from './live-news.service.js';
import { LivePagesService } from './live-pages.service.js';
import { PagePreviewsService } from './page-previews.service.js';
import { NetworkLanguages } from './ready-texts.js';

/**
 * Pages of blocks that staff write (CNT-01); articles, which are such pages
 * with a rubric and links (CNT-04), and news (CNT-06); the holiday calendar
 * (CNT-05). Visitors read them through the `Live*` services and
 * `HolidaysService`; their controllers live in `StorefrontModule`.
 */
@Module({
  imports: [CatalogModule, I18nModule],
  controllers: [
    ContentPagesController,
    ContentTopicsController,
    HolidaysController,
  ],
  providers: [
    ContentPagesService,
    ContentMediaService,
    ContentTopicsService,
    ArticleLinksService,
    LivePagesService,
    LiveCardsService,
    LiveArticlesService,
    LiveNewsService,
    PagePreviewsService,
    HolidaysService,
    NetworkLanguages,
  ],
  exports: [
    LivePagesService,
    LiveCardsService,
    LiveArticlesService,
    LiveNewsService,
    PagePreviewsService,
    HolidaysService,
  ],
})
export class ContentModule {}
