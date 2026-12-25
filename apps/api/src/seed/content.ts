import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { runOrExit } from '../bootstrap.js';
import { loadEnv } from '../config/env-files.js';
import { addDemoContent } from './demo-content.js';
import { assertNotProduction } from './guards.js';
import { SeedModule } from './seed.module.js';
import { withDatabase } from './target-database.js';

/**
 * Adds the demo pages, articles and news to a database that is already in
 * use (`pnpm db:seed:content`, docs/modules/platform/seed-data.md). Deletes
 * and changes nothing, so the API may keep running. Dev tool: refuses to run
 * in production.
 */
await runOrExit(async () => {
  const { values } = parseArgs({ options: { database: { type: 'string' } } });
  const env = loadEnv();
  assertNotProduction(env.NODE_ENV);
  const app = await NestFactory.createApplicationContext(
    SeedModule.forDatabase(
      values.database
        ? withDatabase(env.DATABASE_URL, values.database)
        : env.DATABASE_URL,
    ),
    { abortOnError: false, logger: ['warn', 'fatal'] },
  );
  try {
    for (const [kind, slugs] of Object.entries(await addDemoContent(app))) {
      console.log(`${kind}: ${slugs.join(', ') || 'nothing to add'}`);
    }
  } finally {
    await app.close();
  }
});
