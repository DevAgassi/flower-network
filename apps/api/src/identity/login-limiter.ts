import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const MAX_FAILURES_PER_EMAIL = 5;
export const MAX_FAILURES_PER_IP = 20;

/** Emails are hashed in key names: no personal data in Redis keys. */
const emailKey = (email: string) =>
  `login-fail:email:${createHash('sha256').update(email).digest('hex')}`;
const ipKey = (ip: string) => `login-fail:ip:${ip}`;

/**
 * Slows down password guessing: after too many failed logins for an email,
 * or from an IP, within the window, further attempts get 429 until the
 * window (started by the first attempt) passes.
 *
 * An attempt is counted before the password is checked and taken back when it
 * was right. The check is slow, so counting afterwards would let any number of
 * simultaneous attempts through before the first failure is recorded.
 */
@Injectable()
export class LoginLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /**
   * Counts an attempt; throws 429 when the email or the IP has none left.
   * A refused attempt is not taken back: after a reset by `succeed` many of
   * them would push the counter below zero and give extra guesses. The email
   * goes first, so retries with a blocked email do not block its whole shop.
   */
  async begin(email: string, ip: string): Promise<void> {
    if (
      (await this.count(emailKey(email))) > MAX_FAILURES_PER_EMAIL ||
      (await this.count(ipKey(ip))) > MAX_FAILURES_PER_IP
    ) {
      throw new HttpException(
        'Too many failed login attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** The password was right: the email's counter starts over. */
  async succeed(email: string, ip: string): Promise<void> {
    await this.redis
      .multi()
      .del(emailKey(email))
      .decr(ipKey(ip))
      // The window may have ended since `begin`; `DECR` then makes a new key,
      // which must not stay forever.
      .expire(ipKey(ip), LOGIN_WINDOW_SECONDS, 'NX')
      .exec();
  }

  /** Takes back an attempt that `begin` allowed but no password was checked. */
  async cancel(email: string, ip: string): Promise<void> {
    await this.redis
      .multi()
      .decr(emailKey(email))
      .expire(emailKey(email), LOGIN_WINDOW_SECONDS, 'NX')
      .decr(ipKey(ip))
      .expire(ipKey(ip), LOGIN_WINDOW_SECONDS, 'NX')
      .exec();
  }

  private async count(key: string): Promise<number> {
    const results = await this.redis
      .multi()
      .incr(key)
      .expire(key, LOGIN_WINDOW_SECONDS, 'NX')
      .exec();
    if (!results) throw new Error('Login limit transaction was discarded');
    const failed = results.find(([error]) => error);
    if (failed) throw failed[0];
    return Number(results[0]?.[1]);
  }
}
