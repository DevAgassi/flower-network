import { Writable } from 'node:stream';
import { DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import { pino, type LoggerOptions } from 'pino';
import { loggerParams } from '../observability/logging.js';
// Importing the module is what turns the protection on, as in the app.
import type { Database } from './database.module.js';
import './database.module.js';
import { hideQueryValues } from './query-errors.js';

const EMAIL = 'anna@example.com';
const people = pgTable('people', { email: text('email') });

/** The error of the driver, which application code looks at by its code. */
const driverError = Object.assign(new Error('duplicate key value'), {
  code: '23505',
  constraint: 'people_email_unique',
});

/** Drizzle over a client that answers transaction commands and fails the rest. */
const db = drizzle({
  client: {
    query: (query: { text: string }) =>
      /^(begin|commit|rollback)/.test(query.text)
        ? Promise.resolve({ rows: [] })
        : Promise.reject(driverError),
  } as unknown as pg.Client,
}) as unknown as Database;

async function failureOf(work: PromiseLike<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    return error as Error;
  }
  throw new Error('The query did not fail');
}

const QUERIES: [string, () => PromiseLike<unknown>][] = [
  ['a select', () => db.select().from(people).where(eq(people.email, EMAIL))],
  ['an insert', () => db.insert(people).values({ email: EMAIL }).returning()],
  ['raw SQL', () => db.execute(sql`select ${EMAIL}::text`)],
  [
    'a query of a transaction',
    () => db.transaction((tx) => tx.insert(people).values({ email: EMAIL })),
  ],
];

describe('hideQueryValues', () => {
  it.each(QUERIES)(
    'removes the values from the error of %s',
    async (_, run) => {
      const error = await failureOf(run());

      expect(error).toBeInstanceOf(DrizzleQueryError);
      expect(error.message).toMatch(/^Failed query: .*\$1/);
      expect(error.message).toContain('params: [redacted]');
      expect(error.stack).toContain('query-errors.spec');
      expect(
        `${error.message} ${error.stack} ${JSON.stringify(error)}`,
      ).not.toContain(EMAIL);
    },
  );

  it('keeps the error of the driver as the cause', async () => {
    const error = await failureOf(QUERIES[1][1]());

    expect(error.cause).toBe(driverError);
  });

  it('keeps the values out of the log line of the error', async () => {
    const error = await failureOf(QUERIES[0][1]());
    let line = '';
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        line += chunk.toString();
        done();
      },
    });
    const { pinoHttp } = loggerParams({
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
    });

    pino(pinoHttp as LoggerOptions, stream).error({ err: error });

    expect(line).toContain('Failed query');
    expect(line).toContain('duplicate key value');
    expect(line).not.toContain(EMAIL);
  });

  it('refuses to start when Drizzle no longer has the method', () => {
    expect(() => hideQueryValues({})).toThrow('queryWithCache');
  });

  it('passes other errors through', async () => {
    const failure = new Error('not a query error');
    const prototype = { queryWithCache: () => Promise.reject(failure) };
    hideQueryValues(prototype);

    await expect(prototype.queryWithCache()).rejects.toBe(failure);
  });
});
