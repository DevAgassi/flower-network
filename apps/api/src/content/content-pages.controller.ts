import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { MAX_PAGE_SIZE } from '../openapi/pagination.contract.js';
import { ImageUpload, type UploadedImage } from '../storage/image-upload.js';
import { ContentMediaService } from './content-media.service.js';
import {
  ContentPagesService,
  type PageSummary,
  type PageView,
  type RevisionView,
} from './content-pages.service.js';
import {
  contentKindSchema,
  type ContentMediaDto,
  contentMediaSchema,
  type ContentPageDto,
  type ContentPagePageDto,
  contentPagePageSchema,
  contentPageSchema,
  type ContentPageSummaryDto,
  type ContentPreviewDto,
  contentPreviewSchema,
  type CreateContentPageRequest,
  createContentPageRequestSchema,
  type CreatePreviewRequest,
  createPreviewRequestSchema,
  type DraftVersionQuery,
  draftVersionQuerySchema,
  type ListContentPagesQuery,
  listContentPagesQuerySchema,
  pageIdSchema,
  pageLocaleSchema,
  type PublishRequest,
  publishRequestSchema,
  type RevisionDto,
  type SaveDraftRequest,
  saveDraftRequestSchema,
  type UpdateContentPageRequest,
  updateContentPageRequestSchema,
} from './content.contract.js';
import { PagePreviewsService } from './page-previews.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const page = (status: HttpStatus = HttpStatus.OK) =>
  ({ status, standardSchema: contentPageSchema }) as const;

const toRevision = (revision: RevisionView | null): RevisionDto | null =>
  revision && { ...revision, publishAt: revision.publishAt.toISOString() };

function summaryFields({ page, live, scheduled }: PageSummary) {
  const newest = scheduled ?? live;
  return {
    id: page.id,
    // News is a kind of the database, not of this API yet (CNT-06).
    kind: page.kind as ContentPageSummaryDto['kind'],
    slug: page.slug,
    rubricId: page.rubricId,
    status: live ? 'published' : scheduled ? 'scheduled' : 'draft',
    live: toRevision(live),
    scheduled: toRevision(scheduled),
    draftVersion: page.draftVersion,
    changed: newest?.draftVersion !== page.draftVersion,
    footerPosition: page.footerPosition,
    updatedAt: page.updatedAt.toISOString(),
  } as const;
}

function toSummary(summary: PageSummary): ContentPageSummaryDto {
  const { base, translations } = summary.page.draft;
  return {
    ...summaryFields(summary),
    title: base.title,
    locales: Object.keys(translations).sort(),
  };
}

function toDto(view: PageView): ContentPageDto {
  const { page, media, slugLocked, links } = view;
  return {
    ...summaryFields(view),
    slugLocked,
    draft: page.draft,
    media,
    links,
  };
}

/** Pages (CNT-01) and articles (CNT-04) that staff write: owner and admin. */
@ApiTags('content')
@Controller('content/pages')
export class ContentPagesController {
  constructor(
    private readonly pages: ContentPagesService,
    private readonly media: ContentMediaService,
    private readonly previews: PagePreviewsService,
  ) {}

  @Get()
  @RequirePermission('content:manage')
  @ApiOperation({ summary: 'Content pages of one kind, newest first' })
  @ApiQuery({
    name: 'kind',
    required: false,
    enum: contentKindSchema.options,
    description: 'Pages (default) or articles',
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
  @ApiResponse({ status: HttpStatus.OK, standardSchema: contentPagePageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async list(
    @Query({ schema: listContentPagesQuerySchema })
    query: ListContentPagesQuery,
  ): Promise<ContentPagePageDto> {
    const { items, nextCursor } = await this.pages.list(query);
    return { items: items.map(toSummary), nextCursor };
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiOperation({
    summary:
      'Create a page or an article with an empty draft, a page also with the text of a template',
    description: 'Visitors see nothing until it is published.',
  })
  @ApiResponse(page(HttpStatus.CREATED))
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Also `reserved_slug`, `rubric_required`, `unknown_rubric`, `wrong_kind`',
    ),
  )
  @ApiResponse(error(HttpStatus.CONFLICT, '`slug_taken`'))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: createContentPageRequestSchema })
    body: CreateContentPageRequest,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.create(user, body));
  }

  @Get(':id')
  @RequirePermission('content:manage')
  @ApiOperation({ summary: 'A page with its draft and photos' })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async get(
    @Param('id', { schema: pageIdSchema }) id: string,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.get(id));
  }

  @Patch(':id')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary:
      'Change the address of a page, its place in the footer, or the rubric and links of an article',
    description:
      'What is not a part of the draft: works at once. The address only until the page has been live, so links to it never break.',
  })
  @ApiResponse(page())
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Also `reserved_slug`, `wrong_kind`, `unknown_rubric`, `unknown_tag`, `unknown_category`, `unknown_product`, `unknown_link`',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, '`slug_taken` or `slug_locked`'))
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: pageIdSchema }) id: string,
    @Body({ schema: updateContentPageRequestSchema })
    body: UpdateContentPageRequest,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.update(user, id, body));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Delete a page that visitors cannot open',
    description: 'Its history and photos go too; this cannot be undone.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(HttpStatus.CONFLICT, '`page_is_public`: published or scheduled'),
  )
  async remove(
    @Param('id', { schema: pageIdSchema }) id: string,
  ): Promise<void> {
    await this.pages.remove(id);
  }

  @Put(':id/draft')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Save the default version of the draft',
    description:
      'The whole version is replaced. It may be unfinished: empty fields are allowed until the page is published.',
  })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Also `unknown_media`'))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, '`draft_changed`'))
  async saveDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: pageIdSchema }) id: string,
    @Body({ schema: saveDraftRequestSchema }) body: SaveDraftRequest,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.saveDraft(user, id, null, body));
  }

  @Put(':id/draft/:locale')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Save the version of a language',
    description:
      'A whole page of its own, with its own blocks. A language without one shows the default version.',
  })
  @ApiResponse(page())
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      'Also `unknown_media` and `unsupported_locale`',
    ),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, '`draft_changed`'))
  async saveTranslation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: pageIdSchema }) id: string,
    @Param('locale', { schema: pageLocaleSchema }) locale: string,
    @Body({ schema: saveDraftRequestSchema }) body: SaveDraftRequest,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.saveDraft(user, id, locale, body));
  }

  @Delete(':id/draft/:locale')
  @RequirePermission('content:manage')
  @ApiOperation({ summary: 'Delete the version of a language from the draft' })
  @ApiQuery({
    name: 'version',
    required: true,
    type: Number,
    description: 'Version of the draft the change was made from',
  })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such page or language'))
  @ApiResponse(error(HttpStatus.CONFLICT, '`draft_changed`'))
  async removeTranslation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: pageIdSchema }) id: string,
    @Param('locale', { schema: pageLocaleSchema }) locale: string,
    @Query({ schema: draftVersionQuerySchema }) query: DraftVersionQuery,
  ): Promise<ContentPageDto> {
    return toDto(
      await this.pages.removeTranslation(user, id, locale, query.version),
    );
  }

  @Post(':id/preview')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Make a link that shows the draft on the storefront',
    description:
      'Works for 24 hours without signing in, for this page only. It always shows the last saved draft.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: contentPreviewSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Also `unsupported_locale`'))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`storefront_url_missing`: the API does not know the address of the storefront',
    ),
  )
  async preview(
    @Param('id', { schema: pageIdSchema }) id: string,
    @Body({ schema: createPreviewRequestSchema }) body: CreatePreviewRequest,
  ): Promise<ContentPreviewDto> {
    const { url, expiresAt } = await this.previews.create(id, body.locale);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Publish the draft now or at a time',
    description:
      'Visitors get a copy of the draft; later changes of the draft do not reach them. A revision that still waits for its time is replaced by this one. Repeating the call for a draft that is already live changes nothing.',
  })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Also `invalid_publish_at`'))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`draft_changed`, or `page_not_ready` with `problems`: empty fields and categories that are gone, in every language',
    ),
  )
  async publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: pageIdSchema }) id: string,
    @Body({ schema: publishRequestSchema }) body: PublishRequest,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.publish(user, id, body));
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Take a page down',
    description:
      'Its address answers 404 and a waiting revision is cancelled. The draft stays.',
  })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async unpublish(
    @Param('id', { schema: pageIdSchema }) id: string,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.unpublish(id));
  }

  @Delete(':id/schedule')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Cancel the revision that waits for its time',
    description: 'What visitors see now stays.',
  })
  @ApiResponse(page())
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async cancelSchedule(
    @Param('id', { schema: pageIdSchema }) id: string,
  ): Promise<ContentPageDto> {
    return toDto(await this.pages.cancelSchedule(id));
  }

  @Post(':id/media')
  @RequirePermission('content:manage')
  @ImageUpload()
  @ApiOperation({
    summary: 'Upload a photo for the blocks of a page',
    description:
      'JPEG, PNG or WebP up to 15 MB, detected from the bytes. Re-encoded as WebP, at most 2048 px, metadata removed. `400` carries a `code`: `unsupported_image`, `image_too_large`, `media_limit_reached`.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: contentMediaSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'No file, or a refused one'))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async upload(
    @Param('id', { schema: pageIdSchema }) id: string,
    @UploadedFile() file: UploadedImage | undefined,
  ): Promise<ContentMediaDto> {
    if (!file) throw new BadRequestException('The file field is required');
    return this.media.upload(id, file.buffer);
  }

  @Delete(':id/media/:mediaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Delete a photo that no version of the page shows',
    description:
      'The row goes at once; the stored object is removed afterwards through the outbox.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'No such page or photo'))
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`media_in_use`: the draft or a revision shows it',
    ),
  )
  async removeMedia(
    @Param('id', { schema: pageIdSchema }) id: string,
    @Param('mediaId', { schema: pageIdSchema }) mediaId: string,
  ): Promise<void> {
    await this.media.remove(id, mediaId);
  }
}
