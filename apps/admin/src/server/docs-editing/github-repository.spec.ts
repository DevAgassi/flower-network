import { beforeEach, describe, expect, it } from 'vitest';
import { blobIdOf } from './fake-repository';
import { GitHubDocsRepository } from './github-repository';
import type { NewProposal } from './repository';

const TOKEN = 'github_pat_secret';
const REPOSITORY = 'Acme/shop';
const FILE = 'docs/modules/pos/README.md';
const RAW = '---\ntitle: Каса\n---\n\n# Каса\n';

interface FakePull {
  number: number;
  html_url: string;
  state: 'open' | 'closed';
  merged_at: string | null;
  head: { ref: string; repo: { full_name: string } | null };
}

/** The part of GitHub's REST API that the repository uses, with its conflict answers. */
class FakeGitHub {
  readonly requests: { method: string; path: string; body: unknown }[] = [];
  readonly refs = new Map<string, string>();
  readonly trees: unknown[] = [];
  pulls: FakePull[] = [];
  /** Answers that replace the normal ones, by `METHOD /path-prefix`. */
  readonly overrides = new Map<string, () => Response>();
  /** GitHub's list may miss a pull request that was opened a moment ago. */
  hiddenListings = 0;
  init: RequestInit | undefined;

  addPull(ref: string, changes: Partial<FakePull> = {}): FakePull {
    const number = this.pulls.length + 1;
    const pull: FakePull = {
      number,
      html_url: `https://github.com/${REPOSITORY}/pull/${number}`,
      state: 'open',
      merged_at: null,
      head: { ref, repo: { full_name: REPOSITORY } },
      ...changes,
    };
    this.pulls.push(pull);
    return pull;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.init = init;
    const url = new URL(String(input));
    const path = url.pathname.replace(`/repos/${REPOSITORY}`, '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.requests.push({ method, path, body });
    for (const [key, answer] of this.overrides) {
      if (`${method} ${path}`.startsWith(key)) return answer();
    }

    if (method === 'GET' && path === '/git/ref/heads/main') {
      return Response.json({ object: { sha: 'head1' } });
    }
    if (method === 'GET' && path.startsWith('/contents/')) {
      if (path !== `/contents/${FILE}`) {
        return Response.json({ message: 'Not Found' }, { status: 404 });
      }
      expect(url.searchParams.get('ref')).toBe('head1');
      // GitHub wraps base64 at 60 characters.
      const content = Buffer.from(RAW)
        .toString('base64')
        .replace(/(.{60})/g, '$1\n');
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content,
        sha: blobIdOf(RAW),
      });
    }
    if (method === 'GET' && path === '/git/commits/head1') {
      return Response.json({ tree: { sha: 'tree1' } });
    }
    if (method === 'POST' && path === '/git/trees') {
      this.trees.push(body);
      return Response.json({ sha: 'tree2' }, { status: 201 });
    }
    if (method === 'POST' && path === '/git/commits') {
      return Response.json({ sha: 'commit2' }, { status: 201 });
    }
    if (method === 'POST' && path === '/git/refs') {
      if (this.refs.has(body.ref)) {
        return Response.json(
          { message: 'Reference already exists' },
          { status: 422 },
        );
      }
      this.refs.set(body.ref, body.sha);
      return Response.json({ ref: body.ref }, { status: 201 });
    }
    if (method === 'POST' && path === '/pulls') {
      const taken = this.pulls.some(
        (pull) => pull.head.ref === body.head && pull.state === 'open',
      );
      if (taken) {
        return Response.json({ message: 'Already exists' }, { status: 422 });
      }
      return Response.json(this.addPull(body.head), { status: 201 });
    }
    if (method === 'GET' && path === '/pulls') {
      if (this.hiddenListings > 0) {
        this.hiddenListings--;
        return Response.json([]);
      }
      const state = url.searchParams.get('state');
      const head = url.searchParams.get('head')?.split(':')[1];
      const size = Number(url.searchParams.get('per_page') ?? 30);
      const page = Number(url.searchParams.get('page') ?? 1);
      return Response.json(
        this.pulls
          .filter((pull) => state === 'all' || pull.state === state)
          .filter((pull) => !head || pull.head.ref === head)
          .slice((page - 1) * size, page * size),
      );
    }
    throw new Error(`Unexpected request ${method} ${path}`);
  };
}

let github: FakeGitHub;
let repository: GitHubDocsRepository;

beforeEach(() => {
  github = new FakeGitHub();
  repository = new GitHubDocsRepository({
    repository: REPOSITORY,
    branch: 'main',
    token: TOKEN,
    fetch: github.fetch,
    retryDelayMs: 0,
  });
});

const BRANCH = 'docs-edit/modules/pos/README/0123456789abcdef0123';
const proposal: NewProposal = {
  file: FILE,
  content: 'new text\n',
  commit: 'head1',
  branch: BRANCH,
  title: 'docs: edit "POS"',
  description: 'Text',
};

describe('read', () => {
  it('returns the UTF-8 text, its id and the commit', async () => {
    expect(await repository.read(FILE)).toEqual({
      raw: RAW,
      blobId: blobIdOf(RAW),
      commit: 'head1',
    });
  });

  it('returns null for a missing file', async () => {
    expect(await repository.read('docs/none.md')).toBeNull();
  });

  it('does not take a missing branch or repository for a missing file', async () => {
    github.overrides.set(
      'GET /git/ref',
      () => new Response('', { status: 404 }),
    );
    await expect(repository.read(FILE)).rejects.toThrow('GitHub answered 404');
  });

  it('refuses redirects, because a followed POST becomes a GET', async () => {
    await repository.read(FILE);
    expect(github.init?.redirect).toBe('error');
  });
});

describe('propose', () => {
  it('changes one file on top of the given commit and opens the pull request last', async () => {
    expect(await repository.propose(proposal)).toEqual({
      number: 1,
      url: `https://github.com/${REPOSITORY}/pull/1`,
      state: 'open',
    });
    expect(github.trees).toEqual([
      {
        base_tree: 'tree1',
        tree: [
          { path: FILE, mode: '100644', type: 'blob', content: 'new text\n' },
        ],
      },
    ]);
    const posts = github.requests.filter(({ method }) => method === 'POST');
    expect(posts.map(({ path }) => path)).toEqual([
      '/git/trees',
      '/git/commits',
      '/git/refs',
      '/pulls',
    ]);
    expect(posts[1].body).toEqual({
      message: proposal.title,
      tree: 'tree2',
      parents: ['head1'],
    });
    expect(posts[3].body).toEqual({
      title: proposal.title,
      body: 'Text',
      head: BRANCH,
      base: 'main',
    });
  });

  it('finishes a save that stopped after creating the branch', async () => {
    github.refs.set(`refs/heads/${BRANCH}`, 'commit1');
    expect((await repository.propose(proposal)).number).toBe(1);
    expect(github.refs.get(`refs/heads/${BRANCH}`)).toBe('commit1');
  });

  it('gives parallel saves the same pull request, also when the list lags', async () => {
    github.hiddenListings = 1;
    const [a, b] = await Promise.all([
      repository.propose(proposal),
      repository.propose(proposal),
    ]);
    expect(b).toEqual(a);
    expect(github.pulls).toHaveLength(1);
  });

  it('fails when GitHub refuses the pull request and has none', async () => {
    github.overrides.set(
      'POST /pulls',
      () => new Response('', { status: 422 }),
    );
    await expect(repository.propose(proposal)).rejects.toThrow('refused');
  });
});

describe('find', () => {
  it('tells open, merged and closed apart', async () => {
    github.addPull('a');
    github.addPull('b', { state: 'closed', merged_at: '2026-12-23T00:00:00Z' });
    github.addPull('c', { state: 'closed' });
    expect((await repository.find('a'))?.state).toBe('open');
    expect((await repository.find('b'))?.state).toBe('merged');
    expect((await repository.find('c'))?.state).toBe('closed');
    expect(await repository.find('d')).toBeNull();
  });

  it('does not trust a filter GitHub ignored', async () => {
    const other = github.addPull('other');
    github.overrides.set('GET /pulls', () => Response.json([other]));
    expect(await repository.find(BRANCH)).toBeNull();
  });
});

describe('listOpen', () => {
  it('reads every page and skips forks and other branches', async () => {
    for (let i = 0; i < 100; i++) github.addPull(`feat/${i}`);
    github.addPull(BRANCH, { head: { ref: BRANCH, repo: null } });
    github.addPull(BRANCH, {
      head: { ref: BRANCH, repo: { full_name: 'stranger/shop' } },
    });
    const own = github.addPull(BRANCH);
    github.addPull(BRANCH, { state: 'closed' });
    const found = await repository.listOpen((branch) => branch === BRANCH);
    expect(found.map(({ number }) => number)).toEqual([own.number]);
  });
});

describe('failures', () => {
  it.each([401, 403, 429, 500])(
    'reports a %i without the token',
    async (status) => {
      github.overrides.set('GET', () => new Response(TOKEN, { status }));
      const error = await repository
        .read(FILE)
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({
        name: 'DocsRepositoryError',
        message: `GitHub answered ${status} to GET /git/ref/heads/main`,
      });
      expect(String(error)).not.toContain(TOKEN);
    },
  );

  it('reports a network failure and an unexpected body', async () => {
    github.overrides.set('GET', () => {
      throw new TypeError('fetch failed');
    });
    await expect(repository.read(FILE)).rejects.toThrow('did not answer');
    github.overrides.set('GET', () => Response.json({ hello: 1 }));
    await expect(repository.read(FILE)).rejects.toThrow('unexpected answer');
    github.overrides.set('GET', () => new Response('<html>'));
    await expect(repository.read(FILE)).rejects.toThrow('no JSON');
  });
});
