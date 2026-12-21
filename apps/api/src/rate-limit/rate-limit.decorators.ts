import { applyDecorators, HttpStatus, SetMetadata } from '@nestjs/common';
import { ApiExtension, ApiResponse } from '@nestjs/swagger';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import type { RateLimitGroup } from './rate-limit.policy.js';

export const RATE_LIMIT = 'rateLimit:groups';

/**
 * Limits a public route: every request counts in each group for the
 * client address, and over any group's limit the API answers `429` with
 * `Retry-After`. Also documents it: the `429` response and
 * `x-rate-limit: { groups }` in openapi.json. `note` adds the route's own
 * reasons for a `429` (the per-email link limit, failed logins).
 */
export const RateLimit = (
  groups: readonly [RateLimitGroup, ...RateLimitGroup[]],
  note?: string,
) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT, groups),
    ApiExtension('x-rate-limit', { groups }),
    ApiResponse({
      status: HttpStatus.TOO_MANY_REQUESTS,
      description: [
        `Too many requests from this address (limit group: ${groups.join(', ')}); retry after \`Retry-After\` seconds.`,
        note,
      ]
        .filter(Boolean)
        .join(' '),
      headers: {
        'Retry-After': {
          description: 'Seconds until the limit window ends',
          schema: { type: 'integer', minimum: 1 },
        },
      },
      standardSchema: apiErrorSchema,
    }),
  );

/**
 * A public route that is deliberately not limited (health probes, payment
 * provider callbacks that must never be lost). `x-rate-limit: { exempt }` in
 * openapi.json records the decision; `reason` is for the reader.
 */
export const NoRateLimit = (reason: string) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT, [] as RateLimitGroup[]),
    ApiExtension('x-rate-limit', { exempt: reason }),
  );
