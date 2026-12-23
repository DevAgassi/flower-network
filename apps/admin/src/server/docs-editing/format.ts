import type { Options } from 'prettier';

/** Same as `.prettierrc` in the repository root (format.spec.ts compares them). */
export const PRETTIER_OPTIONS = {
  singleQuote: true,
  trailingComma: 'all',
} as const satisfies Options;

/**
 * Formats a document exactly like `pnpm format` does, code blocks included, so
 * the pull request passes `format:check`. Prettier is loaded on the first save:
 * the standalone build with explicit plugins, because the server is bundled and
 * the main build looks its plugins up on disk.
 */
export async function formatDoc(raw: string): Promise<string> {
  const [{ format }, ...plugins] = await Promise.all([
    import('prettier/standalone'),
    import('prettier/plugins/markdown'),
    import('prettier/plugins/yaml'),
    import('prettier/plugins/estree'),
    import('prettier/plugins/babel'),
    import('prettier/plugins/typescript'),
    import('prettier/plugins/postcss'),
    import('prettier/plugins/html'),
    import('prettier/plugins/graphql'),
  ]);
  return format(raw, {
    ...PRETTIER_OPTIONS,
    parser: 'markdown',
    plugins: plugins as Options['plugins'],
  });
}
