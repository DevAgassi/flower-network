// Where a link inside a document leads. Documents link to each other and to
// code with paths relative to the file in the repository (so they work on
// GitHub too); the admin maps them to its own pages or to GitHub.

/** The public repository; links to code and files outside docs/ open there. */
export const REPOSITORY_URL = 'https://github.com/DevAgassi/flower-network';
const BRANCH = 'main';

export type DocLink =
  /** Another document: open it in the admin (when the role may read it). */
  | { kind: 'doc'; path: string; hash?: string }
  /** A heading of the same document. */
  | { kind: 'anchor'; hash: string }
  /** A web page, mail address, or a repository file shown on GitHub. */
  | { kind: 'external'; href: string }
  /** Nothing to open (unknown protocol, path above the repository): render the text only. */
  | { kind: 'text' };

/** `a/b/../c` -> `a/c`; null when the path climbs above the repository root. */
function normalize(segments: string[]): string[] | null {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(segment);
  }
  return out;
}

function safeDecode(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

/**
 * Resolves `href` written in the document at `fromPath` (relative to docs/,
 * without `.md`, e.g. `modules/inventory/guides/stock`).
 */
export function resolveDocLink(fromPath: string, href: string): DocLink {
  const trimmed = href.trim();
  if (!trimmed) return { kind: 'text' };
  if (trimmed.startsWith('#')) {
    const hash = trimmed.slice(1);
    return hash ? { kind: 'anchor', hash } : { kind: 'text' };
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (scheme) {
    return ['http', 'https', 'mailto'].includes(scheme[1].toLowerCase())
      ? { kind: 'external', href: trimmed }
      : { kind: 'text' };
  }
  if (trimmed.startsWith('//')) return { kind: 'text' };

  const hashAt = trimmed.indexOf('#');
  const target = hashAt === -1 ? trimmed : trimmed.slice(0, hashAt);
  const hash =
    hashAt === -1 ? undefined : trimmed.slice(hashAt + 1) || undefined;
  const file = safeDecode(target.split('?')[0]);

  // GitHub reads `/x` as the repository root; everything else is relative to the document's folder.
  const base = file.startsWith('/')
    ? []
    : ['docs', ...fromPath.split('/').slice(0, -1)];
  const segments = normalize([...base, ...file.split('/')]);
  if (segments === null) return { kind: 'text' };
  if (segments.length === 0) {
    return { kind: 'external', href: REPOSITORY_URL };
  }

  const repoPath = segments.join('/');
  if (
    segments[0] === 'docs' &&
    segments.length > 1 &&
    repoPath.endsWith('.md') &&
    !segments.includes('_templates')
  ) {
    return {
      kind: 'doc',
      path: repoPath.slice('docs/'.length, -'.md'.length),
      hash,
    };
  }
  const encoded = segments.map(encodeURIComponent).join('/');
  return {
    kind: 'external',
    href: `${REPOSITORY_URL}/blob/${BRANCH}/${encoded}${hash ? `#${hash}` : ''}`,
  };
}
