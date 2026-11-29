import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Node only: used by vite.config.ts (build check) and unit tests, never by the app.

/** Every Markdown file under `docsDir`, keyed `docs/<relative path>` as `createLibrary` expects. */
export function readDocsFolder(docsDir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(docsDir, { recursive: true })) {
    const relative = String(entry).replaceAll('\\', '/');
    if (!relative.endsWith('.md')) continue;
    files[`docs/${relative}`] = readFileSync(join(docsDir, relative), 'utf8');
  }
  return files;
}
