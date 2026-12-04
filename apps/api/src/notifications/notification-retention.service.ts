import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { asc, inArray, lt } from 'drizzle-orm';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { notifications } from './notifications.schema.js';

/**
 * How long a notification is kept. The recipient is personal data; after this
 * time a delivery problem is no longer worth investigating.
 */
export const NOTIFICATION_RETENTION_DAYS = 180;

/** Rows deleted per statement. */
export const NOTIFICATION_RETENTION_BATCH = 1000;

const DAY_MS = 86_400_000;

/**
 * Deletes notifications older than the retention period, once a day. Runs
 * where the outbox relay runs.
 */
@Injectable()
export class NotificationRetention {
  private readonly logger = new Logger(NotificationRetention.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'notification-retention' })
  async run(): Promise<number> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return 0;
    return this.deleteOld(new Date());
  }

  /** Deletes every notification created before the period ending at `now`; returns how many. */
  async deleteOld(now: Date): Promise<number> {
    const before = new Date(
      now.getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS,
    );
    let deleted = 0;
    try {
      for (;;) {
        const due = this.db
          .select({ id: notifications.id })
          .from(notifications)
          .where(lt(notifications.createdAt, before))
          .orderBy(asc(notifications.createdAt))
          .limit(NOTIFICATION_RETENTION_BATCH);
        const rows = await this.db
          .delete(notifications)
          .where(inArray(notifications.id, due))
          .returning({ id: notifications.id });
        deleted += rows.length;
        if (rows.length < NOTIFICATION_RETENTION_BATCH) break;
      }
    } catch (err) {
      this.logger.warn(
        `Notification retention failed after ${deleted} rows: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (deleted) this.logger.log(`Deleted ${deleted} old notifications`);
    return deleted;
  }
}
