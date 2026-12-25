---
name: seed-change
description: How to extend the seed generator and db:verify of this repository — where master data and simulated documents go, backdating, invariants and their negative e2e case, and a cheap verification plan (tiny while iterating, demo once). Use for any feature that adds data or touches apps/api/src/seed.
---

# Changing the seed

Reference doc: `docs/modules/platform/seed-data.md` (what is generated, how it works) and `docs/modules/platform/seed-invariants.md` (every check). Read the section you need with `grep -n '^## ' docs/modules/platform/seed-data.md`, not the whole file.

## Where things go

| Change                                                | Place                                                                                                                                                    |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed reference data (suppliers, catalog, promotions) | `apps/api/src/seed/master-*.ts`, sizes per profile in `profiles.ts`, catalog in `catalog-data.ts`                                                        |
| A document type played day by day                     | `apps/api/src/seed/simulation/<type>.ts`, called from `simulation/run.ts`; pure planning in a separate function with a `*.spec.ts`                       |
| Rows the services stamp with `now()`                  | backdate after every step in `seed/backdate.ts` (`backdateStep`, `backdateSale`, `backdateOrderStep`): find rows by key or by `id > mark`, never by time |
| A module the seed calls                               | import it in `seed/seed.module.ts`                                                                                                                       |
| A data rule                                           | a query in `seed/invariants.ts` (selects the violating rows) + a row in `seed-invariants.md`                                                             |
| A negative case for the rule                          | `apps/api/test/seed.e2e-spec.ts`: corrupt the data in a transaction, expect the invariant's name, roll back                                              |

## Rules

- **Services, not SQL.** Call the same services as the API so every module rule applies; parse each input with the module's contract schema first (services skip HTTP validation).
- **Deterministic.** All randomness from the seeded generator (`seed/random.ts`); a new stream of decisions gets its own fork so it shifts no other data.
- **Reads of other modules' tables** are allowed only in the simulation state (read-only), never in modules.
- **Demand and stock fit each other** (`simulation/demand.ts`, `targets.ts`): new demand must be added to the targets or the demo wilts or runs out (PLT-20 measured waste per bucket before tuning).
- **Demo content survives cleanups.** Pages, articles and news of `content-writer.ts` are never removed with test data; every text has `uk` and `en`, and the writers skip an address that exists (`pnpm db:seed:content`).
- Keep `--reset` correct: new tables are truncated automatically; object storage and staff need explicit cleanup.

## Verification plan (cheap first)

```bash
pnpm db:seed --profile tiny --reset --database flower_<id>      # ~1 min, repeat while iterating
pnpm db:verify --database flower_<id>
pnpm --filter @flower/api exec vitest run src/seed               # unit specs of the planners
# from apps/api: the seed e2e (negative cases)
pnpm exec vitest run --config ./vitest.config.e2e.ts test/seed.e2e-spec.ts
pnpm db:seed --profile demo --reset --database flower_<id>d     # ~9 min: ONCE at the end, in the background
pnpm db:verify --database flower_<id>d
```

Never seed the developer's main database while they work in it; use `--database`. Record the measured demo time, document counts and waste in `seed-data.md` when they change noticeably. Drop the scratch databases when the feature is merged.
