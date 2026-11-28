import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts on purpose: no TanStack Start or Nitro plugins in tests.
export default defineConfig({
  test: { include: ['src/**/*.spec.ts'] },
});
