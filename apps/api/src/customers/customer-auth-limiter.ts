import { createHash } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { AppConfigService } from '../config/app-config.module.js';
import { REDIS } from '../redis/redis.module.js';
import { type CustomerLogin, LINK_TTL_SECONDS } from './customer-links.js';

/** SHA-256 of the login: no personal data in key names. */
const digest = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export const CUSTOMER_AUTH_WINDOW_SECONDS = 15 * 60;
export const MAX_LINKS_PER_EMAIL = 3;

/** A message to a phone costs money and rings, so its window is a day. */
export const PHONE_LINK_WINDOW_SECONDS = 24 * 60 * 60;
export const MAX_LINKS_PER_PHONE = 5;

/** Window of `PHONE_LINKS_PER_HOUR`, the limit of the whole network. */
export const PHONE_TOTAL_WINDOW_SECONDS = 60 * 60;
export const PHONE_TOTAL_KEY = 'customer-link-send:phone-total';

export const sendEmailKey = (email: string): string =>
  `customer-link-send:email:${digest(email)}`;
export const sendPhoneKey = (phone: string): string =>
  `customer-link-send:phone:${digest(phone)}`;

const TOO_MANY_LINKS = 'Too many links requested. Try again later.';
const tooMany = (message: string) =>
  new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);

/**
 * Limits of the customer sign-in: links per email or phone number, and phone
 * links of the whole network. A window starts with its first link. The
 * per-address limits are the `link-send` and `phone-link` groups of the
 * rate-limit guard; verification has no attempt limit beyond `write`: a
 * 256-bit token cannot be guessed.
 */
@Injectable()
export class CustomerAuthLimiter {
  private readonly logger = new Logger(CustomerAuthLimiter.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Counts a link request and returns how many seconds the link must live.
   * Throws `429` when the email or number already had its share in the window;
   * blocked requests count too.
   *
   * The last link of a window lives at least until the window ends. So
   * whenever the limit is reached, by the owner or by a stranger, the owner
   * already holds a valid link and cannot be locked out.
   */
  async consumeSend(login: CustomerLogin): Promise<number> {
    const { key, limit, windowSeconds } =
      'email' in login
        ? {
            key: sendEmailKey(login.email),
            limit: MAX_LINKS_PER_EMAIL,
            windowSeconds: CUSTOMER_AUTH_WINDOW_SECONDS,
          }
        : {
            key: sendPhoneKey(login.phone),
            limit: MAX_LINKS_PER_PHONE,
            windowSeconds: PHONE_LINK_WINDOW_SECONDS,
          };
    const { count, remainingSeconds } = await this.count(key, windowSeconds);
    if (count > limit) throw tooMany(TOO_MANY_LINKS);
    return count === limit
      ? Math.max(LINK_TTL_SECONDS, remainingSeconds)
      : LINK_TTL_SECONDS;
  }

  /**
   * Counts a phone link for the whole network and throws `429` over
   * `PHONE_LINKS_PER_HOUR`: the fuse of the SMS budget. It also holds when
   * the captcha service is down and lets every request through. Call it
   * before `consumeSend`: a number must not lose a link that is never sent.
   *
   * A number that already had its share is refused first and costs nothing
   * here. Otherwise repeated requests for one number would pause phone
   * sign-in for everyone without a single message sent.
   */
  async consumePhoneBudget(phone: string): Promise<void> {
    const sent = Number((await this.redis.get(sendPhoneKey(phone))) ?? 0);
    if (sent >= MAX_LINKS_PER_PHONE) throw tooMany(TOO_MANY_LINKS);

    const limit = this.config.get('PHONE_LINKS_PER_HOUR', { infer: true });
    const { count } = await this.count(
      PHONE_TOTAL_KEY,
      PHONE_TOTAL_WINDOW_SECONDS,
    );
    if (count <= limit) return;
    // Once per window: the first request over the limit.
    if (count === limit + 1) {
      this.logger.error(
        `Phone sign-in is paused: PHONE_LINKS_PER_HOUR (${limit}) is used up`,
      );
    }
    throw tooMany('Phone sign-in is busy. Try again later or use an email.');
  }

  private async count(
    key: string,
    windowSeconds: number,
  ): Promise<{ count: number; remainingSeconds: number }> {
    const results = await this.redis
      .multi()
      .incr(key)
      .expire(key, windowSeconds, 'NX')
      .pttl(key)
      .exec();
    return {
      // No answer counts as over the limit.
      count: Number(results?.[0]?.[1] ?? Infinity),
      remainingSeconds: Math.ceil(Number(results?.[2]?.[1] ?? 0) / 1000),
    };
  }
}
