import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { CurrentUser, Public } from './auth.decorators.js';
import { AuthService, type LoginResult } from './auth.service.js';
import type { AuthenticatedUser } from './authenticated-user.js';
import {
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  type LoginRequest,
  loginRequestSchema,
  type LoginResponse,
  loginResponseSchema,
  type StaffUser,
  staffUserSchema,
  type UpdateMeRequest,
  updateMeRequestSchema,
} from './identity.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @RateLimit(
    ['login'],
    'Also after too many failed attempts for this email or IP, for 15 minutes.',
  )
  @ApiOperation({ summary: 'Sign in a staff user and start a session' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: loginResponseSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Wrong email or password (the same for both)',
    standardSchema: apiErrorSchema,
  })
  async login(
    @Body({ schema: loginRequestSchema }) body: LoginRequest,
    @Req() request: Request,
  ): Promise<LoginResponse> {
    return toLoginResponse(
      await this.auth.login(body.email, body.password, request.ip ?? 'unknown'),
    );
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'End the current session' })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Session ended' })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    standardSchema: apiErrorSchema,
  })
  async logout(@Req() request: Request): Promise<void> {
    if (request.sessionToken) await this.auth.logout(request.sessionToken);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'The signed-in staff user, their role, permissions and locations',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: staffUserSchema })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    standardSchema: apiErrorSchema,
  })
  me(@CurrentUser() user: AuthenticatedUser): StaffUser {
    return toStaffUser(user);
  }

  @Patch('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update the signed-in user (own UI language)',
    description:
      'Any signed-in user edits only their own profile, so no permission is required.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: staffUserSchema })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'The locale is not one of the configured locales',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    standardSchema: apiErrorSchema,
  })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: updateMeRequestSchema }) body: UpdateMeRequest,
  ): Promise<StaffUser> {
    return toStaffUser(await this.auth.updateLocale(user, body.locale));
  }

  @Post('me/password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change the own password',
    description:
      'Any signed-in user changes only their own password, so no permission is required. Ends every session of the user, also this one; go on with the token of the answer.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: loginResponseSchema })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'The new password is shorter than 12 characters or the same as the current one',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'The current password is wrong (`wrong_password`)',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description:
      'Too many wrong passwords for this user or IP, counted together with failed sign-ins',
    standardSchema: apiErrorSchema,
  })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body({ schema: changePasswordRequestSchema }) body: ChangePasswordRequest,
    @Req() request: Request,
  ): Promise<LoginResponse> {
    return toLoginResponse(
      await this.auth.changePassword(user, body, request.ip ?? 'unknown'),
    );
  }
}

/** The answer of every route that starts a staff session. */
export function toLoginResponse(result: LoginResult): LoginResponse {
  return {
    token: result.token,
    expiresAt: result.expiresAt.toISOString(),
    user: toStaffUser(result.user),
  };
}

function toStaffUser(user: AuthenticatedUser): StaffUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    permissions: [...user.permissions],
    locations: user.locations === 'all' ? 'all' : [...user.locations],
    locale: user.locale,
  };
}
