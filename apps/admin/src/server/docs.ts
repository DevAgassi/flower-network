import { type Library, createLibrary, docPathOf } from '#/docs/library';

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

/** The bundled files as `docs/<path>.md` -> whole text, for the fake repository of the editor. */
export function bundledFiles(): [string, string][] {
  return Object.entries(files).flatMap(([file, raw]): [string, string][] => {
    const path = docPathOf(file);
    return path === null
      ? []
      : [[`docs/${path}.md`, raw.replace(/\r\n/g, '\n')]];
  });
}
