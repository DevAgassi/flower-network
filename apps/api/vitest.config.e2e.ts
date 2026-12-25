import { configDefaults, defineConfig } from 'vitest/config';
import { e2eEnvironment } from './test/e2e-environment.js';

/**
 * Specs that must not share the database with other running apps. Every e2e
 * app runs its own outbox relay, and any relay may claim any message: the
 * notifications spec replaces the email channel with a capturing one, so a
 * message claimed by another spec's app is sent through the real channel and
 * never reaches the capture (the row turns `sent`, the capture stays empty).
 * These files run after every other spec has finished, each in a group of
 * its own: two of them in one group would run in parallel and race each other.
 */
const ALONE = [
  'test/notifications.e2e-spec.ts',
  'test/pos-orders.e2e-spec.ts',
  'test/fiscal-registration.e2e-spec.ts',
  'test/fiscal-online.e2e-spec.ts',
  'test/fiscal-checkbox.e2e-spec.ts',
];

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    globalSetup: ['./test/e2e-database.ts'],
    // Every spec file boots its own app, and files run in parallel (one per
    // core but one): with the default pool of 10 the apps together exceeded
    // PostgreSQL's 100 connections ("too many clients already"). Five per
    // app still lets the concurrency tests run their transactions side by
    // side. A real environment variable wins over the .env files.
    env: {
      // A database of this run, never the development one.
      ...e2eEnvironment(),
      DATABASE_POOL_MAX: '5',
      // Every spec shares the client address 127.0.0.1, so the real limits
      // would trip across files. test/rate-limits.e2e-spec.ts replaces the
      // policy with small limits.
      RATE_LIMITS: 'off',
      // A developer's captcha keys must not reach the sign-in specs;
      // test/captcha.e2e-spec.ts replaces the provider.
      CAPTCHA_PROVIDER: 'none',
      // Tests never call the address search service.
      GEOCODING_PROVIDER: 'none',
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['**/*.e2e-spec.ts'],
          exclude: [...configDefaults.exclude, ...ALONE],
          sequence: { groupOrder: 0 },
        },
      },
      ...ALONE.map((file, index) => ({
        extends: true as const,
        test: {
          name: `e2e-alone-${index + 1}`,
          include: [file],
          sequence: { groupOrder: index + 1 },
        },
      })),
    ],
  },
});
