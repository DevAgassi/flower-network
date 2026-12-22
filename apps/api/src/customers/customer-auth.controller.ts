import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Captcha } from '../captcha/captcha.service.js';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { CustomerAuth, OptionalCustomerGuard } from './customer.guard.js';
import {
  customerSessionSchema,
  type CustomerSessionDto,
  type RequestLinkBody,
  requestLinkSchema,
  type RequestPhoneLinkBody,
  requestPhoneLinkSchema,
  type SignInOptionsDto,
  signInOptionsSchema,
  type VerifyLinkBody,
  verifyLinkSchema,
} from './customers.contract.js';
import { toCustomerDto } from './customers.controller.js';
import type { CustomerSessionRef } from './recent-sign-in.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The session of a request behind `OptionalCustomerGuard`. */
const sessionOf = (request: Request): CustomerSessionRef | undefined =>
  request.customer && request.customerToken
    ? { customerId: request.customer.id, sessionToken: request.customerToken }
    : undefined;

/** The session and the answers shared by both link requests. */
const LinkRequest = () =>
  applyDecorators(
    UseGuards(OptionalCustomerGuard),
    ApiHeader({
      name: 'X-Customer-Token',
      required: false,
      description:
        'Needed for `purpose: contact`: the account that gets the contact. Ignored otherwise',
    }),
    ApiResponse({ status: HttpStatus.ACCEPTED, description: 'Link queued' }),
    ApiResponse(
      error(
        HttpStatus.UNAUTHORIZED,
        '`purpose: contact` without a valid customer token',
      ),
    ),
    ApiResponse(
      error(
        HttpStatus.FORBIDDEN,
        'The captcha is on and `captchaToken` is missing, wrong, expired or already used; with the code `recent_sign_in_required`: `purpose: contact` and a sign-in older than 30 minutes',
      ),
    ),
    ApiResponse(
      error(
        HttpStatus.CONFLICT,
        'This way to sign in is off (`GET /customer-auth/options`)',
      ),
    ),
  );

/** Passwordless sign-in of storefront customers (IAM-03, IAM-05). */
@ApiTags('customer-auth')
@Controller('customer-auth')
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly captcha: Captcha,
  ) {}

  @Get('options')
  @RateLimit(['read'])
  @Public()
  @ApiOperation({
    summary: 'What the sign-in form has to offer: the methods and the captcha',
    description:
      'Public. With a captcha provider other than `none`, both link requests need a `captchaToken` from its widget.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: signInOptionsSchema })
  options(): SignInOptionsDto {
    return { methods: this.auth.methods(), captcha: this.captcha.widget() };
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
  @LinkRequest()
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async requestLink(
    @Body({ schema: requestLinkSchema }) body: RequestLinkBody,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.requestLink(body, sessionOf(request));
  }

  @Post('phone-link')
  @RateLimit(
    ['phone-link'],
    'Also at most 5 links per number in 24 hours, and an hourly limit of the whole network.',
  )
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a one-time sign-in link to a phone by SMS or Viber',
    description:
      "Public. The number must be a mobile one of the network's country. The link works once and for at least 15 minutes; earlier links stay valid. The answer is the same whether the account exists.",
  })
  @LinkRequest()
  @ApiResponse(
    error(
      HttpStatus.BAD_REQUEST,
      "Invalid body, or not a mobile number of the network's country",
    ),
  )
  async requestPhoneLink(
    @Body({ schema: requestPhoneLinkSchema }) body: RequestPhoneLinkBody,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.requestPhoneLink(body, sessionOf(request));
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
