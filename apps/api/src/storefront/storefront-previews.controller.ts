import {
  BadRequestException,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  Header,
  HttpStatus,
  Query,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  PREVIEW_TOKEN_HEADER,
  previewTokenSchema,
  type StorefrontContentPageDto,
  storefrontContentPageSchema,
  type StorefrontPageQuery,
  storefrontPageQuerySchema,
} from '../content/content.contract.js';
import { PagePreviewsService } from '../content/page-previews.service.js';
import { localeApiQuery } from '../i18n/translations.contract.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus) =>
  ({ status, standardSchema: apiErrorSchema }) as const;

/** The preview token header, not a part of the address: addresses are logged. */
const PreviewToken = createParamDecorator(
  (_: unknown, context: ExecutionContext): string => {
    const value = context.switchToHttp().getRequest<Request>().headers[
      PREVIEW_TOKEN_HEADER
    ];
    const parsed = previewTokenSchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException('X-Preview-Token is missing or malformed');
    }
    return parsed.data;
  },
);

/** Drafts of content pages behind a secret link (CNT-02). */
@ApiTags('storefront')
@Controller('storefront/preview')
export class StorefrontPreviewsController {
  constructor(private readonly previews: PagePreviewsService) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The draft of a page by the token of its preview link',
    description:
      'Public for whoever has the link. 404 when the link has expired or the page is deleted.',
  })
  @ApiHeader({
    name: 'X-Preview-Token',
    required: true,
    description: 'The last part of the preview link',
  })
  @ApiQuery(localeApiQuery)
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: storefrontContentPageSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async preview(
    @PreviewToken() token: string,
    @Query({ schema: storefrontPageQuerySchema }) query: StorefrontPageQuery,
  ): Promise<StorefrontContentPageDto> {
    const page = await this.previews.open(token, query.locale);
    return { ...page, updatedAt: page.updatedAt.toISOString() };
  }
}
