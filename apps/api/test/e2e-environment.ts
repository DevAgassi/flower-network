import { loadEnv } from '../src/config/env-files.js';

/** Databases of e2e runs: this and the start time in milliseconds. */
export const E2E_DATABASE_PREFIX = 'flower_e2e_run_';
/** Of the e2e runs: the development servers use 0, the load tests 5 and 6. */
const REDIS_DATABASE = 9;

/**
 * Variables of every spec of this run: nothing in them points at development
 * data. Imported by the Vitest config, which cannot load Nest modules.
 */
export function e2eEnvironment(): Record<string, string> {
  const configured = loadEnv();
  const database = new URL(configured.DATABASE_URL);
  database.pathname = `/${E2E_DATABASE_PREFIX}${Date.now()}`;
  const redis = new URL(configured.REDIS_URL);
  redis.pathname = `/${REDIS_DATABASE}`;
  return {
    DATABASE_URL: database.toString(),
    REDIS_URL: redis.toString(),
    // Nothing listens here: mail of the tests does not fill the local Mailpit.
    // CI has no mail server either.
    SMTP_URL: 'smtp://127.0.0.1:1',
  };
}
