import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { storefrontSlugSchema } from '../catalog/storefront.contract.js';
import {
  type ListStorefrontPagesQuery,
  listStorefrontPagesQuerySchema,
  type StorefrontContentPageDto,
  type StorefrontContentPageListDto,
  storefrontContentPageListSchema,
  storefrontContentPageSchema,
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import { LivePagesService } from '../content/live-pages.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Published content pages for the storefront (CNT-01). */
@ApiTags('storefront')
@Controller('storefront/pages')
export class StorefrontContentController {
  constructor(private readonly pages: LivePagesService) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Published pages for the sitemap, newest first',
    description: 'Public. Only pages whose time has come.',
  })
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
    format: 'uuid',
    description: '`nextCursor` of the previous page',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontContentPageListSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async list(
    @Query({ schema: listStorefrontPagesQuerySchema })
    query: ListStorefrontPagesQuery,
  ): Promise<StorefrontContentPageListDto> {
    const { items, nextCursor } = await this.pages.list(query);
    return {
      items: items.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
      nextCursor,
    };
  }

  @Get(':slug')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'One published page by its address',
    description:
      'Public. A draft, a page before its time and an unpublished one are 404.',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontContentPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async page(
    @Param('slug', { schema: storefrontSlugSchema }) slug: string,
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontContentPageDto> {
    const page = await this.pages.get(slug, query.locale);
    return { ...page, updatedAt: page.updatedAt.toISOString() };
  }
}
