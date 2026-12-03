import { existsSync } from 'node:fs';
import { exactLocale, parseLocaleList } from '@flower/i18n';
import { z } from 'zod';

/** Default API location for local development. */
const DEVELOPMENT_API_URL = 'http://localhost:3001';
/** Default public origin of the storefront for local development. */
const DEVELOPMENT_SITE_URL = 'http://localhost:3000';

/** Default raster tiles of the checkout delivery map. */
const DEFAULT_MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/**
 * .env files read outside production, relative to the app directory
 * (scripts run with cwd = apps/web). Real environment variables always win.
 */
const ENV_FILE_PATHS = ['.env', '../../.env'];

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** Server-side environment of the web app. Never import this from client code. */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    API_URL: optional(z.url({ protocol: /^https?$/ })),
    // Public origin of the storefront for canonical links, hreflang and the sitemap.
    SITE_URL: optional(z.url({ protocol: /^https?$/ })),
    // Raster tile URL template of the checkout map; must keep {z}, {x} and {y}.
    MAP_TILE_URL: optional(
      z
        .string()
        .refine(
          (v) => ['{z}', '{x}', '{y}'].every((p) => v.includes(p)),
          'must contain {z}, {x} and {y}',
        ),
    ),
    // Supported UI locales (BCP 47, comma-separated), each needs messages/<locale>.json.
    LOCALES: optional(z.string()).transform((value, ctx) => {
      try {
        return parseLocaleList(value ?? 'en,uk');
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          message: error instanceof Error ? error.message : String(error),
        });
        return z.NEVER;
      }
    }),
    DEFAULT_LOCALE: optional(z.string()).transform((v) => v ?? 'en'),
  })
  .superRefine((env, ctx) => {
    if (!exactLocale(env.DEFAULT_LOCALE, env.LOCALES)) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEFAULT_LOCALE'],
        message: `must be one of LOCALES (${env.LOCALES.join(', ')})`,
      });
    }
    if (env.NODE_ENV === 'production' && !env.API_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_URL'],
        message: 'is required in production',
      });
    }
    if (env.NODE_ENV === 'production' && !env.SITE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SITE_URL'],
        message: 'is required in production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    API_URL: env.API_URL ?? DEVELOPMENT_API_URL,
    // Without a trailing slash, so paths can be appended.
    SITE_URL: (env.SITE_URL ?? DEVELOPMENT_SITE_URL).replace(/\/+$/, ''),
    MAP_TILE_URL: env.MAP_TILE_URL ?? DEFAULT_MAP_TILE_URL,
    DEFAULT_LOCALE:
      exactLocale(env.DEFAULT_LOCALE, env.LOCALES) ?? env.DEFAULT_LOCALE,
  }));

export type ServerEnv = z.output<typeof envSchema>;

function loadServerEnv(): ServerEnv {
  if (process.env.NODE_ENV !== 'production') {
    for (const file of ENV_FILE_PATHS) {
      if (existsSync(file)) process.loadEnvFile(file);
    }
  }
  const result = envSchema.safeParse(process.env);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

let cached: ServerEnv | undefined;

/**
 * Validated environment, parsed once. The Nitro plugin
 * src/server-plugins/validate-env.ts calls it at server start.
 */
export function getServerEnv(): ServerEnv {
  cached ??= loadServerEnv();
  return cached;
}
