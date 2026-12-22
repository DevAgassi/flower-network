---
name: repo-recipes
description: Canonical patterns of this repository with exact imports and registration points — new API module or endpoint, transactions, locks and outbox events, e2e tests, admin screens — plus the pitfalls review keeps finding. Use before writing or reviewing code in apps/api, apps/admin or apps/web, instead of exploring reference modules file by file.
---

# Repository recipes

Read the recipe for the task, then copy its pattern. Each recipe names one reference file per piece; open it only when the recipe does not answer a question.

| Task                                                            | Recipe                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------- |
| New table, endpoint, module, permission, config variable        | [api-module.md](api-module.md)                              |
| Multi-step write, row lock, stock or money change, outbox event | [transactions-and-events.md](transactions-and-events.md)    |
| e2e or unit test                                                | [e2e-tests.md](e2e-tests.md)                                |
| Admin screen (route, server function, menu, messages)           | [admin-screen.md](admin-screen.md)                          |
| Seed data or a `db:verify` invariant                            | skill `seed-change` (`.claude/skills/seed-change/SKILL.md`) |
| Anything: known traps that cost a review round before           | [pitfalls.md](pitfalls.md)                                  |

## Rules that review finds broken most often

1. **Inside `db.transaction(async (tx) => …)` every query uses `tx`.** A helper that queries takes `db: Database | Transaction = this.db` and gets `tx` from the caller. `this.db` inside the callback takes a second pool connection while the first holds locks (PRC-02, NTF-02). `pnpm rules:check` flags the direct case; the helper case is on you.
2. **Every `@ApiQuery` has a `description`**, and every query parameter of the zod schema has an `@ApiQuery` (Swagger does not expand query objects). `pnpm rules:check` flags a missing description.
3. **A new permission** goes into `PERMISSIONS` and `ROLE_PERMISSIONS` in `apps/api/src/identity/permissions.ts`, a case in `permissions.spec.ts`, and the matrix in `docs/modules/identity/roles.md`. e2e tests derive their lists from `permissionsOf()`; never hard-code a role's list again.
4. **A new public route** (`@Public()`) goes into `publicOperations` in `apps/api/src/openapi/openapi.spec.ts`. That list is a deliberate review gate: add to it, never derive it.
5. **Ids from clients are compared case-insensitively** (`z.uuid()` accepts upper case; Postgres returns lower case): normalise with `.toLowerCase()` before matching ids in JS (INV-04, INV-07).
6. **Code is written with the Write and Edit tools**, never through a shell heredoc or `echo > file`: shells strip backslashes from regexes (FUL-03). A hook blocks shell writes of source files and formats every file you write.
7. **Contract or controller changed → `pnpm api:generate`** and commit `apps/api/openapi.json` with `packages/api-client/src/schema.ts`. Never run it while the dev API is running from the same folder: it rebuilds into the dev server's output (ADM-07).
8. **Unknown or L3 territory** (locks and their order, raw SQL tricks, stock or money arithmetic, sessions and tokens): stop and report instead of improvising — see `docs/process/agents.md` → Code complexity levels.

## Checks before reporting

```bash
pnpm format && pnpm lint && pnpm typecheck && pnpm test && pnpm rules:check && pnpm docs:check
pnpm --filter @flower/api exec vitest run --config ./vitest.config.e2e.ts test/<file>.e2e-spec.ts   # from apps/api
```

While working, run only the affected e2e files. The full suite (`pnpm --filter @flower/api test:e2e`, about 8 minutes) runs once, on the final code after the review fixes, and every push needs a green full run of exactly that code. Never run e2e while a browser smoke test writes to the same dev database.
