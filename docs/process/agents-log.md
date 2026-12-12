---
title: Subagent metrics and log
module: process
kind: process
audience: [developer]
---

# Subagent metrics and log

Per-feature token metrics and the log of what delegation did in practice. Rules and the agent list live in [Subagents](agents.md). Append-only: add entries without reading the whole file.

## Metrics

One row per feature in [agents-metrics.csv](agents-metrics.csv): setup, main calls and cache read, agent calls and cache read, estimated cost, review findings on agent code, rework by the main assistant. A CSV, not a Markdown table: Prettier pads every table row to the widest cell, and this table had grown to 90 KB that every append read again.

Append the row when a feature ships, in one command (it reads the local transcripts, never the repository):

```bash
node scripts/agents/session-metrics.mjs --feature PLT-21 --append \
  --setup "fresh session; main: analysis, issue, brief; agents: implementer, reviewer" \
  --findings "0 blockers, 2 nits" --rework "none"
```

Without `--append` it prints the same numbers plus the main context per phase (analysis, implementation, review, ship) and the tool results that cost the most context — the input for the token review of a stage. Rows dated before 2026-12-12 were summed by hand over a chosen time window and are not exactly comparable; later rows use the feature branch's first and last transcript entry.

## Log

What delegation did in practice, newest first: date, agent, task, result. At the end of the project this log becomes a reusable workflow for the next one.

- **2026-11-29 · `implementer`** — INV-03: write-offs (2 tables + enums, migration, batch choice in the FIFO planner, `insufficient_batch_stock`, permission, draft → post → cancel, 14 e2e) from the issue and the receipt pattern **Result:** Worked first time, checks green; pure helpers split out with specs. Missed that a pinned batch is not re-checked against earlier FIFO lines of the same call (main caught). ~117k Sonnet tokens, 40 tool calls, 6.7 min
- **2026-11-29 · `reviewer`** — INV-03: lock order, tx-only validation, error order, cost hiding, openapi diff by script, tests vs acceptance **Result:** 0 blockers; flagged missing docs (were in progress in parallel) and a log inside the transaction. ~50k Sonnet tokens, 8 tool calls, 50 s
- **2026-11-29 · `docs-writer`** — INV-03: write-offs reference, README, batches, ledger, roles, receipts link, index, init.md §4.1/§4.3, ROADMAP **Result:** Correct; listed 5 code-vs-issue differences and the stale `inventory:write-off` example. ~63k Sonnet tokens, 12 tool calls, 97 s
- **2026-11-29 · `check-runner`** — INV-03: all checks incl. full e2e, build, contract freshness, roadmap dry-run **Result:** All green, nothing touched. ~25k tokens, 13 tool calls, 70 s
- **2026-11-29 · `implementer`** — PRC-02: goods receipts (2 tables, migration, draft → post → cancel, `assertStockable`, `assertActive`, money input, 12 e2e incl. parallel posts and totals above 2^53) from the issue and named patterns **Result:** Worked first time, checks green; found the zod 4 regex-then-BigInt crash and the drizzle-kit bigint default itself. Missed that its validators used `this.db` inside the locked transaction (main caught). ~102k Sonnet tokens, 38 tool calls, 6.5 min
- **2026-11-29 · `reviewer`** — PRC-02: posting, concurrency, bigint path, CHECKs, openapi diff by JSON keys, tests vs acceptance **Result:** 0 blockers, 3 nits, all real; proved the large openapi diff is reordering only. ~56k Sonnet tokens, 7 tool calls, 61 s
- **2026-11-29 · `docs-writer`** — PRC-02: goods receipts reference, journal, cross-links, roles, catalog, init.md §4.1/§4.4, ROADMAP **Result:** Correct; flagged one wording it invented (journal symptom) and the cancel `400` it left out. ~63k Sonnet tokens, 17 tool calls, 104 s
- **2026-11-29 · `implementer`** — PRC-01: new module `procurement` (suppliers CRUD, migration, permissions, shared phone/email schemas, 11 unit + full e2e) from the issue and named patterns **Result:** Worked first time, checks green; caught that `z.email().trim()` checks the format before trimming. Missed `@ApiQuery` descriptions (main caught). ~69k Sonnet tokens, 25 tool calls, 5 min
- **2026-11-29 · `check-runner`** — PRC-01: all checks incl. full e2e, build, contract freshness, roadmap dry-run **Result:** Correct, all green; replied in Ukrainian although the log is English — harmless. ~25k Haiku tokens, 13 tool calls, 102 s
- **2026-11-28 · `implementer`** — INV-01: migration, permission, `variantSummaries`, module, read service, contract + controller, 14 e2e incl. races and opposite-order documents, around a finished L3 core **Result:** Worked first time, checks green, touched no L3 logic. Missed one stale e2e expectation (florist permissions) and an index for its stock paging (reviewer caught it). ~75k Sonnet tokens, 26 tool calls, 4 min
- **2026-11-28 · `implementer`** — CAT-03 API: 4 tables, option types/values, combination rules under a product lock from pseudocode, 15 e2e incl. a race **Result:** Worked first time, checks green; flagged its own literal reading (removing the last option type → 409), which the main changed. ~103k Sonnet tokens, 37 tool calls, 7 min
- **2026-11-28 · `implementer`** — CAT-03 admin: Options page, product option types card, variant selects, label helper with spec **Result:** Worked first time; replaced raw API 409 text with translated keys (accepted). Missed keeping the product order of option types on save (reviewer caught it). ~73k Sonnet tokens, 19 tool calls, 3 min
- **2026-11-28 · `reviewer`** — CAT-03: locks, soft delete, openapi diff, tests vs acceptance **Result:** 0 blockers, traced every race correctly; 2 should-fix, 7 test gaps — all real. ~68k Sonnet tokens, 13 tool calls, 86 s
- **2026-11-28 · `test-writer`** — CAT-03: 8 e2e cases from the review gaps, incl. a delete-vs-add race **Result:** All pass, no bugs; found the single-file e2e filter command. ~28k Sonnet tokens, 7 tool calls, 56 s
- **2026-11-28 · `implementer`** — ADM-02: products, variants, taxonomies, locations screens, 3 helpers with specs, from a brief with patterns named per task **Result:** Worked first time, checks green; reported its own open edges (24:00 close, blank names) honestly. ~148k Sonnet tokens, 64 tool calls, 10 min
- **2026-11-28 · `translator`** — ADM-02: 137 new `uk` keys with a glossary in the prompt **Result:** Correct plurals; flagged a term clash (точка/локація) the main then unified. Has no shell: cannot run the catalog spec, so do not ask it to. ~34k Haiku tokens, 3 tool calls, 58 s
- **2026-11-28 · `check-runner`** — PLT-15: format, lint, typecheck, unit, build, docs, db:check, contract regeneration **Result:** Correct, all green; e2e skipped and said so (Docker down). ~22k Haiku tokens, 10 tool calls, 49 s
- **2026-11-28 · `docs-writer`** — PLT-15: localization reference, config, identity, web, index, journal, ROADMAP, CLAUDE.md map **Result:** Correct; listed the facts it took from the brief unverified — the main checked them, all right. ~41k Sonnet tokens, 25 tool calls, 52 s
- **2026-11-28 · `test-writer`** — PLT-15: web env schema spec, 9 cases from the reviewer's gaps **Result:** 11 tests, all pass, no bugs found. ~19k Sonnet tokens, 4 tool calls, 19 s
- **2026-11-28 · `reviewer`** — PLT-15: branch diff against the rules and #112 acceptance **Result:** 0 blockers; 4 test gaps, 7 nits, all real; also started the built server itself. ~53k Sonnet tokens, 8 tool calls, 80 s
- **2026-11-28 · `translator`** — PLT-15: `uk.json` from `en.json`, 6 keys **Result:** Correct, brand kept, flagged 2 strings for a screen check. ~12k Haiku tokens, 3 tool calls, 10 s
- **2026-11-28 · `implementer`** — PLT-15: package locales/react/catalog, config, `PATCH /auth/me` + migration, web glue, tests **Result:** Worked first time: checks green, start-up check verified on a build. Could not run e2e (Docker) or curl SSR (classifier denied starting a server). ~93k Sonnet tokens, 39 tool calls, 6.5 min
- **2026-11-28 · `github-ops`** — PLT-15: move #112 and epic #103 to In Progress **Result:** Correct (verified). ~11k Haiku tokens, 2 tool calls, 18 s
- **2026-11-28 · —** — Agent `implementer` added: code moves to Sonnet, the main assistant writes the brief and does the final review **Result:** —
- **2026-11-28 · —** — Agents `check-runner`, `test-writer`, `reviewer`, `docs-writer` added; candidates `docs-checker` and `openapi-reviewer` folded into `docs-writer` (check mode) and `reviewer` **Result:** —
- **2026-11-21 · —** — `translator` added for UI catalogs (PLT-15); its token use per translated catalog will be logged here **Result:** —
- **2026-11-21 · `github-ops`** — CAT-02 finish: issue body from file, comment, board Done, wait for CI **Result:** All four correct (verified). ~14k Haiku tokens, 3 tool calls, 62 s
- **2026-11-21 · `github-ops`** — CAT-01 finish: issue body from file, comment, board Done, wait for CI **Result:** All four correct (verified). ~13k Haiku tokens, 4 tool calls, 75 s — mostly waiting for CI while the main assistant worked on
- **2026-11-21 · `github-ops`** — CAT-01: move #34 and epic #4 to In Progress **Result:** Correct (read-back matched, verified by the main assistant). ~12k Haiku tokens, 1 tool call, 27 s
- **2026-11-21 · —** — Agents `github-ops` and `ci-investigator` added **Result:** —
