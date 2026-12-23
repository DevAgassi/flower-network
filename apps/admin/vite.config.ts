import { join } from 'node:path';
import { type Plugin, defineConfig } from 'vite';
import { devtools } from '@tanstack/devtools-vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { nitro } from 'nitro/vite';
import { readDocsFolder } from './src/docs/folder.ts';
import { createLibrary } from './src/docs/library.ts';

/**
 * The admin bundles the repository's docs/ (src/server/docs.ts). An invalid
 * document (frontmatter) fails `vite build` here, instead of the page at run time.
 */
function validateDocs(): Plugin {
  return {
    name: 'flower:validate-docs',
    apply: 'build',
    buildStart() {
      createLibrary(readDocsFolder(join(import.meta.dirname, '../../docs')));
    },
  };
}

export default defineConfig(({ command }) => {
  // `vite build` prerenders the SPA shell with a preview server in production
  // mode, which runs validate-env without a deployment environment. The value
  // is not baked into the output; the real server reads its own API_URL.
  if (command === 'build') process.env.API_URL ??= 'http://localhost:3001';

  return {
    resolve: { tsconfigPaths: true },
    // The preview server that prerenders the shell. With the default
    // `localhost` it listens on ::1 while the build asks 127.0.0.1 in a
    // container without IPv6, and the prerender fails without failing the build.
    preview: { host: '127.0.0.1' },
    plugins: [
      validateDocs(),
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
