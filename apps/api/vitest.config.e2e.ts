import { configDefaults, defineConfig } from 'vitest/config';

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
