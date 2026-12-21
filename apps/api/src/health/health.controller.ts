import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { DATABASE, type Database } from '../database/database.module.js';
import { Public } from '../identity/auth.decorators.js';
import { REDIS } from '../redis/redis.module.js';
import {
  type HealthCheckStatus,
  type HealthResponse,
  healthResponseSchema,
} from './health.contract.js';
import { NoRateLimit } from '../rate-limit/rate-limit.decorators.js';

/**
 * Liveness and dependency checks. Returns 503 with the same body when any
 * check is down, so load balancers and orchestrators can react.
 */
@Public()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly outboxRelay: OutboxRelay,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  @NoRateLimit('Liveness and readiness probes call it all the time')
  @ApiOperation({ summary: 'Liveness and dependency checks' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Every check is up',
    standardSchema: healthResponseSchema,
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'At least one check is down; same body',
    standardSchema: healthResponseSchema,
  })
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse> {
    const [database, outbox, redis] = await Promise.all([
      this.probe(() => this.db.execute(sql`select 1`)),
      // Reads the outbox tables: fails when the store or its schema is unusable.
      this.probe(() => this.outboxRelay.stats()),
      this.probe(() => this.redis.ping()),
    ]);
    const checks = { database, outbox, redis };
    const healthy = Object.values(checks).every((c) => c === 'up');
    res.status(healthy ? 200 : 503);
    return {
      status: healthy ? 'ok' : 'error',
      service: 'api',
      timestamp: new Date().toISOString(),
      checks,
    };
  }

  private async probe(
    check: () => Promise<unknown>,
  ): Promise<HealthCheckStatus> {
    try {
      await check();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
