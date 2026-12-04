import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/**
 * A sign-in link works this long after it is sent. It must be at least the
 * sending window of the limiter: whenever the per-email limit is reached, the
 * mailbox already holds a valid link, so nobody can lock the owner out.
 */
export const LINK_TTL_SECONDS = 15 * 60;

export interface LinkPayload {
  email: string;
  returnTo?: string;
}

const tokenDigest = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** `customer-link:<sha256(token)>`; the token itself is never stored. */
export const linkKey = (token: string): string =>
  `customer-link:${tokenDigest(token)}`;

/**
 * One-time sign-in links in Redis. The token is 256 random bits, so it cannot
 * be guessed and needs no attempt cap. Several links of one email can be
 * valid at once; creating one never revokes another. `consume` takes the key
 * with `GETDEL`, so a link works once.
 */
@Injectable()
export class CustomerLinks {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Stores a new link for the (lowercased) email and returns its token. */
  async create(email: string, returnTo?: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const payload: LinkPayload = returnTo ? { email, returnTo } : { email };
    await this.redis.set(
      linkKey(token),
      JSON.stringify(payload),
      'EX',
      LINK_TTL_SECONDS,
    );
    return token;
  }

  /** The payload when the token is a live link (then spent), else null. */
  async consume(token: string): Promise<LinkPayload | null> {
    const raw = await this.redis.getdel(linkKey(token));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as LinkPayload;
      return typeof parsed.email === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }
}
