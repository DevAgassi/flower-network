import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { TRANSLATIONS_NOTE } from '../i18n/translations.contract.js';
import { RequirePermission } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import {
  type ContentTopicDto,
  type ContentTopicListDto,
  contentTopicListSchema,
  contentTopicSchema,
  type CreateContentTopicRequest,
  createContentTopicRequestSchema,
  topicIdSchema,
  type UpdateContentTopicRequest,
  updateContentTopicRequestSchema,
} from './articles.contract.js';
import {
  ContentTopicsService,
  type TopicView,
} from './content-topics.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const toDto = ({
  id,
  kind,
  slug,
  name,
  position,
  translations,
}: TopicView): ContentTopicDto => ({
  id,
  kind,
  slug,
  name,
  position,
  translations,
});

/** Rubrics and tags of articles (CNT-04): owner and admin. */
@ApiTags('content')
@Controller('content/topics')
export class ContentTopicsController {
  constructor(private readonly topics: ContentTopicsService) {}

  @Get()
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'All rubrics and tags of articles',
    description: 'Rubrics first; each kind by position, then by name.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: contentTopicListSchema,
  })
  async list(): Promise<ContentTopicListDto> {
    return { items: (await this.topics.list()).map(toDto) };
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiOperation({ summary: 'Create a rubric or a tag' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: contentTopicSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.CONFLICT, '`slug_taken`'))
  async create(
    @Body({ schema: createContentTopicRequestSchema })
    body: CreateContentTopicRequest,
  ): Promise<ContentTopicDto> {
    return toDto(await this.topics.create(body));
  }

  @Patch(':id')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Rename, translate or move a rubric or a tag',
    description: TRANSLATIONS_NOTE,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: contentTopicSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, 'Also `unsupported_locale`'))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async update(
    @Param('id', { schema: topicIdSchema }) id: string,
    @Body({ schema: updateContentTopicRequestSchema })
    body: UpdateContentTopicRequest,
  ): Promise<ContentTopicDto> {
    return toDto(await this.topics.update(id, body));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Delete a rubric or a tag',
    description:
      'A tag is taken off its articles. A rubric is deleted only when no article is in it, drafts included.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, '`rubric_in_use`'))
  async remove(
    @Param('id', { schema: topicIdSchema }) id: string,
  ): Promise<void> {
    await this.topics.remove(id);
  }
}
