import { runOrExit } from './bootstrap.js';
import { loadEnv } from './config/env-files.js';
import { migrateDatabase } from './database/migrate-database.js';

/**
 * Brings the database of `DATABASE_URL` to the schema of this version: the
 * step of `pnpm db:migrate` and of a release (infra/production/deploy.sh),
 * run once before the new version starts, never by the app itself.
 */
await runOrExit(async () => {
  const outbox = await migrateDatabase(loadEnv().DATABASE_URL);
  console.log(
    outbox.length
      ? `Database is up to date; outbox migrations applied: ${outbox.join(', ')}`
      : 'Database is up to date',
  );
});
