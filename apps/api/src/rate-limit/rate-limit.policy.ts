import type { Request } from 'express';

/**
 * Route groups of the public API with a limit of their own. A fixed set:
 * the names are metric label values and appear in openapi.json
 * (`x-rate-limit`). Values and the routes of each group:
 * docs/modules/platform/rate-limits.md.
 */
export const RATE_LIMIT_GROUPS = [
  'read',
  'search',
  'geocode',
  'write',
  'cart-create',
  'coupon',
  'order-create',
  'payment-start',
  'link-send',
  'phone-link',
  'login',
] as const;

export type RateLimitGroup = (typeof RATE_LIMIT_GROUPS)[number];

/** At most `limit` requests per client address within `windowSeconds`. */
export interface GroupLimit {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitPolicy {
  /** `RATE_LIMITS=off` (refused in production) turns every limit off. */
  enabled: boolean;
  groups: Record<RateLimitGroup, GroupLimit>;
}

/** Injection token of the policy; e2e tests replace it with small limits. */
export const RATE_LIMIT_POLICY = Symbol('RATE_LIMIT_POLICY');

/**
 * Limits per client address (IPv4, or IPv6 /64). Generous enough for many
 * visitors behind one address (offices, mobile NAT) and for the storefront
 * server's several API calls per page; strict where a request is expensive
 * or creates something.
 */
export const DEFAULT_GROUP_LIMITS: Record<RateLimitGroup, GroupLimit> = {
  read: { limit: 600, windowSeconds: 60 },
  // A search on the storefront is two requests: the products and the filters.
  search: { limit: 120, windowSeconds: 60 },
  // Typing one address is several requests to an outside service.
  geocode: { limit: 60, windowSeconds: 60 },
  write: { limit: 120, windowSeconds: 60 },
  'cart-create': { limit: 60, windowSeconds: 60 * 60 },
  coupon: { limit: 20, windowSeconds: 15 * 60 },
  'order-create': { limit: 20, windowSeconds: 10 * 60 },
  'payment-start': { limit: 20, windowSeconds: 10 * 60 },
  'link-send': { limit: 20, windowSeconds: 15 * 60 },
  'phone-link': { limit: 20, windowSeconds: 60 * 60 },
  login: { limit: 60, windowSeconds: 15 * 60 },
};

/**
 * Groups that count only some requests of their routes. `search` counts a
 * product list request only when it has a search text: that is the
 * expensive `ilike` scan, plain catalog pages are `read`.
 */
export const GROUP_CONDITIONS: Partial<
  Record<RateLimitGroup, (request: Request) => boolean>
> = {
  search: (request) => {
    const q = request.query.q;
    return typeof q === 'string' ? q.trim() !== '' : q !== undefined;
  },
};
