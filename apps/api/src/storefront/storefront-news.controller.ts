import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { storefrontSlugSchema } from '../catalog/storefront.contract.js';
import {
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import { LiveNewsService } from '../content/live-news.service.js';
import {
  type StorefrontNewsDto,
  type StorefrontNewsPageDto,
  storefrontNewsPageSchema,
  type StorefrontNewsQuery,
  storefrontNewsQuerySchema,
  storefrontNewsSchema,
} from '../content/news.contract.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus) =>
  ({ status, standardSchema: apiErrorSchema }) as const;

/** Published news of the network (CNT-06). */
@ApiTags('storefront')
@Controller('storefront/news')
export class StorefrontNewsController {
  constructor(private readonly news: LiveNewsService) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Published news, the latest first',
    description: 'Public. By the time each first became live.',
  })
  @ApiQuery(localeApiQuery)
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)`,
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description: '`nextCursor` of the previous page',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontNewsPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async list(
    @Query({ schema: storefrontNewsQuerySchema }) query: StorefrontNewsQuery,
  ): Promise<StorefrontNewsPageDto> {
    const { items, nextCursor } = await this.news.list(query);
    return { items: items.map(withTimes), nextCursor };
  }

  @Get(':slug')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'One published news item by its address',
    description:
      'Public. A draft, news before its time and unpublished news are 404.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({ status: HttpStatus.OK, standardSchema: storefrontNewsSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async one(
    @Param('slug', { schema: storefrontSlugSchema }) slug: string,
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontNewsDto> {
    return withTimes(await this.news.get(slug, query.locale));
  }
}

const withTimes = <T extends { publishedAt: Date; updatedAt: Date }>(
  item: T,
) => ({
  ...item,
  publishedAt: item.publishedAt.toISOString(),
  updatedAt: item.updatedAt.toISOString(),
});
