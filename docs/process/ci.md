---
title: Continuous integration
module: process
kind: process
audience: [developer]
---

# Continuous integration

Every pull request runs [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) on GitHub Actions. A pull request can be merged only when both jobs are green (branch rule on `main`). `main` is not checked again after a merge (owner decision, 2026-12-04): pull requests are merged one at a time from branches cut from the latest `main`, so the post-merge run repeated the pull request's run. In exchange the branch rule requires a pull request to be up to date with `main` before it merges, so the checked code is the merged code. Issue: [#29](https://github.com/DevAgassi/flower-network/issues/29).

```mermaid
flowchart LR
  pr[Pull request] --> checks
  pr --> db
  subgraph checks[Job: checks]
    a[audit] --> f[format] --> l[lint] --> t[typecheck] --> u[unit tests] --> b[build] --> d[docs] --> r[roadmap]
  end
  subgraph db["Job: database (PostgreSQL 17 service)"]
    m[migrations on an empty DB] --> e[e2e tests] --> g[no missing migration] --> c[contract up to date]
  end
```

## What runs

| Job        | Step                                 | Local command                                                                                | Fails when                                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`   | No known vulnerabilities             | `pnpm audit --prod --audit-level high`                                                       | A production package has a known high or critical vulnerability → update it, or an override in `pnpm-workspace.yaml`                                                                                                                                                      |
|            | Format                               | `pnpm format:check`                                                                          | A file is not Prettier-formatted → `pnpm format`                                                                                                                                                                                                                          |
|            | Lint                                 | `pnpm lint`                                                                                  | oxlint reports an error                                                                                                                                                                                                                                                   |
|            | Typecheck                            | `pnpm typecheck`                                                                             | Any package has a type error                                                                                                                                                                                                                                              |
|            | Unit tests                           | `pnpm test`                                                                                  | A unit test fails (incl. "openapi.json is up to date")                                                                                                                                                                                                                    |
|            | Build                                | `pnpm build`                                                                                 | Any package does not build                                                                                                                                                                                                                                                |
|            | Docs                                 | `pnpm docs:check`                                                                            | A broken relative link or anchor, missing frontmatter                                                                                                                                                                                                                     |
|            | Code rules                           | `pnpm rules:check`                                                                           | [check-rules.mjs](../../scripts/check-rules.mjs) finds `this.db` inside a transaction, `@ApiQuery` without a description, `console.*` or an environment read outside the allowed files, a regex that lost its backslashes; silence one line with `// rules-allow: <rule>` |
|            | Roadmap                              | `gh roadmap sync --dry-run`                                                                  | `ROADMAP.md` cannot be parsed                                                                                                                                                                                                                                             |
| `database` | Migrations                           | `pnpm db:migrate`                                                                            | A migration does not apply to an empty database                                                                                                                                                                                                                           |
|            | E2E tests                            | `pnpm --filter @flower/api test:e2e`                                                         | An e2e test fails                                                                                                                                                                                                                                                         |
|            | No schema change without a migration | `pnpm --filter @flower/api db:check && pnpm --filter @flower/api db:generate` → no new files | A `*.schema.ts` changed but its migration was not generated                                                                                                                                                                                                               |
|            | API contract up to date              | `pnpm api:generate` → no diff                                                                | `openapi.json` or the client types were not regenerated                                                                                                                                                                                                                   |

All at once before pushing (needs `pnpm infra:up`):

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm docs:check && pnpm rules:check
pnpm --filter @flower/api test:e2e
pnpm api:generate && git status --short   # must print nothing new
```

## Environment

- `ubuntu-latest`, Node.js **24** — the minimum in `package.json` → `engines`; local development may use a newer Node.
- [`pnpm/setup`](https://github.com/pnpm/setup) installs the pnpm version from `packageManager`, Node.js, runs `pnpm install` (frozen lockfile in CI) and caches the store.
- The `database` job gets a `postgres:17-alpine` service container (user, password and database `flower`) and `DATABASE_URL=postgres://flower:flower@localhost:5432/flower`. It also runs Redis and an S3 service (`rustfs/rustfs`, port 9000, the development keys), and a step creates the `flower-media` bucket with the anonymous-read policy on `media/*`, the same as `s3-init` in `compose.yaml`; the e2e tests of product photos need it. No other service from `compose.yaml` is started.
- A newer push to the same branch cancels the running workflow.

## When CI is red

1. Open the failing job in the pull request's **Checks** tab; the failing step is expanded.
2. Run the local command from the table above, fix, push. Generated-file steps print what to run (`pnpm api:generate`, `db:generate`).
3. Do not merge around a red check: the branch rule blocks it, and a red `main` blocks everyone.

## Images of production

[`images.yml`](../../.github/workflows/images.yml) is a second workflow, not required for a merge:

- **Pull request** that changes the `Dockerfile`, a `package.json`, the lockfile or `infra/`: builds the images, looks for known high and critical vulnerabilities that already have a fix ([Trivy](https://trivy.dev)), and publishes nothing. Red means that `main` could not publish them: do not merge.
- **By hand** (Actions → Images → Run workflow; the button is there once the workflow is on `main`): the [rehearsal](../modules/platform/deployment.md#rehearsal) installs production on the runner, recovers a deleted database and a deleted server, and releases a broken version. It does not run on pull requests while there is no production server: whoever changes `infra/` runs it on their computer.
- **Merge to `main`**: builds the images and publishes them, tagged with the commit id. A [release](../modules/platform/runbook.md#release) needs them.

## Security analysis

- [`codeql.yml`](../../.github/workflows/codeql.yml) (CodeQL) reads our code on every pull request, after a merge and every Monday. Findings are in **Security → Code scanning**, visible to maintainers only. It is not required for a merge.
- [`dependabot.yml`](../../.github/dependabot.yml): one pull request a month with new versions of the actions; packages get only security updates.

## Changing the workflow

- Keep job names `checks` and `database`: the branch rule on `main` requires them by name. Renaming a job means updating the rule (repository **Settings → Branches**).
- Actions are pinned by commit id with the version in a comment, the Trivy image by digest and the `gh roadmap` extension by commit: a tag can be moved to other code, a commit cannot. Dependabot moves the actions; the other two by hand.
- A new required check is a new step in one of the jobs, or a new job added to the branch rule.
