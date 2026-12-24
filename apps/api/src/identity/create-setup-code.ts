import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { runOrExit } from '../bootstrap.js';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { SessionStore } from './session.store.js';
import { SETUP_CODE_TTL_SECONDS, SetupCodeStore } from './setup-code.store.js';
import { UsersService } from './users.service.js';

/** Only what issuing a code needs: no HTTP, no outbox relay, no jobs. */
@Module({
  imports: [AppConfigModule, DatabaseModule, RedisModule],
  providers: [UsersService, SessionStore, SetupCodeStore],
})
class CreateSetupCodeModule {}

/**
 * Prints the one-time code of the first-run setup
 * (`pnpm --filter @flower/api setup:code`). The owner types it on the
 * `/setup` page of the admin. A new code replaces the previous one.
 */
await runOrExit(async () => {
  const app = await NestFactory.createApplicationContext(
    CreateSetupCodeModule,
    { abortOnError: false, logger: ['warn', 'fatal'] },
  );
  try {
    if (await app.get(UsersService).ownerExists()) {
      throw new Error('The network already has an owner: sign in to the admin');
    }
    const code = await app.get(SetupCodeStore).issue();
    console.log(
      `Setup code (works once, for ${SETUP_CODE_TTL_SECONDS / 3600} hours): ${code}\nOpen the admin and type it there.`,
    );
  } finally {
    await app.close();
  }
});
