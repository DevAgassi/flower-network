# Pitfalls that cost a review round before

Short rules distilled from the module journals and review findings. The journal entry behind each one is in `docs/modules/<module>/journal.md`; `node scripts/agents/feature-context.mjs <ID>` prints a module's lessons.

## Database and Drizzle

- `bigint` column default: `.default(sql\`0\`)`; drizzle-kit cannot serialise `0n`.
- An array parameter: `sql\`… = any(${sql.param(ids)}::uuid[])\``. A plain JS array in `sql` expands to a tuple.
- In a correlated subquery of a single-table select, Drizzle renders `${table.col}` unqualified: qualify the outer column with `sql.raw('"orders"."id"')`.
- `zod` 4: a failed `.regex()` does not stop later checks — guard before `BigInt()` (`moneyInput` does).
- `z.email().trim()` checks the format before trimming: trim first.
- A UNION across tables with different enum types fails: cast the enum to `text`.
- A unique index on soft-deletable rows is partial (`where deleted_at is null`); reads exclude deleted rows.
- `id > mark` with UUIDv7 ids created in Node selects exactly the rows written after the mark — no timestamp comparison (used by the seed backdating).

## Transactions

- `this.db` inside a transaction callback, or a helper defaulting to `this.db` called from one: a second pool connection while locks are held → pool starvation. Pass `tx`.
- Several rows of one kind locked in one transaction: lock in id order.
- A check that reads, then a write in another statement: lock the row first or let a unique index / `CHECK` decide; review always finds the race.
- A rethrow that must not roll back the attempt count: capture the error inside, throw after the transaction (`notification-sender.service.ts`).

## API and contracts

- New module registered at the end of `app.module.ts` reorders every path in `openapi.json`: register next to related modules.
- A response field added → admin spec fixtures typed from the client fail to compile; run the root `pnpm typecheck`.
- `@ApiQuery` for every query field, with a description; booleans as `'true' | 'false'`.
- Errors the frontend must translate carry a stable machine code in the body (e.g. `shift_not_open`), not only a message.

## Frontend (TanStack Start)

- `validateSearch` returns a rejected key as `undefined`, never omits it.
- One-shot effects (consume a URL fragment or token) must be idempotent: React StrictMode runs them twice in development.
- SSR text that depends on CLDR (currency, units, display names) must be produced on one side only, or every non-English page has a hydration mismatch.
- Server-only helpers in `*.server.ts`; `*.functions.ts` exports only server functions.
- A picker or search input inside a `<form>` must not submit the parent form (`type="button"`, stop Enter).

## Tests and local environment

- e2e specs run in parallel in one database, created for the run and dropped after it (`test/e2e-database.ts`): isolate by a tag, assert only your rows. It starts empty: a spec cannot rely on seeded data.
- A test that fails before its restore step cascades; fix the first failure, restore in `finally`.
- A dev server started in the background survives `/clear` and holds its port; the next `pnpm dev` silently moves to another port. Stop what you start.
- To redo an unmerged migration in the dev database (container `flower-network-postgres-1`): drop its objects, delete the last row of `drizzle.migrations`, run `pnpm db:migrate`. Never edit a migration that is on `main`.
- `nest build` (also inside `pnpm db:migrate`, `db:seed`, `db:verify`) while the dev API runs from the same checkout kills the dev server; `pnpm api:generate` is safe, it builds into its own folder.
- The secrets hook blocks any shell command whose text mentions the environment file name, even inside a script: use the Write and Edit tools for such files' neighbours, and `git add -A`.

## Seed

- A module the seed writes through must be imported by `SeedModule`.
- Seed inputs are parsed with the module's contract schema: services skip HTTP validation.
- Verify on `tiny` while iterating (about 1 minute); run `demo` once at the end (about 9 minutes). Details: skill `seed-change`.
