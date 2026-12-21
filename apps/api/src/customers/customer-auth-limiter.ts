import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/** SHA-256 of the lowercased email: no personal data in key names. */
export const emailDigest = (email: string): string =>
  createHash('sha256').update(email).digest('hex');

/** Sending window; a sign-in link must live at least this long. */
export const CUSTOMER_AUTH_WINDOW_SECONDS = 15 * 60;
export const MAX_LINKS_PER_EMAIL = 3;

export const sendEmailKey = (email: string): string =>
  `customer-link-send:email:${emailDigest(email)}`;

const tooMany = (message: string) =>
  new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);

/**
 * Limit of the customer sign-in: links sent per email within a window that
 * starts with the first one. The per-address limit is the `link-send` group
 * of the rate-limit guard (it caps mail to many different addresses from one
 * client); verification has no attempt limit beyond `write`: a 256-bit token
 * cannot be guessed.
 */
@Injectable()
export class CustomerAuthLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /**
   * Counts a link request and throws `429` when the email already asked for
   * its share in the window. Blocked requests count too.
   */
  async consumeSend(email: string): Promise<void> {
    const results = await this.redis
      .multi()
      .incr(sendEmailKey(email))
      .expire(sendEmailKey(email), CUSTOMER_AUTH_WINDOW_SECONDS, 'NX')
      .exec();
    const byEmail = Number(results?.[0]?.[1] ?? Infinity);
    if (byEmail > MAX_LINKS_PER_EMAIL) {
      throw tooMany('Too many links requested. Try again later.');
    }
  }
}
