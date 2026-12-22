import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Captcha } from '../captcha/captcha.service.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { CustomerAuth } from './customer.guard.js';
import {
  type CaptchaWidgetDto,
  captchaWidgetSchema,
  customerSessionSchema,
  type CustomerSessionDto,
  type RequestLinkBody,
  requestLinkSchema,
  type VerifyLinkBody,
  verifyLinkSchema,
} from './customers.contract.js';
import { toCustomerDto } from './customers.controller.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** Passwordless sign-in of storefront customers (IAM-03). */
@ApiTags('customer-auth')
@Controller('customer-auth')
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly captcha: Captcha,
  ) {}

  @Get('captcha')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'The captcha the sign-in form has to show',
    description:
      'Public. With a provider other than `none`, `POST /customer-auth/link` needs a `captchaToken` from its widget.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: captchaWidgetSchema })
  captchaWidget(): CaptchaWidgetDto {
    return this.captcha.widget();
  }

  @Post('link')
  @RateLimit(['link-send'], 'Also at most 3 links per email in 15 minutes.')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a one-time sign-in link to an email',
    description:
      'Public. Emails a link valid for 15 minutes and for one use; earlier links stay valid. The answer is the same whether the account exists.',
  })
  @ApiResponse({ status: HttpStatus.ACCEPTED, description: 'Link queued' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      'The captcha is on and `captchaToken` is missing, wrong, expired or already used',
    ),
  )
  async requestLink(
    @Body({ schema: requestLinkSchema }) body: RequestLinkBody,
  ): Promise<void> {
    await this.auth.requestLink(body);
  }

  @Post('verify')
  @RateLimit(['write'])
  @Public()
  @ApiOperation({
    summary:
      'Sign in with the link token; the first sign-in creates the account',
    description:
      'Public. An unknown, used or expired link answers `401`. The token is 256 random bits, so there is no attempt limit beyond the general `write` limit.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: customerSessionSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.UNAUTHORIZED, 'Invalid or expired link'))
  async verify(
    @Body({ schema: verifyLinkSchema }) body: VerifyLinkBody,
  ): Promise<CustomerSessionDto> {
    const result = await this.auth.verify(body.token);
    return {
      token: result.token,
      expiresAt: result.expiresAt.toISOString(),
      customer: toCustomerDto(result.customer),
      ...(result.returnTo ? { returnTo: result.returnTo } : {}),
    };
  }

  @Post('logout')
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the current customer session' })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Session ended' })
  async logout(@Req() request: Request): Promise<void> {
    if (request.customerToken) await this.auth.logout(request.customerToken);
  }
}
