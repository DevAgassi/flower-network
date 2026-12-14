import { Module } from '@nestjs/common';
import { AnalyticsRefresher } from './analytics-refresher.service.js';

/**
 * Read model for the owner's dashboards (ANL-01): materialized views of
 * sales, returns and waste per day and location, refreshed in the background.
 * The views read other modules' tables, read-only: the one documented
 * exception to module isolation.
 */
@Module({
  providers: [AnalyticsRefresher],
  exports: [AnalyticsRefresher],
})
export class AnalyticsModule {}
