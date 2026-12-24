import { Body, Controller, Get, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';
import { toLoginResponse } from './auth.controller.js';
import { Public } from './auth.decorators.js';
import {
  type CreateFirstOwnerRequest,
  createFirstOwnerRequestSchema,
  type LoginResponse,
  loginResponseSchema,
  type SetupState,
  setupStateSchema,
} from './identity.contract.js';
import { SetupService } from './setup.service.js';

/** First-run setup: public, because nobody can sign in yet. */
@ApiTags('setup')
@Controller('setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Public()
  @Get()
  @RateLimit(['read'])
  @ApiOperation({ summary: 'Whether the network has its first owner' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: setupStateSchema })
  async state(): Promise<SetupState> {
    return { ownerExists: await this.setup.ownerExists() };
  }

  @Public()
  @Post('owner')
  @RateLimit(['login'])
  @ApiOperation({
    summary: 'Create the first owner and sign them in',
    description:
      'Works only while the network has no owner, with the one-time code printed by the `setup:code` command.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: loginResponseSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'The code is wrong, used or expired (`code: setup_code_invalid`)',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'An owner exists (`code: already_set_up`), or another staff member has this email (`code: email_taken`)',
    standardSchema: apiErrorSchema,
  })
  async createOwner(
    @Body({ schema: createFirstOwnerRequestSchema })
    body: CreateFirstOwnerRequest,
  ): Promise<LoginResponse> {
    return toLoginResponse(await this.setup.createOwner(body));
  }
}
