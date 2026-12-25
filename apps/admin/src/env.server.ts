import { existsSync } from 'node:fs';
import { exactLocale, parseLocaleList } from '@flower/i18n';
import { z } from 'zod';

/** Default API location for local development. */
const DEVELOPMENT_API_URL = 'http://localhost:3001';
const DEVELOPMENT_STOREFRONT_URL = 'http://localhost:3000';

/**
 * .env files read outside production, relative to the app directory
 * (scripts run with cwd = apps/admin). Real environment variables always win.
 */
const ENV_FILE_PATHS = ['.env', '../../.env'];

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** Server-side environment of the admin app. Never import this from client code. */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    API_URL: optional(z.url({ protocol: /^https?$/ })),
    // Links from the admin to the pages of the site; not set = no links.
    STOREFRONT_URL: optional(z.url({ protocol: /^https?$/ })),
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
    // Editing documentation (ADM-05): off, in memory for development, or GitHub pull requests.
    DOCS_EDITING: optional(z.enum(['none', 'fake', 'github'])).transform(
      (v) => v ?? 'none',
    ),
    DOCS_GITHUB_TOKEN: optional(z.string().regex(/^[\x21-\x7e]+$/)),
    DOCS_GITHUB_REPOSITORY: optional(
      z
        .string()
        .regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, 'must be owner/name'),
    ),
    DOCS_GITHUB_BRANCH: optional(z.string()).transform((v) => v ?? 'main'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.DOCS_EDITING === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['DOCS_EDITING'],
        message: 'fake is not allowed in production',
      });
    }
    if (env.DOCS_EDITING === 'github') {
      for (const key of [
        'DOCS_GITHUB_TOKEN',
        'DOCS_GITHUB_REPOSITORY',
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required with DOCS_EDITING=github',
          });
        }
      }
    }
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
  })
  .transform((env) => ({
    ...env,
    API_URL: env.API_URL ?? DEVELOPMENT_API_URL,
    STOREFRONT_URL: (
      env.STOREFRONT_URL ??
      (env.NODE_ENV === 'production' ? undefined : DEVELOPMENT_STOREFRONT_URL)
    )?.replace(/\/+$/, ''),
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
