// Where edited documents go (ADM-05). The editor works with this interface, so
// the hosting of the repository can be replaced and tests need no network.

/** A document as it is on the base branch now. */
export interface DocFile {
  /** Whole file, frontmatter included. */
  raw: string;
  /** Git's hash of the content: equal ids mean equal content. */
  blobId: string;
  /** The commit the file was read at; a proposal is built on top of it. */
  commit: string;
}

export interface Proposal {
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
}

export interface NewProposal {
  /** Path in the repository, e.g. `docs/modules/pos/README.md`. */
  file: string;
  content: string;
  /** Commit the change is based on. */
  commit: string;
  branch: string;
  /** Subject of the commit and title of the pull request. */
  title: string;
  /** Description of the pull request (Markdown). */
  description: string;
}

export interface DocsRepository {
  /** The file at the head of the base branch; null when it does not exist. */
  read(file: string): Promise<DocFile | null>;
  /** The proposal made from exactly this branch, in any state. */
  find(branch: string): Promise<Proposal | null>;
  /** Open proposals whose branch the caller recognises. */
  listOpen(isWanted: (branch: string) => boolean): Promise<Proposal[]>;
  /**
   * Opens a proposal that changes one file. Safe to repeat and to run twice at
   * the same time: the same branch always gives the same proposal.
   */
  propose(proposal: NewProposal): Promise<Proposal>;
}

/** The repository could not answer: network, token, limit or an unexpected reply. Never carries the token. */
export class DocsRepositoryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DocsRepositoryError';
  }
}
