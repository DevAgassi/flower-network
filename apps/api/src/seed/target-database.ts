import pg from 'pg';
import { migrateDatabase } from '../database/migrate-database.js';

/** A PostgreSQL database name the seed may create: lower case, digits, `_`. */
const DATABASE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The configured connection string with another database name. */
export function withDatabase(url: string, name: string): string {
  if (!DATABASE_NAME.test(name)) {
    throw new Error(
      `Not a valid database name: ${name} (lower case letters, digits, _)`,
    );
  }
  if (name === 'postgres' || name.startsWith('template')) {
    throw new Error(`Refusing to seed the system database ${name}`);
  }
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

/**
 * Creates the database `name` on the server of `adminUrl` unless it exists,
 * then applies the Drizzle migrations and the outbox schema, the same as
 * `pnpm db:migrate`. Returns the connection string of the database.
 */
export async function prepareDatabase(
  adminUrl: string,
  name: string,
): Promise<string> {
  const url = withDatabase(adminUrl, name);
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on('error', () => undefined);
  await admin.connect();
  try {
    const found = await admin.query(
      'select 1 from pg_database where datname = $1',
      [name],
    );
    // The name is validated above; CREATE DATABASE takes no parameters.
    if (!found.rowCount) await admin.query(`create database "${name}"`);
  } finally {
    await admin.end();
  }
  await migrateDatabase(url);
  return url;
}

/** Drops the database `name` (e2e cleanup). */
export async function dropDatabase(
  adminUrl: string,
  name: string,
): Promise<void> {
  withDatabase(adminUrl, name);
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on('error', () => undefined);
  await admin.connect();
  try {
    await admin.query(`drop database if exists "${name}" with (force)`);
  } finally {
    await admin.end();
  }
}
