import { definePlugin } from 'nitro';
import { getServerEnv } from '../env.server';
import { hasCatalog } from '../i18n/catalogs';

/**
 * Runs once when the server starts: a misconfigured deployment exits
 * immediately with a readable message instead of failing on the first request.
 */
export default definePlugin(() => {
  try {
    const env = getServerEnv();
    const missing = env.LOCALES.filter((locale) => !hasCatalog(locale));
    if (missing.length) {
      throw new Error(
        `Invalid environment configuration:\n${missing
          .map((l) => `  - LOCALES: no catalog messages/${l}.json`)
          .join('\n')}`,
      );
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
});
