import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary } from '#/docs/library';
import {
  type EditingDeps,
  type Editor,
  branchOf,
  describe as describeProposal,
  isBranchOf,
  loadDraft,
  proposeEdit,
} from './editing';
import { FakeDocsRepository, blobIdOf } from './fake-repository';
import { DocsRepositoryError } from './repository';

const doc = (audience: string, body: string) =>
  `---\ntitle: Stock\nmodule: inventory\nkind: guide\naudience: [${audience}]\n---\n\n${body}`;

const PATH = 'modules/inventory/guides/stock';
const FILE = `docs/${PATH}.md`;
const STOCK = doc('admin, florist', '# Stock\n\nPress Save.\n');
const SECRET = doc('developer', '# Internals\n\nText.\n');

const admin: Editor = {
  id: 'staff-1',
  role: 'admin',
  permissions: ['docs:edit'],
};
const owner: Editor = { ...admin, id: 'staff-2', role: 'owner' };
const florist: Editor = { id: 'staff-3', role: 'florist', permissions: [] };

let repository: FakeDocsRepository;
let log: ReturnType<typeof vi.fn<EditingDeps['log']>>;
let deps: EditingDeps;

beforeEach(() => {
  const files: [string, string][] = [
    [FILE, STOCK],
    ['docs/secret.md', SECRET],
  ];
  repository = new FakeDocsRepository(files);
  log = vi.fn<EditingDeps['log']>();
  deps = { repository, library: createLibrary(Object.fromEntries(files)), log };
});

const edit = (changes: Partial<Parameters<typeof proposeEdit>[2]> = {}) => ({
  path: PATH,
  blobId: blobIdOf(STOCK),
  body: '# Stock\n\nPress **Post**.\n',
  comment: '',
  ...changes,
});

describe('access', () => {
  const refused = { ok: false, error: 'notFound' };

  it.each([
    ['a user without docs:edit', florist, PATH],
    ['a document of another audience', admin, 'secret'],
    ['a missing document', owner, 'nothing'],
    ['a path outside docs/', owner, '../README'],
  ])('refuses %s', async (_name, editor, path) => {
    const read = vi.spyOn(repository, 'read');
    expect(await loadDraft(deps, editor, path)).toEqual(refused);
    expect(await proposeEdit(deps, editor, edit({ path }))).toEqual(refused);
    expect(read).not.toHaveBeenCalled();
    expect(repository.proposals.size).toBe(0);
  });

  it('refuses everyone while editing is off', async () => {
    deps = { ...deps, repository: null };
    expect(await loadDraft(deps, owner, PATH)).toEqual(refused);
    expect(await proposeEdit(deps, owner, edit())).toEqual(refused);
  });

  it('checks the audience on the base branch too', async () => {
    const hidden = doc('developer', '# Stock\n\nPress Save.\n');
    repository.files.set(FILE, hidden);
    expect(await loadDraft(deps, admin, PATH)).toEqual(refused);
    expect(
      await proposeEdit(deps, admin, edit({ blobId: blobIdOf(hidden) })),
    ).toEqual(refused);
    expect((await loadDraft(deps, owner, PATH)).ok).toBe(true);
  });
});

describe('loadDraft', () => {
  it('returns the text of the base branch, not of this build', async () => {
    const newer = doc('admin', '# Stock\n\nNewer.\n');
    repository.files.set(FILE, newer);
    expect(await loadDraft(deps, admin, PATH)).toEqual({
      ok: true,
      draft: {
        path: PATH,
        title: 'Stock',
        module: 'inventory',
        body: '# Stock\n\nNewer.\n',
        blobId: blobIdOf(newer),
        open: [],
      },
    });
  });

  it('lists the open proposals of this document only', async () => {
    const result = await proposeEdit(deps, admin, edit());
    await proposeEdit(
      deps,
      owner,
      edit({ path: 'secret', blobId: blobIdOf(SECRET) }),
    );
    const loaded = await loadDraft(deps, admin, PATH);
    expect(result.ok && loaded.ok && loaded.draft.open).toEqual([
      result.ok && result.proposal,
    ]);
  });
});

describe('proposeEdit', () => {
  it('changes the text, keeps the frontmatter and formats the result', async () => {
    const body = '# Stock\r\n\r\n* one\r\n* two\r\n\r\n\r\n';
    const result = await proposeEdit(deps, admin, edit({ body }));
    expect(result).toMatchObject({ ok: true, proposal: { state: 'open' } });
    const [proposal] = repository.proposals.values();
    expect(proposal).toMatchObject({
      file: FILE,
      title: 'docs: edit "Stock"',
      content: doc('admin, florist', '# Stock\n\n- one\n- two\n'),
    });
  });

  it('does not let the text replace the frontmatter', async () => {
    const body = '---\naudience: [courier]\n---\n\n# Stock\n';
    await proposeEdit(deps, admin, edit({ body }));
    const [proposal] = repository.proposals.values();
    expect(
      createLibrary({ [FILE]: proposal.content }).docs[0].audience,
    ).toEqual(['admin', 'florist']);
  });

  it('gives one proposal for a repeated and for a parallel save', async () => {
    const results = await Promise.all([
      proposeEdit(deps, admin, edit()),
      proposeEdit(deps, admin, edit()),
    ]);
    const repeated = await proposeEdit(deps, admin, edit());
    expect(repository.proposals.size).toBe(1);
    expect(results[1]).toEqual(results[0]);
    expect(repeated).toEqual(results[0]);
  });

  it('returns the proposal of a lost answer even after the document moved on', async () => {
    const first = await proposeEdit(deps, admin, edit());
    repository.files.set(FILE, doc('admin', '# Stock\n\nMerged.\n'));
    expect(await proposeEdit(deps, admin, edit())).toEqual(first);
  });

  it('proposes a change again after it was merged and reverted, each time once', async () => {
    const numbers: number[] = [];
    for (let round = 0; round < 3; round++) {
      const result = await proposeEdit(deps, admin, edit());
      expect(await proposeEdit(deps, admin, edit())).toEqual(result);
      expect(result).toMatchObject({ ok: true, proposal: { state: 'open' } });
      if (result.ok) numbers.push(result.proposal.number);
      // Merged; the file is the old one again, so the merge was reverted.
      for (const proposal of repository.proposals.values()) {
        proposal.state = 'merged';
      }
    }
    expect(numbers).toEqual([1, 2, 3]);
  });

  it('says that a merged change is merged while it stands', async () => {
    await proposeEdit(deps, admin, edit());
    const [proposal] = repository.proposals.values();
    proposal.state = 'merged';
    repository.files.set(FILE, proposal.content);
    expect(await proposeEdit(deps, admin, edit())).toMatchObject({
      ok: true,
      proposal: { number: 1, state: 'merged' },
    });
    expect(repository.proposals.size).toBe(1);
  });

  it('does not open a declined change again', async () => {
    await proposeEdit(deps, admin, edit());
    const [proposal] = repository.proposals.values();
    proposal.state = 'closed';
    expect(await proposeEdit(deps, admin, edit())).toMatchObject({
      ok: true,
      proposal: { number: 1, state: 'closed' },
    });
  });

  it('refuses a text typed over an older version', async () => {
    repository.files.set(FILE, doc('admin', '# Stock\n\nOther.\n'));
    expect(await proposeEdit(deps, admin, edit())).toEqual({
      ok: false,
      error: 'changed',
    });
    expect(repository.proposals.size).toBe(0);
  });

  it('creates nothing when only the formatting differs', async () => {
    const body = '\n# Stock\n\n\nPress Save.';
    expect(await proposeEdit(deps, admin, edit({ body }))).toEqual({
      ok: false,
      error: 'unchanged',
    });
    expect(repository.proposals.size).toBe(0);
  });

  it('keeps the author out of the proposal and in the log', async () => {
    await proposeEdit(deps, admin, edit({ comment: 'Button renamed' }));
    const [proposal] = repository.proposals.values();
    expect(proposal.description).toContain('Button renamed');
    expect(JSON.stringify(proposal)).not.toContain(admin.id);
    expect(log).toHaveBeenCalledWith('docs_edit_proposed', {
      path: PATH,
      staffId: admin.id,
      pullRequest: 1,
    });
  });

  it('answers "unavailable" and logs the reason when the repository fails', async () => {
    vi.spyOn(repository, 'propose').mockRejectedValue(
      new DocsRepositoryError('GitHub answered 401'),
    );
    expect(await proposeEdit(deps, admin, edit())).toEqual({
      ok: false,
      error: 'unavailable',
    });
    expect(log).toHaveBeenCalledWith(
      'docs_edit_failed',
      expect.objectContaining({ reason: 'GitHub answered 401' }),
    );
  });

  it('does not hide a programming error', async () => {
    vi.spyOn(repository, 'read').mockRejectedValue(new TypeError('bug'));
    await expect(proposeEdit(deps, admin, edit())).rejects.toThrow('bug');
  });
});

describe('branches', () => {
  const base = { path: 'modules/pos', blobId: 'a'.repeat(40), body: 'x' };

  it('depend on the document, its version and the text', () => {
    const names = [
      base,
      { ...base, path: 'modules/pos/README' },
      { ...base, blobId: 'b'.repeat(40) },
      { ...base, body: 'y' },
    ].map(branchOf);
    expect(new Set(names).size).toBe(4);
    expect(branchOf({ ...base })).toBe(names[0]);
  });

  it('belong to exactly one document', () => {
    const nested = branchOf({ ...base, path: 'modules/pos/README' });
    expect(isBranchOf('modules/pos/README', nested)).toBe(true);
    expect(isBranchOf('modules/pos', nested)).toBe(false);
    expect(isBranchOf('modules/pos', 'feat/x')).toBe(false);
  });
});

describe('description', () => {
  it('puts the comment into a code block it cannot close', () => {
    const text = describeProposal(PATH, '``` @someone Closes #1 ````');
    expect(text).toContain('\n`````text\n``` @someone Closes #1 ````\n`````\n');
  });

  it('has no comment section without a comment', () => {
    expect(describeProposal(PATH, '')).not.toContain('Comment');
  });
});
