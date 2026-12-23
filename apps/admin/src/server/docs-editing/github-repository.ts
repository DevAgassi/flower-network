import { z } from 'zod';
import {
  type DocFile,
  type DocsRepository,
  DocsRepositoryError,
  type NewProposal,
  type Proposal,
} from './repository';

export interface GitHubDocsOptions {
  /** `owner/name`. */
  repository: string;
  /** Branch that proposals target. */
  branch: string;
  /** Fine-grained token: Contents and Pull requests, read and write, this repository only. */
  token: string;
  fetch?: typeof fetch;
  /** Pause before looking again for a pull request that GitHub says exists. */
  retryDelayMs?: number;
}

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
const FIND_ATTEMPTS = 3;

const refSchema = z.object({ object: z.object({ sha: z.string() }) });
const commitSchema = z.object({ tree: z.object({ sha: z.string() }) });
const createdSchema = z.object({ sha: z.string() });
const contentSchema = z.object({
  type: z.literal('file'),
  encoding: z.literal('base64'),
  content: z.string(),
  sha: z.string(),
});
const pullSchema = z.object({
  number: z.number().int(),
  html_url: z.url({ protocol: /^https$/ }),
  state: z.enum(['open', 'closed']),
  merged_at: z.string().nullish(),
  head: z.object({
    ref: z.string(),
    // null when the fork behind the pull request was deleted.
    repo: z.object({ full_name: z.string() }).nullable(),
  }),
});
type Pull = z.output<typeof pullSchema>;

function toProposal(pull: Pull): Proposal {
  return {
    number: pull.number,
    url: pull.html_url,
    state:
      pull.state === 'open' ? 'open' : pull.merged_at ? 'merged' : 'closed',
  };
}

const encodePath = (path: string) =>
  path.split('/').map(encodeURIComponent).join('/');

/**
 * Documents on GitHub. A proposal is built from Git objects (tree, commit) and
 * the branch is created last, so a failure on the way leaves nothing visible.
 */
export class GitHubDocsRepository implements DocsRepository {
  private readonly fetch: typeof fetch;
  private readonly retryDelayMs: number;

  constructor(private readonly options: GitHubDocsOptions) {
    this.fetch = options.fetch ?? fetch;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
  }

  async read(file: string): Promise<DocFile | null> {
    // Everything is read at one commit, so the text, its id and the base of the proposal agree.
    const ref = await this.expect(
      refSchema,
      'GET',
      `/git/ref/heads/${encodePath(this.options.branch)}`,
    );
    const commit = ref.object.sha;
    const path = `/contents/${encodePath(file)}?ref=${commit}`;
    const response = await this.request('GET', path);
    if (response.status === 404) return null;
    const content = await this.parse(contentSchema, response, 'GET', path);
    return {
      raw: Buffer.from(content.content, 'base64').toString('utf8'),
      blobId: content.sha,
      commit,
    };
  }

  async find(branch: string): Promise<Proposal | null> {
    const owner = this.options.repository.split('/')[0];
    const query = new URLSearchParams({
      state: 'all',
      base: this.options.branch,
      head: `${owner}:${branch}`,
    });
    const pulls = await this.expect(
      z.array(pullSchema),
      'GET',
      `/pulls?${query}`,
    );
    // GitHub ignores a filter it cannot read and returns everything: check the branch here too.
    const own = pulls.filter(
      (pull) => pull.head.ref === branch && this.isOwn(pull),
    );
    const pull = own.find((item) => item.state === 'open') ?? own[0];
    return pull ? toProposal(pull) : null;
  }

  async listOpen(isWanted: (branch: string) => boolean): Promise<Proposal[]> {
    const found: Proposal[] = [];
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({
        state: 'open',
        base: this.options.branch,
        per_page: String(PAGE_SIZE),
        page: String(page),
      });
      const pulls = await this.expect(
        z.array(pullSchema),
        'GET',
        `/pulls?${query}`,
      );
      for (const pull of pulls) {
        // Anyone can open a pull request from a fork with the same branch name.
        if (this.isOwn(pull) && isWanted(pull.head.ref)) {
          found.push(toProposal(pull));
        }
      }
      if (pulls.length < PAGE_SIZE) return found;
    }
  }

  async propose(proposal: NewProposal): Promise<Proposal> {
    const base = await this.expect(
      commitSchema,
      'GET',
      `/git/commits/${proposal.commit}`,
    );
    const tree = await this.expect(createdSchema, 'POST', '/git/trees', {
      base_tree: base.tree.sha,
      tree: [
        {
          path: proposal.file,
          mode: '100644',
          type: 'blob',
          content: proposal.content,
        },
      ],
    });
    const commit = await this.expect(createdSchema, 'POST', '/git/commits', {
      message: proposal.title,
      tree: tree.sha,
      parents: [proposal.commit],
    });

    // 422: the branch exists, from a save whose answer was lost or that runs
    // right now. Its name contains the hash of the change, so it holds the same text.
    await this.create('/git/refs', {
      ref: `refs/heads/${proposal.branch}`,
      sha: commit.sha,
    });
    const created = await this.create('/pulls', {
      title: proposal.title,
      body: proposal.description,
      head: proposal.branch,
      base: this.options.branch,
    });
    if (created) {
      return toProposal(
        await this.parse(pullSchema, created, 'POST', '/pulls'),
      );
    }

    // 422: the other save has opened the pull request; the list may lag behind it.
    for (let attempt = 1; attempt <= FIND_ATTEMPTS; attempt++) {
      const existing = await this.find(proposal.branch);
      if (existing) return existing;
      if (attempt < FIND_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }
    throw new DocsRepositoryError(
      `GitHub refused the pull request of ${proposal.branch}`,
    );
  }

  private isOwn(pull: Pull): boolean {
    return (
      pull.head.repo?.full_name.toLowerCase() ===
      this.options.repository.toLowerCase()
    );
  }

  /** POST that may find its object already there: null on 422. */
  private async create(path: string, body: unknown): Promise<Response | null> {
    const response = await this.request('POST', path, body);
    if (response.status === 422) return null;
    if (!response.ok) throw this.refused(response, 'POST', path);
    return response;
  }

  private async expect<T extends z.ZodType>(
    schema: T,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<z.output<T>> {
    const response = await this.request(method, path, body);
    return this.parse(schema, response, method, path);
  }

  private async parse<T extends z.ZodType>(
    schema: T,
    response: Response,
    method: string,
    path: string,
  ): Promise<z.output<T>> {
    if (!response.ok) throw this.refused(response, method, path);
    let json: unknown;
    try {
      json = await response.json();
    } catch (error) {
      throw new DocsRepositoryError(
        `GitHub sent no JSON for ${method} ${path}`,
        { cause: error },
      );
    }
    const result = schema.safeParse(json);
    if (!result.success) {
      throw new DocsRepositoryError(
        `GitHub sent an unexpected answer for ${method} ${path}`,
        { cause: result.error },
      );
    }
    return result.data;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<Response> {
    try {
      return await this.fetch(
        `${API}/repos/${this.options.repository}${path}`,
        {
          method,
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${this.options.token}`,
            'User-Agent': 'docs-editor',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body === undefined
              ? {}
              : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          // A renamed repository answers 301, and a followed POST would become a GET.
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch (error) {
      throw new DocsRepositoryError(`GitHub did not answer ${method} ${path}`, {
        cause: error,
      });
    }
  }

  private refused(
    response: Response,
    method: string,
    path: string,
  ): DocsRepositoryError {
    return new DocsRepositoryError(
      `GitHub answered ${response.status} to ${method} ${path}`,
    );
  }
}
