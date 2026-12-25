// The database of one e2e run: created before the first spec, dropped after the
// last one, so the tests never touch the data of the development database.
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { loadEnv } from '../src/config/env-files.js';
import { dropDatabase, prepareDatabase } from '../src/seed/target-database.js';
import { E2E_DATABASE_PREFIX } from './e2e-environment.js';

/** A database of a run this old was left by a run that was killed. */
const STALE_MS = 2 * 60 * 60 * 1000;

async function dropStale(adminUrl: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on('error', () => undefined);
  await admin.connect();
  let names: string[];
  try {
    const { rows } = await admin.query<{ datname: string }>(
      'select datname from pg_database where starts_with(datname, $1)',
      [E2E_DATABASE_PREFIX],
    );
    names = rows.map((row) => row.datname);
  } finally {
    await admin.end();
  }
  for (const name of names) {
    const startedAt = Number(name.slice(E2E_DATABASE_PREFIX.length));
    if (Date.now() - startedAt > STALE_MS) await dropDatabase(adminUrl, name);
  }
}

/** Vitest `globalSetup`. Runs once per project of the config: all repeatable. */
export default async function setup(project: TestProject) {
  const url = project.config.env.DATABASE_URL;
  const name = url ? new URL(url).pathname.slice(1) : '';
  if (!name.startsWith(E2E_DATABASE_PREFIX)) {
    throw new Error(`Not a database of an e2e run: ${name || 'none'}`);
  }
  // The configured database is only the way into the server.
  const adminUrl = loadEnv().DATABASE_URL;
  await dropStale(adminUrl);
  await prepareDatabase(adminUrl, name);
  return () => dropDatabase(adminUrl, name);
}
