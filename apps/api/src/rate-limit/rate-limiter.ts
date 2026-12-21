import { Inject, Injectable } from '@nestjs/common';
import { Counter, Registry } from '@prometheus-io/client';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import {
  RATE_LIMIT_POLICY,
  type RateLimitGroup,
  type RateLimitPolicy,
} from './rate-limit.policy.js';

/** Redis key of a group's counter for one client address key. */
export const rateLimitKey = (group: RateLimitGroup, client: string): string =>
  `rate:${group}:${client}`;

/** A group whose limit the request went over. */
export interface RateLimitExceeded {
  group: RateLimitGroup;
  /** Seconds until the group's window ends, at least 1. */
  retryAfterSeconds: number;
}

/**
 * Counters of the public route groups in Redis, shared by every API
 * instance. A fixed window per group and client that starts with the
 * client's first request (`INCR`, then `EXPIRE … NX`); rejected requests
 * count too, so a client that keeps hammering stays blocked until the
 * window ends.
 */
@Injectable()
export class RateLimiter {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RATE_LIMIT_POLICY) private readonly policy: RateLimitPolicy,
  ) {}

  /**
   * Counts one request in every group (one round trip) and returns the
   * exceeded group that blocks longest, or undefined. Throws when Redis
   * fails; the caller decides what that means.
   */
  async consume(
    groups: readonly RateLimitGroup[],
    client: string,
  ): Promise<RateLimitExceeded | undefined> {
    if (groups.length === 0) return undefined;
    const multi = this.redis.multi();
    for (const group of groups) {
      const key = rateLimitKey(group, client);
      multi
        .incr(key)
        .expire(key, this.policy.groups[group].windowSeconds, 'NX')
        .pttl(key);
    }
    const results = await multi.exec();
    if (!results) throw new Error('Rate limit transaction was discarded');
    const failed = results.find(([error]) => error);
    if (failed) throw failed[0];

    let exceeded: RateLimitExceeded | undefined;
    groups.forEach((group, index) => {
      const { limit, windowSeconds } = this.policy.groups[group];
      const count = Number(results[index * 3]?.[1]);
      if (count <= limit) return;
      const pttl = Number(results[index * 3 + 2]?.[1]);
      // Rounded up: Redis' TTL rounds to the nearest second, so a client
      // honouring it could retry before the window ends. -1/-2 only if the
      // key changed between the commands.
      const retryAfterSeconds =
        pttl > 0 ? Math.ceil(pttl / 1000) : windowSeconds;
      if (!exceeded || retryAfterSeconds > exceeded.retryAfterSeconds) {
        exceeded = { group, retryAfterSeconds };
      }
    });
    return exceeded;
  }
}

/** Metrics of the limiter; a singleton, so each metric registers once. */
@Injectable()
export class RateLimitMetrics {
  readonly rejected: Counter<'group'>;
  readonly failures: Counter;

  constructor(registry: Registry) {
    this.rejected = new Counter({
      name: 'rate_limit_rejections_total',
      help: 'Public API requests answered 429, by route group',
      labelNames: ['group'],
      registers: [registry],
    });
    this.failures = new Counter({
      name: 'rate_limit_failures_total',
      help: 'Requests let through because the limiter could not reach Redis',
      registers: [registry],
    });
  }
}
