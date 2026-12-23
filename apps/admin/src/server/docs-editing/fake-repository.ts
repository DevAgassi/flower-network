import { createHash } from 'node:crypto';
import type {
  DocFile,
  DocsRepository,
  NewProposal,
  Proposal,
} from './repository';

/** Git's own blob hash, so the fake's ids look and behave like real ones. */
export function blobIdOf(raw: string): string {
  const bytes = Buffer.from(raw, 'utf8');
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

/**
 * Documents in memory (`DOCS_EDITING=fake`): development and tests. Proposals
 * live until the process ends and are never merged by themselves.
 */
export class FakeDocsRepository implements DocsRepository {
  readonly files: Map<string, string>;
  readonly proposals = new Map<string, NewProposal & Proposal>();

  /** `files`: path in the repository (`docs/a/b.md`) -> whole text. */
  constructor(files: Iterable<readonly [string, string]>) {
    this.files = new Map(files);
  }

  async read(file: string): Promise<DocFile | null> {
    const raw = this.files.get(file);
    if (raw === undefined) return null;
    return { raw, blobId: blobIdOf(raw), commit: 'fake' };
  }

  async find(branch: string): Promise<Proposal | null> {
    return this.proposals.get(branch) ?? null;
  }

  async listOpen(isWanted: (branch: string) => boolean): Promise<Proposal[]> {
    return [...this.proposals.values()].filter(
      (proposal) => proposal.state === 'open' && isWanted(proposal.branch),
    );
  }

  async propose(proposal: NewProposal): Promise<Proposal> {
    const existing = this.proposals.get(proposal.branch);
    if (existing) return existing;
    const number = this.proposals.size + 1;
    const created = {
      ...proposal,
      number,
      url: `https://github.invalid/pull/${number}`,
      state: 'open' as const,
    };
    this.proposals.set(proposal.branch, created);
    return created;
  }
}
