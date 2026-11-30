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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { TRANSLATIONS_NOTE } from '../i18n/translations.contract.js';
import { RequirePermission } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import {
  type CreateOptionTypeRequest,
  createOptionTypeRequestSchema,
  type CreateOptionValueRequest,
  createOptionValueRequestSchema,
  type OptionTypeDto,
  optionTypeIdSchema,
  optionTypeSchema,
  type OptionValueDto,
  optionValueIdSchema,
  optionValueSchema,
  type UpdateOptionTypeRequest,
  updateOptionTypeRequestSchema,
  type UpdateOptionValueRequest,
  updateOptionValueRequestSchema,
} from './catalog.contract.js';
import {
  type OptionTypeWithValues,
  type OptionValueView,
  OptionTypeService,
} from './option-types.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Option types: every staff member reads, owner and admin manage. */
@ApiTags('catalog')
@Controller('option-types')
export class OptionTypesController {
  constructor(private readonly options: OptionTypeService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'All option types with their values (Length, Size, …)',
    description: 'By position; the values of each type by position too.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: optionTypeSchema.array(),
  })
  @ApiResponse(error(HttpStatus.UNAUTHORIZED))
  async list(): Promise<OptionTypeDto[]> {
    return (await this.options.list()).map(toOptionTypeDto);
  }

  @Post()
  @RequirePermission('catalog:manage')
  @ApiOperation({ summary: 'Create an option type' })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: optionTypeSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Slug already used'))
  async create(
    @Body({ schema: createOptionTypeRequestSchema })
    body: CreateOptionTypeRequest,
  ): Promise<OptionTypeDto> {
    return toOptionTypeDto(await this.options.createType(body));
  }

  @Patch(':id')
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Change an option type',
    description: TRANSLATIONS_NOTE,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: optionTypeSchema })
  @ApiResponse(
    error(HttpStatus.BAD_REQUEST, 'Invalid body or unsupported_locale'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Slug already used'))
  async update(
    @Param('id', { schema: optionTypeIdSchema }) id: string,
    @Body({ schema: updateOptionTypeRequestSchema })
    body: UpdateOptionTypeRequest,
  ): Promise<OptionTypeDto> {
    return toOptionTypeDto(await this.options.updateType(id, body));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Delete an option type with its values (soft delete)',
    description: 'Not allowed while a product uses the option type.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Used by a product'))
  async remove(
    @Param('id', { schema: optionTypeIdSchema }) id: string,
  ): Promise<void> {
    await this.options.removeType(id);
  }

  @Post(':id/values')
  @RequirePermission('catalog:manage')
  @ApiOperation({ summary: 'Add a value to an option type' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: optionValueSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Slug already used in the type'))
  async createValue(
    @Param('id', { schema: optionTypeIdSchema }) id: string,
    @Body({ schema: createOptionValueRequestSchema })
    body: CreateOptionValueRequest,
  ): Promise<OptionValueDto> {
    return toOptionValueDto(await this.options.createValue(id, body));
  }
}

/** One option value: rename, reorder, delete. */
@ApiTags('catalog')
@Controller('option-values')
export class OptionValuesController {
  constructor(private readonly options: OptionTypeService) {}

  @Patch(':id')
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Change an option value',
    description: TRANSLATIONS_NOTE,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: optionValueSchema })
  @ApiResponse(
    error(HttpStatus.BAD_REQUEST, 'Invalid body or unsupported_locale'),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Slug already used in the type'))
  async update(
    @Param('id', { schema: optionValueIdSchema }) id: string,
    @Body({ schema: updateOptionValueRequestSchema })
    body: UpdateOptionValueRequest,
  ): Promise<OptionValueDto> {
    return toOptionValueDto(await this.options.updateValue(id, body));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('catalog:manage')
  @ApiOperation({
    summary: 'Delete an option value (soft delete)',
    description: 'Not allowed while a variant has the value.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  @ApiResponse(error(HttpStatus.CONFLICT, 'Used by a variant'))
  async remove(
    @Param('id', { schema: optionValueIdSchema }) id: string,
  ): Promise<void> {
    await this.options.removeValue(id);
  }
}

function toOptionValueDto(value: OptionValueView): OptionValueDto {
  return {
    id: value.id,
    optionTypeId: value.optionTypeId,
    name: value.name,
    slug: value.slug,
    position: value.position,
    translations: value.translations,
  };
}

function toOptionTypeDto(type: OptionTypeWithValues): OptionTypeDto {
  return {
    id: type.id,
    name: type.name,
    slug: type.slug,
    position: type.position,
    translations: type.translations,
    values: type.values.map(toOptionValueDto),
  };
}
