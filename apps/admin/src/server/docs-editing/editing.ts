import { createHash } from 'node:crypto';
import {
  type Doc,
  type Library,
  type ReaderRole,
  canRead,
  parseDoc,
  splitSource,
} from '#/docs/library';
import { formatDoc } from './format';
import {
  type DocFile,
  type DocsRepository,
  DocsRepositoryError,
  type Proposal,
} from './repository';

// The rules of editing a document (ADM-05): who may, on which text, and what
// becomes a proposal. No framework here: server functions pass the editor in.

export const EDIT_PERMISSION = 'docs:edit';

/** The signed-in user, as the API describes them. */
export interface Editor {
  id: string;
  role: ReaderRole;
  permissions: readonly string[];
}

export interface EditingDeps {
  /** null = editing is off (`DOCS_EDITING=none`). */
  repository: DocsRepository | null;
  library: Library;
  /** Technical log; receives no text of the document and no personal data except the staff id. */
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type DocEditError =
  /** No such document, or not for this user: one answer, so nothing leaks. */
  | 'notFound'
  /** The document on the base branch is not the one the editor started from. */
  | 'changed'
  /** Nothing differs from the base branch. */
  | 'unchanged'
  /** The repository did not answer or refused. */
  | 'unavailable';
export type DocEditFailure = { ok: false; error: DocEditError };

/** What the editor screen starts from. */
export interface DocDraft {
  path: string;
  title: string;
  module: string;
  /** Text without the frontmatter, as it is on the base branch now. */
  body: string;
  blobId: string;
  /** Proposals for this document that wait for a review. */
  open: Proposal[];
}

export interface DocEdit {
  path: string;
  body: string;
  /** `blobId` of the draft the text was typed over. */
  blobId: string;
  comment: string;
}

const fail = (error: DocEditError): DocEditFailure => ({ ok: false, error });

export function canEditDocs(
  editor: Pick<Editor, 'permissions'>,
  repository: DocsRepository | null,
): repository is DocsRepository {
  return repository !== null && editor.permissions.includes(EDIT_PERMISSION);
}

const fileOf = (path: string) => `docs/${path}.md`;

/** Branches of a document: `docs-edit/<path>/<hash>`. */
const branchPrefix = (path: string) =>
  `docs-edit/${path.replace(/[^A-Za-z0-9/_-]+/g, '-')}/`;
const BRANCH_HASH = /^[0-9a-f]{20}$/;

/**
 * The same text typed over the same version always gets the same branch: that
 * is what makes a repeated save safe. `round` counts how often this change was
 * merged and reverted before.
 */
export function branchOf(edit: Omit<DocEdit, 'comment'>, round = 0): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([edit.path, edit.blobId, edit.body, round]))
    .digest('hex')
    .slice(0, 20);
  return branchPrefix(edit.path) + hash;
}

export function isBranchOf(path: string, branch: string): boolean {
  const prefix = branchPrefix(path);
  // The rest must be a hash: `modules/pos` is also the prefix of `modules/pos/README`.
  return (
    branch.startsWith(prefix) && BRANCH_HASH.test(branch.slice(prefix.length))
  );
}

/** The comment inside a code block, where GitHub acts on neither `@name` nor `Closes #1`. */
export function describe(path: string, comment: string): string {
  const lines = [
    "Proposed in the admin's documentation editor.",
    '',
    `Document: \`${fileOf(path)}\``,
  ];
  if (comment) {
    const longest = Math.max(
      0,
      ...[...comment.matchAll(/`+/g)].map(([run]) => run.length),
    );
    const fence = '`'.repeat(Math.max(3, longest + 1));
    lines.push('', 'Comment:', '', `${fence}text`, comment, fence);
  }
  return `${lines.join('\n')}\n`;
}

/** The document in this build, when the user may edit it. */
function editableDoc(
  deps: EditingDeps,
  editor: Editor,
  path: string,
): Doc | null {
  const doc = deps.library.byPath.get(path);
  return doc && canRead(editor.role, doc) ? doc : null;
}

/**
 * The document on the base branch, when the user may edit it. The audience is
 * checked again: it may have changed since this build.
 */
async function currentDoc(
  repository: DocsRepository,
  editor: Editor,
  path: string,
): Promise<{ doc: Doc; file: DocFile } | null> {
  const file = await repository.read(fileOf(path));
  if (!file) return null;
  const { doc, problems } = parseDoc(path, file.raw);
  if (!doc) {
    throw new DocsRepositoryError(
      `Invalid document on the base branch: ${problems.join('; ')}`,
    );
  }
  return canRead(editor.role, doc) ? { doc, file } : null;
}

/** Repository trouble becomes a failure the screen can show; the reason goes to the log. */
async function guarded<T>(
  deps: EditingDeps,
  path: string,
  work: () => Promise<T>,
): Promise<T | DocEditFailure> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof DocsRepositoryError)) throw error;
    deps.log('docs_edit_failed', {
      path,
      reason: error.message,
      cause: error.cause instanceof Error ? error.cause.message : undefined,
    });
    return fail('unavailable');
  }
}

export async function loadDraft(
  deps: EditingDeps,
  editor: Editor,
  path: string,
): Promise<{ ok: true; draft: DocDraft } | DocEditFailure> {
  const { repository } = deps;
  if (!canEditDocs(editor, repository) || !editableDoc(deps, editor, path)) {
    return fail('notFound');
  }
  return guarded(deps, path, async () => {
    const [current, open] = await Promise.all([
      currentDoc(repository, editor, path),
      repository.listOpen((branch) => isBranchOf(path, branch)),
    ]);
    if (!current) return fail('notFound');
    const { doc, file } = current;
    return {
      ok: true as const,
      draft: {
        path,
        title: doc.title,
        module: doc.module,
        body: doc.body,
        blobId: file.blobId,
        open: open.map(({ number, url, state }) => ({ number, url, state })),
      },
    };
  });
}

export async function proposeEdit(
  deps: EditingDeps,
  editor: Editor,
  edit: DocEdit,
): Promise<{ ok: true; proposal: Proposal } | DocEditFailure> {
  const { repository } = deps;
  const { path, blobId } = edit;
  if (!canEditDocs(editor, repository) || !editableDoc(deps, editor, path)) {
    return fail('notFound');
  }
  const body = edit.body.replace(/\r\n?/g, '\n');

  return guarded(deps, path, async () => {
    // First: the answer to an earlier save may have been lost, and the base
    // branch may have moved since (even by merging this very proposal).
    let round = 0;
    let branch = branchOf({ path, blobId, body });
    let proposal = await repository.find(branch);
    while (proposal?.state === 'merged') {
      const current = await currentDoc(repository, editor, path);
      if (current?.file.blobId !== blobId) break;
      // Merged, and yet the document is the old one: the change was reverted,
      // and this is a new attempt that needs a branch of its own.
      branch = branchOf({ path, blobId, body }, ++round);
      proposal = await repository.find(branch);
    }
    if (!proposal) {
      const current = await currentDoc(repository, editor, path);
      if (!current) return fail('notFound');
      const { doc, file } = current;
      if (file.blobId !== blobId) return fail('changed');

      const { head } = splitSource(file.raw);
      const content = await formatDoc(`${head}\n${body.trim()}\n`);
      if (content === file.raw) return fail('unchanged');

      proposal = await repository.propose({
        file: fileOf(path),
        content,
        commit: file.commit,
        branch,
        title: `docs: edit "${doc.title}"`,
        description: describe(path, edit.comment.trim()),
      });
    }
    // The public pull request does not say who proposed it; this line does.
    deps.log('docs_edit_proposed', {
      path,
      staffId: editor.id,
      pullRequest: proposal.number,
    });
    const { number, url, state } = proposal;
    return { ok: true as const, proposal: { number, url, state } };
  });
}
