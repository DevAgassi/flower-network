// Cart storage benchmark (ADR-9): the operations of `PgCartRepository`
// against the same operations on a Redis prototype that exists only here.
//   pnpm --filter @flower/api load:carts
// Works in the load database and in an empty Redis database, and removes what
// it created. Times are measured in this process, network included.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import { PgCartRepository } from '../dist/cart/cart.repository.js';
import { loadEnv } from '../dist/config/env-files.js';
import { withDatabase } from '../dist/seed/target-database.js';

const LOAD_DATABASE = 'flower_load';
/** Emptied at the end, so it must be empty at the start. */
const REDIS_DATABASE = 6;
/** Stored carts: about a month of the assumed traffic, rounded up. */
const STORED_CARTS = 100_000;
const LINES = 3;
const MAX_LINES = 50;
const POOL_MAX = 10;
const CLIENTS = [1, 10, 50];
const OPERATIONS = 2000;
const WARM_UP = 200;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const BATCH = 1000;

const hash = (value) => createHash('sha256').update(value).digest('hex');
const nextExpiry = () => new Date(Date.now() + TTL_MS);

/**
 * The cart as one Redis hash with a TTL: `id`, `location`, and one field per
 * line. The write is a script, so the line limit holds under concurrent
 * writes, as the row lock ensures in PostgreSQL. No coupon, no account carts,
 * no merge: the prototype is as cheap as Redis can be.
 */
class RedisCarts {
  constructor(redis) {
    this.redis = redis;
    redis.defineCommand('setCartItem', {
      numberOfKeys: 1,
      lua: `
        if redis.call('EXISTS', KEYS[1]) == 0 then return 'not_found' end
        if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0
          and redis.call('HLEN', KEYS[1]) - 2 >= tonumber(ARGV[3]) then
          return 'too_many_lines'
        end
        redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
        redis.call('PEXPIREAT', KEYS[1], ARGV[4])
        return 'ok'`,
    });
  }

  key(tokenHash) {
    return `cart:${tokenHash}`;
  }

  async create({ tokenHash, locationId, expiresAt }) {
    const id = randomUUID();
    await this.redis
      .multi()
      .hset(this.key(tokenHash), { id, location: locationId ?? '' })
      .pexpireat(this.key(tokenHash), expiresAt.getTime())
      .exec();
    return { id };
  }

  find(tokenHash) {
    return this.redis.hgetall(this.key(tokenHash));
  }

  setItem(tokenHash, { variantId, qty }, expiresAt, maxLines) {
    return this.redis.setCartItem(
      this.key(tokenHash),
      `item:${variantId}`,
      qty,
      maxLines,
      expiresAt.getTime(),
    );
  }

  removeItem(tokenHash, variantId, expiresAt) {
    return this.redis
      .multi()
      .hdel(this.key(tokenHash), `item:${variantId}`)
      .pexpireat(this.key(tokenHash), expiresAt.getTime())
      .exec();
  }
}

/** Runs `operation` OPERATIONS times with `clients` in parallel. */
async function measure(clients, operation) {
  for (let i = 0; i < WARM_UP; i++) await operation();
  const times = [];
  let started = 0;
  const begin = performance.now();
  await Promise.all(
    Array.from({ length: clients }, async () => {
      while (started < OPERATIONS) {
        started++;
        const t = performance.now();
        await operation();
        times.push(performance.now() - t);
      }
    }),
  );
  const seconds = (performance.now() - begin) / 1000;
  times.sort((a, b) => a - b);
  const at = (share) =>
    Number(times[Math.floor((times.length - 1) * share)].toFixed(2));
  return {
    perSecond: Math.round(times.length / seconds),
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
  };
}

const env = loadEnv();
const pool = new pg.Pool({
  connectionString: withDatabase(env.DATABASE_URL, LOAD_DATABASE),
  max: POOL_MAX,
});
pool.on('error', (err) => console.error(err.message));
const redisUrl = new URL(env.REDIS_URL);
redisUrl.pathname = `/${REDIS_DATABASE}`;
const redis = new Redis(redisUrl.toString(), { maxRetriesPerRequest: 2 });
redis.on('error', (err) => console.error(err.message));

/** Token hashes and ids of the stored carts; the marker finds them for cleanup. */
const stored = [];
const created = [];
let ownsRedis = false;

async function fill(redisCarts, locationId, variants) {
  for (let from = 0; from < STORED_CARTS; from += BATCH) {
    const carts = Array.from({ length: BATCH }, () => ({
      id: randomUUID(),
      tokenHash: hash(randomBytes(32)),
      lines: Array.from(
        { length: LINES },
        (_, i) => variants[(from + i * 7) % variants.length],
      ),
    }));
    const expiresAt = nextExpiry();
    await pool.query(
      `insert into carts (id, token_hash, location_id, expires_at)
       select unnest($1::uuid[]), unnest($2::text[]), $3, $4`,
      [
        carts.map((c) => c.id),
        carts.map((c) => c.tokenHash),
        locationId,
        expiresAt,
      ],
    );
    const lines = carts.flatMap((c) =>
      [...new Set(c.lines)].map((variantId) => ({ cartId: c.id, variantId })),
    );
    await pool.query(
      `insert into cart_items (id, cart_id, variant_id, qty)
       select gen_random_uuid(), unnest($1::uuid[]), unnest($2::uuid[]), 1`,
      [lines.map((l) => l.cartId), lines.map((l) => l.variantId)],
    );
    const pipeline = redis.pipeline();
    for (const cart of carts) {
      const key = redisCarts.key(cart.tokenHash);
      pipeline.hset(key, {
        id: cart.id,
        location: locationId,
        ...Object.fromEntries(cart.lines.map((v) => [`item:${v}`, 1])),
      });
      pipeline.pexpireat(key, expiresAt.getTime());
    }
    await pipeline.exec();
    stored.push(...carts.map(({ id, tokenHash }) => ({ id, tokenHash })));
  }
  await pool.query('vacuum analyze carts');
  await pool.query('vacuum analyze cart_items');
}

async function cleanUp() {
  const hashes = [...stored.map((c) => c.tokenHash), ...created];
  for (let from = 0; from < hashes.length; from += BATCH) {
    await pool.query('delete from carts where token_hash = any($1)', [
      hashes.slice(from, from + BATCH),
    ]);
  }
  if (ownsRedis) await redis.flushdb();
}

try {
  if ((await redis.dbsize()) > 0) {
    throw new Error(`Redis database ${REDIS_DATABASE} is not empty`);
  }
  ownsRedis = true;
  const { rows: stores } = await pool.query(
    `select id from locations where kind = 'store' and status = 'active' limit 1`,
  );
  const { rows: variantRows } = await pool.query(
    'select id from product_variants order by id limit 200',
  );
  const locationId = stores[0].id;
  const variants = variantRows.map((r) => r.id);
  const pgCarts = new PgCartRepository(drizzle({ client: pool }));
  const redisCarts = new RedisCarts(redis);
  console.log(`Storing ${STORED_CARTS} carts of ${LINES} lines in both…`);
  await fill(redisCarts, locationId, variants);

  const any = (list) => list[Math.floor(Math.random() * list.length)];
  const newHash = () => {
    const value = hash(randomBytes(32));
    created.push(value);
    return value;
  };
  const line = () => ({
    variantId: any(variants),
    qty: 1 + Math.floor(Math.random() * 9),
  });
  const operations = {
    create: {
      postgresql: () =>
        pgCarts.create({
          tokenHash: newHash(),
          locationId,
          expiresAt: nextExpiry(),
        }),
      redis: () =>
        redisCarts.create({
          tokenHash: newHash(),
          locationId,
          expiresAt: nextExpiry(),
        }),
    },
    read: {
      postgresql: () =>
        pgCarts.find({ tokenHash: any(stored).tokenHash }, new Date()),
      redis: () => redisCarts.find(any(stored).tokenHash),
    },
    'set a line': {
      postgresql: () =>
        pgCarts.setItem(any(stored).id, line(), nextExpiry(), MAX_LINES),
      redis: () =>
        redisCarts.setItem(
          any(stored).tokenHash,
          line(),
          nextExpiry(),
          MAX_LINES,
        ),
    },
    'remove a line': {
      postgresql: () =>
        pgCarts.removeItem(any(stored).id, any(variants), nextExpiry()),
      redis: () =>
        redisCarts.removeItem(
          any(stored).tokenHash,
          any(variants),
          nextExpiry(),
        ),
    },
  };
  const table = [];
  for (const [operation, stores] of Object.entries(operations)) {
    for (const clients of CLIENTS) {
      for (const [storage, run] of Object.entries(stores)) {
        table.push({
          operation,
          clients,
          storage,
          ...(await measure(clients, run)),
        });
      }
    }
  }
  console.table(table);
} finally {
  await cleanUp();
  await redis.quit();
  await pool.end();
}
