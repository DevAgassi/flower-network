import { getServerEnv } from '#/env.server';
import { bundledFiles, getLibrary } from '#/server/docs';
import type { EditingDeps } from './editing';
import { FakeDocsRepository } from './fake-repository';
import { GitHubDocsRepository } from './github-repository';
import type { DocsRepository } from './repository';

// Server only: import from server function handlers, never from components.

function createRepository(): DocsRepository | null {
  const env = getServerEnv();
  switch (env.DOCS_EDITING) {
    case 'none':
      return null;
    case 'fake':
      return new FakeDocsRepository(bundledFiles());
    case 'github':
      // The environment schema guarantees both values.
      return new GitHubDocsRepository({
        token: env.DOCS_GITHUB_TOKEN!,
        repository: env.DOCS_GITHUB_REPOSITORY!,
        branch: env.DOCS_GITHUB_BRANCH,
      });
  }
}

/** One JSON line per event, like the logs of the API. */
function log(event: string, fields: Record<string, unknown>): void {
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), event, ...fields })}\n`,
  );
}

let repository: DocsRepository | null | undefined;

/** Chosen by `DOCS_EDITING` once per server process; null = editing is off. */
export function getDocsRepository(): DocsRepository | null {
  if (repository === undefined) repository = createRepository();
  return repository;
}

export function editingDeps(): EditingDeps {
  return { repository: getDocsRepository(), library: getLibrary(), log };
}
