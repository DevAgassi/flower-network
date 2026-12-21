import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppConfigService } from '../config/app-config.module.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import {
  DEFAULT_GROUP_LIMITS,
  RATE_LIMIT_POLICY,
  type RateLimitPolicy,
} from './rate-limit.policy.js';
import { RateLimiter, RateLimitMetrics } from './rate-limiter.js';

/**
 * Limits of the public API routes (`@RateLimit(...)`), counted in the shared
 * Redis so they hold across API instances. Registers the global
 * `RateLimitGuard`.
 */
@Module({
  providers: [
    {
      provide: RATE_LIMIT_POLICY,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): RateLimitPolicy => ({
        enabled: config.get('RATE_LIMITS', { infer: true }) === 'on',
        groups: DEFAULT_GROUP_LIMITS,
      }),
    },
    RateLimiter,
    RateLimitMetrics,
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class RateLimitModule {}
