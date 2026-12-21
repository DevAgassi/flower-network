import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { clientAddressKey } from './client-address.js';
import { RATE_LIMIT } from './rate-limit.decorators.js';
import {
  GROUP_CONDITIONS,
  RATE_LIMIT_POLICY,
  type RateLimitGroup,
  type RateLimitPolicy,
} from './rate-limit.policy.js';
import { RateLimiter, RateLimitMetrics } from './rate-limiter.js';

/** One warning per this many milliseconds while Redis is unreachable. */
const FAILURE_LOG_INTERVAL_MS = 60_000;

/**
 * Global guard: a route marked `@RateLimit(...)` counts the request in each
 * of its groups for the client address (`request.ip`, resolved through
 * TRUST_PROXY) and answers `429` with `Retry-After` over a limit. Routes
 * without the decorator are not limited (staff routes behind a session).
 *
 * When Redis cannot be reached the request goes through: the limits protect
 * capacity, and a storefront that stops selling during a Redis outage would
 * cost more than an unlimited minute. Each such request is counted in
 * `rate_limit_failures_total`.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);
  private lastFailureLog = 0;

  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
    private readonly metrics: RateLimitMetrics,
    @Inject(RATE_LIMIT_POLICY) private readonly policy: RateLimitPolicy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.policy.enabled || context.getType() !== 'http') return true;
    const declared = this.reflector.getAllAndOverride<
      readonly RateLimitGroup[] | undefined
    >(RATE_LIMIT, [context.getHandler(), context.getClass()]);
    if (!declared?.length) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const groups = declared.filter(
      (group) => GROUP_CONDITIONS[group]?.(request) ?? true,
    );

    let exceeded;
    try {
      exceeded = await this.limiter.consume(
        groups,
        clientAddressKey(request.ip),
      );
    } catch (error) {
      this.metrics.failures.inc();
      const now = Date.now();
      if (now - this.lastFailureLog >= FAILURE_LOG_INTERVAL_MS) {
        this.lastFailureLog = now;
        this.logger.warn(
          `Rate limits not applied, Redis failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return true;
    }
    if (!exceeded) return true;

    this.metrics.rejected.inc({ group: exceeded.group });
    http
      .getResponse<Response>()
      .setHeader('Retry-After', String(exceeded.retryAfterSeconds));
    throw new HttpException(
      'Too many requests. Try again later.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
