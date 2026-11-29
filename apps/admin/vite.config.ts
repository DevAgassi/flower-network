import { defineConfig } from 'vite';
import { devtools } from '@tanstack/devtools-vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { nitro } from 'nitro/vite';

export default defineConfig(({ command }) => {
  // `vite build` prerenders the SPA shell with a preview server in production
  // mode, which runs validate-env without a deployment environment. The value
  // is not baked into the output; the real server reads its own API_URL.
  if (command === 'build') process.env.API_URL ??= 'http://localhost:3001';

  return {
    resolve: { tsconfigPaths: true },
    plugins: [
      devtools(),
      // validate-env runs once at server start and exits on invalid configuration.
      nitro({
        plugins: ['./src/server-plugins/validate-env.ts'],
        // React libraries mark modules "use client"; the server bundle has no
        // server components, so dropping the directive is correct and the
        // warning per module is noise.
        rolldownConfig: { checks: { moduleLevelDirective: false } },
      }),
      tailwindcss(),
      // SPA mode: the HTML shell is prerendered at build; pages render in the browser.
      tanstackStart({ spa: { enabled: true } }),
      viteReact(),
    ],
  };
});
