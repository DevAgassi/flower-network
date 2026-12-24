import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/** How long a printed setup code works. */
export const SETUP_CODE_TTL_SECONDS = 24 * 60 * 60;
export const SETUP_CODE_KEY = 'setup-code';

const digest = (code: string) => createHash('sha256').update(code).digest();

/**
 * The one-time code that opens the first-run setup (PLT-18). One code at a
 * time: a new one replaces the old. Redis keeps only its SHA-256, so reading
 * Redis does not give a usable code. 128 random bits: guessing is hopeless,
 * so wrong attempts are not counted.
 */
@Injectable()
export class SetupCodeStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async issue(): Promise<string> {
    // Hex, not base64url: one double click selects it, and case cannot be lost.
    const code = randomBytes(16).toString('hex');
    await this.redis.set(
      SETUP_CODE_KEY,
      digest(code).toString('hex'),
      'EX',
      SETUP_CODE_TTL_SECONDS,
    );
    return code;
  }

  async matches(code: string): Promise<boolean> {
    const stored = await this.redis.get(SETUP_CODE_KEY);
    if (!stored) return false;
    const expected = Buffer.from(stored, 'hex');
    const actual = digest(code);
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  async discard(): Promise<void> {
    await this.redis.del(SETUP_CODE_KEY);
  }
}
