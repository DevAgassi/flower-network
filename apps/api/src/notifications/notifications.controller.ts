import {
  BadRequestException,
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
import { SettingsService } from '../settings/settings.service.js';
import {
  type SendTestNotificationDto,
  sendTestNotificationSchema,
  type TestNotificationResultDto,
  testNotificationResultSchema,
} from './notifications.contract.js';
import { Notifications } from './notifications.service.js';
import { toMobileNumber } from './phone-number.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly notifications: Notifications,
    private readonly config: AppConfigService,
    private readonly settings: SettingsService,
  ) {}

  @Post('test')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth()
  @RequirePermission('settings:manage')
  @ApiOperation({
    summary: 'Send a test message',
    description:
      "Queues the `staff.test` message to `email` (default: the signed-in user) or to `phone`, in the user's language, to check the mail or SMS settings after a deploy. Answers `202` at once; the message goes out through the outbox, so read the result in the mailbox or on the phone (locally: Mailpit, http://localhost:8025). `400` for a phone that is not a mobile number.",
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    standardSchema: testNotificationResultSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  async sendTest(
    @Body({ schema: sendTestNotificationSchema }) body: SendTestNotificationDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TestNotificationResultDto> {
    if (body.phone !== undefined) {
      const { country } = await this.settings.read();
      if (!toMobileNumber(body.phone, country)) {
        throw new BadRequestException('Not a mobile phone number');
      }
    }
    const id = await this.db.transaction((tx) =>
      this.notifications.enqueue(tx, {
        template: 'staff.test',
        to:
          body.phone !== undefined
            ? { phone: body.phone }
            : { email: body.email ?? user.email },
        locale:
          user.locale ?? this.config.get('DEFAULT_LOCALE', { infer: true }),
        variables: { name: user.name },
      }),
    );
    return { queued: id !== null };
  }
}
