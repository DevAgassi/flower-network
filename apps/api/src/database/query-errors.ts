import { DrizzleQueryError } from 'drizzle-orm';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';

type QueryWithCache = (
  sql: string,
  params: unknown[],
  query: () => Promise<unknown>,
) => Promise<unknown>;

/**
 * Drizzle puts the values of a failed query (emails, phones, token hashes)
 * into the message, the stack and `params` of its error, and that text ends up
 * in logs, traces and `last_error` columns. Every query of the driver runs
 * through this one internal method, so the values are removed here: the new
 * error keeps the SQL and the cause. Throws when a Drizzle upgrade has moved
 * the method, so the values cannot come back unnoticed.
 */
export function hideQueryValues(
  prototype: object = PgPreparedQuery.prototype,
): void {
  const target = prototype as { queryWithCache?: QueryWithCache };
  const original = target.queryWithCache;
  if (typeof original !== 'function') {
    throw new Error(
      'Drizzle has no PgPreparedQuery.queryWithCache any more: update hideQueryValues(), or failed queries expose their values',
    );
  }
  target.queryWithCache = async function (sql, params, query) {
    try {
      return await original.call(this, sql, params, query);
    } catch (error) {
      if (!(error instanceof DrizzleQueryError)) throw error;
      throw new DrizzleQueryError(error.query, ['[redacted]'], error.cause);
    }
  };
}
