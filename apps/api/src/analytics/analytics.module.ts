import { Module } from '@nestjs/common';
import { AnalyticsRefresher } from './analytics-refresher.service.js';
import { RealtimeSales } from './realtime-sales.service.js';

/**
 * Read model for the owner's dashboards (ANL-01): materialized views of
 * sales, returns and waste per day and location, refreshed in the background,
 * and the real-time sales rollup fed by `orders.sale-posted` (ANL-02).
 * Both read other modules' tables, read-only: the one documented exception
 * to module isolation.
 */
@Module({
  providers: [AnalyticsRefresher, RealtimeSales],
  exports: [AnalyticsRefresher, RealtimeSales],
})
export class AnalyticsModule {}
