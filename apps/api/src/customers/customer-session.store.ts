import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/** A session ends after this long without requests. */
export const CUSTOMER_SESSION_IDLE_TTL_SECONDS = 30 * 24 * 60 * 60;
/** A session ends this long after sign-in, however active it is. */
export const CUSTOMER_SESSION_ABSOLUTE_TTL_SECONDS = 90 * 24 * 60 * 60;

export interface CustomerSession {
  customerId: string;
  /** When the session ends if no further request arrives. */
  expiresAt: Date;
}

const tokenHash = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export const customerSessionKey = (hash: string): string =>
  `customer-session:${hash}`;
export const customerSessionsKey = (customerId: string): string =>
  `customer-sessions:${customerId}`;

/**
 * Customer sessions in Redis, a namespace apart from staff sessions, so a
 * customer token is never a staff session. The client holds a random token;
 * Redis keeps only its SHA-256.
 *
 * - `customer-session:<hash>` → hash { customerId, createdAt }, TTL = idle
 *   timeout, extended on every request but never past the absolute lifetime;
 * - `customer-sessions:<customerId>` → set of hashes, to end all of them.
 */
@Injectable()
export class CustomerSessionStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async create(
    customerId: string,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const hash = tokenHash(token);
    const now = Date.now();
    await this.redis
      .multi()
      .hset(customerSessionKey(hash), { customerId, createdAt: String(now) })
      .expire(customerSessionKey(hash), CUSTOMER_SESSION_IDLE_TTL_SECONDS)
      .sadd(customerSessionsKey(customerId), hash)
      .expire(
        customerSessionsKey(customerId),
        CUSTOMER_SESSION_ABSOLUTE_TTL_SECONDS,
      )
      .exec();
    return {
      token,
      expiresAt: new Date(now + CUSTOMER_SESSION_IDLE_TTL_SECONDS * 1000),
    };
  }

  /** The session of a token, its idle timeout extended; null when it ended. */
  async resolve(token: string): Promise<CustomerSession | null> {
    const hash = tokenHash(token);
    const data = await this.redis.hgetall(customerSessionKey(hash));
    if (!data.customerId || !data.createdAt) return null;

    const now = Date.now();
    const absoluteEnd =
      Number(data.createdAt) + CUSTOMER_SESSION_ABSOLUTE_TTL_SECONDS * 1000;
    const remainingSeconds = Math.floor((absoluteEnd - now) / 1000);
    if (remainingSeconds <= 0) {
      await this.revokeHash(hash, data.customerId);
      return null;
    }
    const ttl = Math.min(CUSTOMER_SESSION_IDLE_TTL_SECONDS, remainingSeconds);
    await this.redis.expire(customerSessionKey(hash), ttl);
    return {
      customerId: data.customerId,
      expiresAt: new Date(now + ttl * 1000),
    };
  }

  async revoke(token: string): Promise<void> {
    const hash = tokenHash(token);
    const customerId = await this.redis.hget(
      customerSessionKey(hash),
      'customerId',
    );
    await this.revokeHash(hash, customerId);
  }

  /** Ends every session of a customer (account deletion). */
  async revokeAll(customerId: string): Promise<void> {
    const hashes = await this.redis.smembers(customerSessionsKey(customerId));
    await this.redis.del(
      customerSessionsKey(customerId),
      ...hashes.map(customerSessionKey),
    );
  }

  private async revokeHash(
    hash: string,
    customerId: string | null,
  ): Promise<void> {
    const pipeline = this.redis.multi().del(customerSessionKey(hash));
    if (customerId) pipeline.srem(customerSessionsKey(customerId), hash);
    await pipeline.exec();
  }
}
