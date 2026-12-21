import { type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Registry } from '@prometheus-io/client';
import { FakeRedis } from '../../test/fake-redis.js';
import { NoRateLimit, RateLimit } from './rate-limit.decorators.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import {
  DEFAULT_GROUP_LIMITS,
  type RateLimitPolicy,
} from './rate-limit.policy.js';
import { RateLimiter, RateLimitMetrics } from './rate-limiter.js';

// Handlers are only metadata targets here, never called.
class Routes {
  @RateLimit(['read'])
  read(this: void) {}

  @RateLimit(['read', 'search'])
  products(this: void) {}

  @NoRateLimit('provider callbacks')
  webhook(this: void) {}

  staff(this: void) {}
}

@RateLimit(['write'])
class LimitedController {
  @RateLimit(['coupon'])
  coupon(this: void) {}

  other(this: void) {}
}

const policy = (enabled = true): RateLimitPolicy => ({
  enabled,
  groups: {
    ...DEFAULT_GROUP_LIMITS,
    read: { limit: 2, windowSeconds: 60 },
    search: { limit: 1, windowSeconds: 60 },
    write: { limit: 1, windowSeconds: 60 },
    coupon: { limit: 1, windowSeconds: 900 },
  },
});

interface Call {
  context: ExecutionContext;
  headers: Record<string, string>;
}

function call(
  handler: () => void,
  controller: abstract new () => unknown,
  request: { ip?: string; query?: Record<string, unknown> } = {},
): Call {
  const headers: Record<string, string> = {};
  const req = { ip: '203.0.113.7', query: {}, ...request };
  const context = {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({
        setHeader: (name: string, value: string) => (headers[name] = value),
      }),
    }),
  } as unknown as ExecutionContext;
  return { context, headers };
}

const outcome = async (guard: RateLimitGuard, { context }: Call) => {
  try {
    return await guard.canActivate(context);
  } catch (error) {
    return (error as HttpException).getStatus();
  }
};

describe('RateLimitGuard', () => {
  let redis: FakeRedis;
  let registry: Registry;
  let metrics: RateLimitMetrics;
  const routes = Routes.prototype;

  const guardWith = (p: RateLimitPolicy, limiter?: RateLimiter) =>
    new RateLimitGuard(
      new Reflector(),
      limiter ?? new RateLimiter(redis.asRedis(), p),
      metrics,
      p,
    );

  beforeEach(() => {
    redis = new FakeRedis();
    registry = new Registry();
    metrics = new RateLimitMetrics(registry);
  });

  it('answers 429 with Retry-After over the limit and counts the rejection', async () => {
    const guard = guardWith(policy());
    expect(await outcome(guard, call(routes.read, Routes))).toBe(true);
    expect(await outcome(guard, call(routes.read, Routes))).toBe(true);
    const blocked = call(routes.read, Routes);
    expect(await outcome(guard, blocked)).toBe(429);
    expect(blocked.headers['Retry-After']).toBe('60');
    expect(await registry.metrics()).toContain(
      'rate_limit_rejections_total{group="read"} 1',
    );
  });

  it('counts the search group only for a request with a search text', async () => {
    const guard = guardWith(policy());
    const list = () => call(routes.products, Routes, { query: { q: ' ' } });
    expect(await outcome(guard, list())).toBe(true);
    expect(await outcome(guard, list())).toBe(true);
    expect(redis.keys()).toEqual(['rate:read:203.0.113.7']);

    const other = { ip: '198.51.100.1' };
    const search = () =>
      call(routes.products, Routes, { ...other, query: { q: 'rose' } });
    expect(await outcome(guard, search())).toBe(true);
    expect(await outcome(guard, search())).toBe(429);
  });

  it('keys IPv6 clients by /64', async () => {
    const guard = guardWith(policy());
    const from = (ip: string) => call(routes.read, Routes, { ip });
    expect(await outcome(guard, from('2001:db8:1:2::1'))).toBe(true);
    expect(await outcome(guard, from('2001:db8:1:2::2'))).toBe(true);
    expect(await outcome(guard, from('2001:db8:1:2::3'))).toBe(429);
  });

  it('does not limit exempt or undecorated routes', async () => {
    const guard = guardWith(policy());
    for (let i = 0; i < 5; i++) {
      expect(await outcome(guard, call(routes.webhook, Routes))).toBe(true);
      expect(await outcome(guard, call(routes.staff, Routes))).toBe(true);
    }
    expect(redis.keys()).toEqual([]);
  });

  it('takes the route groups over the controller groups', async () => {
    const guard = guardWith(policy());
    const proto = LimitedController.prototype;
    expect(await outcome(guard, call(proto.coupon, LimitedController))).toBe(
      true,
    );
    expect(await outcome(guard, call(proto.other, LimitedController))).toBe(
      true,
    );
    expect(redis.keys().sort()).toEqual([
      'rate:coupon:203.0.113.7',
      'rate:write:203.0.113.7',
    ]);
  });

  it('lets everything through when limits are off', async () => {
    const guard = guardWith(policy(false));
    for (let i = 0; i < 5; i++) {
      expect(await outcome(guard, call(routes.read, Routes))).toBe(true);
    }
    expect(redis.keys()).toEqual([]);
  });

  it('lets the request through when Redis fails, and counts it', async () => {
    const failing = {
      consume: () => Promise.reject(new Error('down')),
    } as unknown as RateLimiter;
    const guard = guardWith(policy(), failing);
    expect(await outcome(guard, call(routes.read, Routes))).toBe(true);
    expect(await outcome(guard, call(routes.read, Routes))).toBe(true);
    expect(await registry.metrics()).toContain('rate_limit_failures_total 2');
  });
});
