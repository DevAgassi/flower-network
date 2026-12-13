import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppConfigService } from '../config/app-config.module.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { FiscalDocuments } from './fiscal-documents.service.js';

/**
 * Closes the online register's shift (FSC-02) once its business day has ended
 * or it has been open 23 hours, so the Z-report is made every day and a shift
 * never reaches the 24-hour limit of a PRRO shift. Runs every minute where
 * the outbox relay runs, like the registration sweep. The next online receipt
 * closes a stale shift as well, should this job not run.
 */
@Injectable()
export class OnlineShiftCloser {
  private readonly logger = new Logger(OnlineShiftCloser.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly documents: FiscalDocuments,
    private readonly config: AppConfigService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'fiscal-online-shift-close' })
  async run(): Promise<void> {
    if (this.config.get('OUTBOX_RELAY', { infer: true }) === 'off') return;
    try {
      const closed = await this.closeStale();
      if (closed) {
        this.logger.log(`Online fiscal shift closed: shift_close ${closed}`);
      }
    } catch (error) {
      this.logger.error(
        `Closing the online fiscal shift failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** The `shift_close` document id, or null when no shift was stale. */
  async closeStale(): Promise<string | null> {
    return this.db.transaction((tx) => this.documents.closeOnlineShift(tx));
  }
}
