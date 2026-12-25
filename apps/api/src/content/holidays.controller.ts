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
  type CreateHolidayRequest,
  createHolidayRequestSchema,
  type HolidayDto,
  holidayIdSchema,
  type HolidayImportDto,
  holidayImportSchema,
  type HolidayListDto,
  holidayListSchema,
  holidaySchema,
  type UpdateHolidayRequest,
  updateHolidayRequestSchema,
} from './holidays.contract.js';
import { HolidaysService, type HolidayView } from './holidays.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const LINK_CODES = '`unknown_category`, `unknown_article`, `unknown_link`';

const toDto = ({
  id,
  name,
  description,
  rule,
  nextDate,
  taxonId,
  articleId,
  shown,
  translations,
}: HolidayView) =>
  ({
    id,
    name,
    description,
    rule,
    nextDate,
    taxonId,
    articleId,
    shown,
    translations,
  }) as HolidayDto;

/** The holiday calendar (CNT-05): owner and admin. */
@ApiTags('content')
@Controller('content/holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Holidays of the country of the network',
    description: 'Hidden ones too, the nearest first.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: holidayListSchema })
  async list(): Promise<HolidayListDto> {
    const { items, ...rest } = await this.holidays.list();
    return { ...rest, items: items.map(toDto) };
  }

  @Post()
  @RequirePermission('content:manage')
  @ApiOperation({ summary: 'Add a holiday' })
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: holidaySchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST, `Also ${LINK_CODES}`))
  async create(
    @Body({ schema: createHolidayRequestSchema }) body: CreateHolidayRequest,
  ): Promise<HolidayDto> {
    return toDto(await this.holidays.create(body));
  }

  @Post('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Add the holidays of the ready list that are missing',
    description:
      'Safe to repeat: what is in the calendar stays as staff left it. Adds nothing for a country without a list.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: holidayImportSchema })
  async import(): Promise<HolidayImportDto> {
    return { added: await this.holidays.addReady() };
  }

  @Patch(':id')
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Change, translate, hide or show a holiday',
    description: TRANSLATIONS_NOTE,
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: holidaySchema })
  @ApiResponse(
    error(HttpStatus.BAD_REQUEST, `Also \`unsupported_locale\`, ${LINK_CODES}`),
  )
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async update(
    @Param('id', { schema: holidayIdSchema }) id: string,
    @Body({ schema: updateHolidayRequestSchema }) body: UpdateHolidayRequest,
  ): Promise<HolidayDto> {
    return toDto(await this.holidays.update(id, body));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('content:manage')
  @ApiOperation({
    summary: 'Delete a holiday',
    description:
      'One of the ready list comes back with the next import; hide it to keep it away.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND))
  async remove(
    @Param('id', { schema: holidayIdSchema }) id: string,
  ): Promise<void> {
    await this.holidays.remove(id);
  }
}
