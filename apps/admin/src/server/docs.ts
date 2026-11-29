import { type Library, createLibrary } from '#/docs/library';

// Server only: import from server function handlers, never from components.

// Every document of the repository's docs/ folder, bundled into the server
// build as text. The browser bundle never contains them: server functions
// send only what the user's role may read.
const files = import.meta.glob<string>(
  ['../../../../docs/**/*.md', '!../../../../docs/_templates/**'],
  { query: '?raw', import: 'default', eager: true },
);

let library: Library | undefined;

/** Parsed once per server process; throws on an invalid document (the build already rejects them). */
export function getLibrary(): Library {
  library ??= createLibrary(files);
  return library;
}
