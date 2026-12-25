import type { Redis } from 'ioredis';

type Entry =
  | { type: 'string'; value: string; expiresAt?: number }
  | { type: 'hash'; value: Map<string, string>; expiresAt?: number }
  | { type: 'set'; value: Set<string>; expiresAt?: number };

/**
 * The few Redis commands the customer stores use, in memory, for unit tests.
 * Expiry follows `Date.now()`, so tests move time with fake timers. Not a
 * general Redis: an unsupported command is a missing method (a loud failure).
 */
export class FakeRedis {
  private readonly data = new Map<string, Entry>();

  private entry(key: string): Entry | undefined {
    const found = this.data.get(key);
    if (found?.expiresAt !== undefined && found.expiresAt <= Date.now()) {
      this.data.delete(key);
      return undefined;
    }
    return found;
  }

  /**
   * TTL in seconds, -1 without expiry, -2 for a missing key. Rounded to the
   * nearest second like Redis (`(ms + 500) / 1000`), so code that needs the
   * exact remaining time must use `pttl`.
   */
  ttl(key: string): number {
    const found = this.entry(key);
    if (!found) return -2;
    return found.expiresAt === undefined
      ? -1
      : Math.floor((found.expiresAt - Date.now() + 500) / 1000);
  }

  /** TTL in milliseconds, -1 without expiry, -2 for a missing key. */
  pttl(key: string): number {
    const found = this.entry(key);
    if (!found) return -2;
    return found.expiresAt === undefined ? -1 : found.expiresAt - Date.now();
  }

  keys(): string[] {
    return [...this.data.keys()].filter((k) => this.entry(k));
  }

  /** Stored field values of a hash, for asserting nothing readable is kept. */
  dump(key: string): Record<string, string> {
    const found = this.entry(key);
    return found?.type === 'hash' ? Object.fromEntries(found.value) : {};
  }

  async hset(key: string, fields: Record<string, string>): Promise<number> {
    let found = this.entry(key);
    if (found?.type !== 'hash') {
      found = { type: 'hash', value: new Map() };
      this.data.set(key, found);
    }
    for (const [field, value] of Object.entries(fields)) {
      found.value.set(field, value);
    }
    return Object.keys(fields).length;
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.dump(key);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return this.dump(key)[field] ?? null;
  }

  async hincrby(key: string, field: string, by: number): Promise<number> {
    let found = this.entry(key);
    if (found?.type !== 'hash') {
      found = { type: 'hash', value: new Map() };
      this.data.set(key, found);
    }
    const next = Number(found.value.get(field) ?? 0) + by;
    found.value.set(field, String(next));
    return next;
  }

  async incr(key: string): Promise<number> {
    return this.add(key, 1);
  }

  async decr(key: string): Promise<number> {
    return this.add(key, -1);
  }

  private add(key: string, by: number): number {
    const found = this.entry(key);
    const next = Number(found?.type === 'string' ? found.value : 0) + by;
    this.data.set(key, {
      type: 'string',
      value: String(next),
      expiresAt: found?.expiresAt,
    });
    return next;
  }

  async get(key: string): Promise<string | null> {
    const found = this.entry(key);
    return found?.type === 'string' ? found.value : null;
  }

  /** `SET key value [EX seconds]`; overwrites any entry. */
  async set(
    key: string,
    value: string,
    mode?: 'EX',
    seconds?: number,
  ): Promise<'OK'> {
    this.data.set(key, {
      type: 'string',
      value,
      expiresAt:
        mode === 'EX' && seconds !== undefined
          ? Date.now() + seconds * 1000
          : undefined,
    });
    return 'OK';
  }

  async getdel(key: string): Promise<string | null> {
    const found = this.entry(key);
    this.data.delete(key);
    return found?.type === 'string' ? found.value : null;
  }

  async expire(key: string, seconds: number, mode?: 'NX'): Promise<number> {
    const found = this.entry(key);
    if (!found) return 0;
    if (mode === 'NX' && found.expiresAt !== undefined) return 0;
    found.expiresAt = Date.now() + seconds * 1000;
    return 1;
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.entry(key)) removed++;
      this.data.delete(key);
    }
    return removed;
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    let found = this.entry(key);
    if (found?.type !== 'set') {
      found = { type: 'set', value: new Set() };
      this.data.set(key, found);
    }
    for (const m of members) found.value.add(m);
    return members.length;
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    const found = this.entry(key);
    if (found?.type !== 'set') return 0;
    return members.filter((m) => found.value.delete(m)).length;
  }

  async smembers(key: string): Promise<string[]> {
    const found = this.entry(key);
    return found?.type === 'set' ? [...found.value] : [];
  }

  /** Commands queued and run in order, results as ioredis gives them. */
  multi(): FakeMulti {
    return new FakeMulti(this);
  }

  asRedis(): Redis {
    return this as unknown as Redis;
  }
}

/** The commands of `MULTI`/`EXEC` the stores use; run in order on `exec`. */
class FakeMulti {
  private readonly queue: (() => Promise<unknown>)[] = [];

  constructor(private readonly redis: FakeRedis) {}

  private add(run: () => Promise<unknown>): this {
    this.queue.push(run);
    return this;
  }

  hset(key: string, fields: Record<string, string>): this {
    return this.add(() => this.redis.hset(key, fields));
  }

  hincrby(key: string, field: string, by: number): this {
    return this.add(() => this.redis.hincrby(key, field, by));
  }

  hgetall(key: string): this {
    return this.add(() => this.redis.hgetall(key));
  }

  incr(key: string): this {
    return this.add(() => this.redis.incr(key));
  }

  decr(key: string): this {
    return this.add(() => this.redis.decr(key));
  }

  expire(key: string, seconds: number, mode?: 'NX'): this {
    return this.add(() => this.redis.expire(key, seconds, mode));
  }

  del(...keys: string[]): this {
    return this.add(() => this.redis.del(...keys));
  }

  pttl(key: string): this {
    return this.add(async () => this.redis.pttl(key));
  }

  sadd(key: string, ...members: string[]): this {
    return this.add(() => this.redis.sadd(key, ...members));
  }

  srem(key: string, ...members: string[]): this {
    return this.add(() => this.redis.srem(key, ...members));
  }

  async exec(): Promise<[null, unknown][]> {
    const results: [null, unknown][] = [];
    for (const run of this.queue) results.push([null, await run()]);
    return results;
  }
}
