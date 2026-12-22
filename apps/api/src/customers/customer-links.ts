import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/**
 * How long a sign-in link works. The last link that a sending limit allows
 * lives longer, until the limit ends (`CustomerAuthLimiter.consumeSend`).
 */
export const LINK_TTL_SECONDS = 15 * 60;

/** What a link proves: a lowercased email or an E.164 mobile number. */
export type CustomerLogin = { email: string } | { phone: string };

export type LinkPayload = CustomerLogin & {
  returnTo?: string;
  /** The account that asked to add this contact; only it may (IAM-09). */
  addTo?: string;
};

const tokenDigest = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** `customer-link:<sha256(token)>`; the token itself is never stored. */
export const linkKey = (token: string): string =>
  `customer-link:${tokenDigest(token)}`;

/**
 * One-time sign-in links in Redis. The token is 256 random bits, so it cannot
 * be guessed and needs no attempt cap. Several links of one email or phone
 * can be valid at once; creating one never revokes another. `consume` takes
 * the key with `GETDEL`, so a link works once.
 */
@Injectable()
export class CustomerLinks {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Stores a new link of the login and returns its token. */
  async create(
    login: CustomerLogin,
    {
      returnTo,
      addTo,
      ttlSeconds = LINK_TTL_SECONDS,
    }: { returnTo?: string; addTo?: string; ttlSeconds?: number } = {},
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const payload: LinkPayload = {
      ...login,
      ...(returnTo && { returnTo }),
      ...(addTo && { addTo }),
    };
    await this.redis.set(
      linkKey(token),
      JSON.stringify(payload),
      'EX',
      ttlSeconds,
    );
    return token;
  }

  /** The payload when the token is a live link (then spent), else null. */
  async consume(token: string): Promise<LinkPayload | null> {
    return this.parse(await this.redis.getdel(linkKey(token)));
  }

  /**
   * Like `consume` without spending the link. Only to decide what to do: the
   * caller must `consume` the token before its change takes effect.
   */
  async peek(token: string): Promise<LinkPayload | null> {
    return this.parse(await this.redis.get(linkKey(token)));
  }

  private parse(raw: string | null): LinkPayload | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { email?: unknown; phone?: unknown };
      return typeof parsed.email === 'string' ||
        typeof parsed.phone === 'string'
        ? (parsed as LinkPayload)
        : null;
    } catch {
      return null;
    }
  }
}
