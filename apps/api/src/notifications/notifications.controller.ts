import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { DATABASE, type Database } from '../database/database.module.js';
import { CurrentUser, RequirePermission } from '../identity/auth.decorators.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { AppConfigService } from '../config/app-config.module.js';
import {
  type SendTestEmailDto,
  sendTestEmailSchema,
  type TestEmailResultDto,
  testEmailResultSchema,
} from './notifications.contract.js';
import { Notifications } from './notifications.service.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly notifications: Notifications,
    private readonly config: AppConfigService,
  ) {}

  @Post('test')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth()
  @RequirePermission('settings:manage')
  @ApiOperation({
    summary: 'Send a test email',
    description:
      "Queues the `staff.test` message to `email` (default: the signed-in user) in the user's language, to check the SMTP settings after a deploy. Answers `202` at once; the mail goes out through the outbox, so read the result in the mailbox (locally: Mailpit, http://localhost:8025).",
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    standardSchema: testEmailResultSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async sendTest(
    @Body({ schema: sendTestEmailSchema }) body: SendTestEmailDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TestEmailResultDto> {
    const id = await this.db.transaction((tx) =>
      this.notifications.enqueue(tx, {
        template: 'staff.test',
        recipient: body.email ?? user.email,
        locale:
          user.locale ?? this.config.get('DEFAULT_LOCALE', { infer: true }),
        variables: { name: user.name },
      }),
    );
    return { queued: id !== null };
  }
}
