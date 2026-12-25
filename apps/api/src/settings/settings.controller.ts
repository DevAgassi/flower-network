import { Body, Controller, Get, HttpStatus, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import {
  CurrentUser,
  Public,
  RequirePermission,
} from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import {
  type SettingsDto,
  settingsSchema,
  type UpdateSettingsRequest,
  updateSettingsRequestSchema,
} from './settings.contract.js';
import { SettingsService, type SettingsView } from './settings.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Network settings: public read, owner-only write. */
@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'Network settings',
    description:
      'Currency, country, time zone and default language of the installation. Public: the storefront needs them before any login.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: settingsSchema })
  async get(): Promise<SettingsDto> {
    return toDto(await this.settings.get());
  }

  @Patch()
  @ApiBearerAuth()
  @RequirePermission('settings:manage')
  @ApiOperation({
    summary: 'Change the network settings',
    description:
      'Partial body. The currency cannot change once any money is recorded (409 with `code: currency_locked`); the other fields can always change. Set `defaultLocale` to `null` to use the app default.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: settingsSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(HttpStatus.CONFLICT, 'Currency is locked (`code: currency_locked`)'),
  )
  async update(
    @Body({ schema: updateSettingsRequestSchema }) body: UpdateSettingsRequest,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SettingsDto> {
    return toDto(await this.settings.update(body, user.id));
  }
}

function toDto(s: SettingsView): SettingsDto {
  return {
    currency: s.currency,
    country: s.country,
    timeZone: s.timeZone,
    defaultLocale: s.defaultLocale,
    cashRoundingStep: s.cashRoundingStep,
    posDiscountLimitPercent: s.posDiscountLimitPercent,
    configuredAt: s.configuredAt?.toISOString() ?? null,
    currencyLocked: s.currencyLocked,
  };
}
