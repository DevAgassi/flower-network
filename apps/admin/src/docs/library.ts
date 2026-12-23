// The documentation library: parses the Markdown files of `docs/`, decides who
// may read them and searches them. Pure and dependency-free: it runs in the
// admin server (server/docs.ts), in the browser (types, grouping), in unit
// tests and in vite.config.ts, which validates docs/ at build.

export const DOC_KINDS = [
  'overview',
  'reference',
  'guide',
  'journal',
  'process',
] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** `audience` values (docs/README.md): staff roles, plus `developer` and `customer`. */
export const DOC_AUDIENCES = [
  'developer',
  'owner',
  'admin',
  'florist',
  'courier',
  'customer',
] as const;
export type DocAudience = (typeof DOC_AUDIENCES)[number];

/** Staff roles that read documentation (mirrors the API's `StaffRole`). */
export type ReaderRole = 'owner' | 'admin' | 'florist' | 'courier';

/** A parsed document. `path` is relative to `docs/` without `.md`, e.g. `modules/inventory/guides/stock`. */
export interface Doc {
  path: string;
  title: string;
  module: string;
  kind: DocKind;
  audience: DocAudience[];
  /** Markdown without the frontmatter. */
  body: string;
  /** Body as plain text, for search and snippets. */
  text: string;
}

/** What the browser gets for the list: no body, no audience. */
export interface DocSummary {
  path: string;
  title: string;
  module: string;
  kind: DocKind;
}

/** A search match with a piece of the text around the first hit. */
export interface DocHit extends DocSummary {
  snippet: string;
}

export interface DocGroup {
  module: string;
  docs: DocSummary[];
}

export interface Library {
  docs: Doc[];
  byPath: ReadonlyMap<string, Doc>;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const MODULE_NAME = /^[a-z][a-z0-9-]*$/;
const MAX_TITLE = 200;

/** Thrown with every problem found, one per line, so the build lists them all at once. */
export class DocsError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Invalid documentation (${problems.length}):\n  - ${problems.join('\n  - ')}`,
    );
    this.name = 'DocsError';
  }
}

/**
 * Path of a document from its file name, or null when it is not one: files
 * outside `docs/`, templates and non-Markdown files. Accepts any prefix up to
 * `docs/` (`../../../../docs/x.md` from import.meta.glob, `docs/x.md`).
 */
export function docPathOf(file: string): string | null {
  const normalized = file.replaceAll('\\', '/');
  const match = /(?:^|\/)docs\/(.+)\.md$/.exec(normalized);
  if (!match) return null;
  const path = match[1];
  if (path.split('/').includes('_templates')) return null;
  return path;
}

function unquote(value: string): string {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
}

/** Cuts a file into its frontmatter block (with the `---` lines; empty when there is none) and the Markdown after it. */
export function splitSource(raw: string): { head: string; body: string } {
  const head = FRONTMATTER.exec(raw)?.[0] ?? '';
  return { head, body: raw.slice(head.length).replace(/^\s+/, '') };
}

/** Parses one document; returns the problems instead of throwing, so a build reports all of them. */
export function parseDoc(
  path: string,
  raw: string,
): { doc: Doc; problems: [] } | { doc: null; problems: string[] } {
  const problems: string[] = [];
  const match = FRONTMATTER.exec(raw);
  if (!match) return { doc: null, problems: [`${path}: no frontmatter`] };

  const fields = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const colon = line.indexOf(':');
    if (colon < 1) {
      problems.push(`${path}: frontmatter line without "key:": ${line.trim()}`);
      continue;
    }
    const value = line
      .slice(colon + 1)
      .replace(/(^|\s)#.*$/, '')
      .trim();
    fields.set(line.slice(0, colon).trim(), unquote(value));
  }

  const title = fields.get('title') ?? '';
  if (!title) problems.push(`${path}: frontmatter has no "title"`);
  else if (title.length > MAX_TITLE) {
    problems.push(`${path}: title is longer than ${MAX_TITLE} characters`);
  }

  const module = fields.get('module') ?? '';
  if (!module) problems.push(`${path}: frontmatter has no "module"`);
  else if (!MODULE_NAME.test(module)) {
    problems.push(`${path}: module "${module}" is not a folder name`);
  }

  const kind = fields.get('kind') ?? '';
  if (!kind) problems.push(`${path}: frontmatter has no "kind"`);
  else if (!(DOC_KINDS as readonly string[]).includes(kind)) {
    problems.push(`${path}: unknown kind "${kind}"`);
  }

  const audience: DocAudience[] = [];
  const list = /^\[(.*)\]$/.exec(fields.get('audience') ?? '');
  if (!fields.get('audience')) {
    problems.push(`${path}: frontmatter has no "audience"`);
  } else if (!list) {
    problems.push(`${path}: audience must be a list, e.g. [developer]`);
  } else {
    for (const value of list[1]
      .split(',')
      .map((item) => unquote(item.trim()))) {
      if ((DOC_AUDIENCES as readonly string[]).includes(value)) {
        audience.push(value as DocAudience);
      } else {
        problems.push(`${path}: unknown audience "${value}"`);
      }
    }
  }

  if (problems.length > 0) return { doc: null, problems };
  const { body } = splitSource(raw);
  return {
    doc: {
      path,
      title,
      module,
      kind: kind as DocKind,
      audience,
      body,
      text: plainText(body),
    },
    problems: [],
  };
}

/**
 * Builds the library from `file name -> Markdown` (see `docPathOf`); files
 * that are not documents are skipped. Throws `DocsError` listing every
 * invalid document: a broken document fails the build, not the page.
 */
export function createLibrary(files: Record<string, string>): Library {
  const problems: string[] = [];
  const docs: Doc[] = [];
  for (const [file, raw] of Object.entries(files)) {
    const path = docPathOf(file);
    if (path === null) continue;
    const result = parseDoc(path, raw);
    if (result.doc) docs.push(result.doc);
    else problems.push(...result.problems);
  }
  if (problems.length > 0) throw new DocsError(problems);
  docs.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  return { docs, byPath: new Map(docs.map((doc) => [doc.path, doc])) };
}

/** The owner reads everything; any other role reads the documents whose audience lists it. */
export function canRead(role: ReaderRole, doc: Pick<Doc, 'audience'>): boolean {
  return role === 'owner' || doc.audience.includes(role);
}

export function readableDocs(docs: readonly Doc[], role: ReaderRole): Doc[] {
  return docs.filter((doc) => canRead(role, doc));
}

export function summarize(doc: Doc): DocSummary {
  return {
    path: doc.path,
    title: doc.title,
    module: doc.module,
    kind: doc.kind,
  };
}

/** Markdown to searchable text: no syntax, link targets, fences, table rules or extra spaces. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/^#\s.*$/m, '') // the page title repeats the frontmatter title
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^\s*(```|~~~).*$/gm, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, ' ')
    .replace(/^\s{0,3}(#{1,6}|>)\s?/gm, '')
    .replace(/[`*|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SNIPPET_BEFORE = 60;
const SNIPPET_LENGTH = 180;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function snippetAt(text: string, index: number): string {
  let start = Math.max(0, index - SNIPPET_BEFORE);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < index) start = space + 1;
  }
  let end = Math.min(text.length, start + SNIPPET_LENGTH);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > index) end = space;
  }
  return `${start > 0 ? '… ' : ''}${text.slice(start, end)}${end < text.length ? ' …' : ''}`;
}

/** Order inside a module: guides first, journals last. */
const KIND_ORDER: readonly DocKind[] = [
  'guide',
  'overview',
  'reference',
  'process',
  'journal',
];

function byKindThenTitle(a: DocSummary, b: DocSummary): number {
  return (
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    a.title.localeCompare(b.title, 'en')
  );
}

/**
 * Case-insensitive search: every word of the query must appear in the title
 * or the text. Documents with all words in the title come first, then some,
 * then text-only matches.
 */
export function searchDocs(
  docs: readonly Doc[],
  query: string,
  limit = 50,
): DocHit[] {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 10)
    .map((term) => new RegExp(escapeRegExp(term), 'iu'));
  if (terms.length === 0) return [];

  const hits: { hit: DocHit; score: number }[] = [];
  for (const doc of docs) {
    const inTitle = terms.filter((term) => term.test(doc.title)).length;
    const matchesAll = terms.every(
      (term) => term.test(doc.title) || term.test(doc.text),
    );
    if (!matchesAll) continue;
    const firstInText = terms
      .map((term) => doc.text.search(term))
      .filter((index) => index !== -1);
    const snippet =
      firstInText.length > 0
        ? snippetAt(doc.text, Math.min(...firstInText))
        : snippetAt(doc.text, 0);
    hits.push({
      hit: { ...summarize(doc), snippet },
      score: inTitle === terms.length ? 2 : inTitle > 0 ? 1 : 0,
    });
  }
  return hits
    .sort((a, b) => b.score - a.score || byKindThenTitle(a.hit, b.hit))
    .slice(0, limit)
    .map(({ hit }) => hit);
}

/** Module order on the documentation page: staff work first, technical areas last; unknown modules after, by name. */
export const MODULE_ORDER = [
  'product',
  'admin-ui',
  'catalog',
  'locations',
  'inventory',
  'procurement',
  'identity',
  'architecture',
  'platform',
  'apps',
  'process',
  'docs',
] as const;
export type KnownModule = (typeof MODULE_ORDER)[number];

export function isKnownModule(module: string): module is KnownModule {
  return (MODULE_ORDER as readonly string[]).includes(module);
}

function moduleRank(module: string): number {
  const index = (MODULE_ORDER as readonly string[]).indexOf(module);
  return index === -1 ? MODULE_ORDER.length : index;
}

/** Documents grouped by module, in `MODULE_ORDER`; inside a group guides first, then by title. */
export function groupDocs(docs: readonly DocSummary[]): DocGroup[] {
  const groups = new Map<string, DocSummary[]>();
  for (const doc of docs) {
    const group = groups.get(doc.module);
    if (group) group.push(doc);
    else groups.set(doc.module, [doc]);
  }
  return [...groups.entries()]
    .sort(
      ([a], [b]) => moduleRank(a) - moduleRank(b) || a.localeCompare(b, 'en'),
    )
    .map(([module, items]) => ({ module, docs: items.sort(byKindThenTitle) }));
}
