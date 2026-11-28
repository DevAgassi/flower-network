---
title: Subagents
module: process
kind: process
audience: [developer]
---

# Subagents

The main assistant (an expensive model with the whole conversation in context) hands narrow, well-defined subtasks to **subagents**: separate agents with their own cheaper model and a limited set of tools, defined in [`.claude/agents/`](../../.claude/agents/). The goal is to spend fewer tokens and to keep long, noisy output (CI logs, big searches) out of the main conversation.

## When delegation pays off

| Pays off                                                         | Does not                                                             |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| Reading long output and returning a conclusion (CI logs, search) | One short command (`gh issue edit`): briefing an agent costs more    |
| Waiting (CI runs) while the main work continues                  | Work that needs the conversation's context: analysis, design, code   |
| Many repetitive operations of the same kind                      | Anything whose result must be judged against decisions made just now |

Cost note (first trial): every tool call of the main assistant re-reads its whole conversation (cached, but at the main model's price), so in a long session even a two-command chore is not free. A Haiku agent with a short brief costs ~12k cheap tokens regardless of how long the main conversation is. Delegation therefore pays off more the longer the session gets; for a single command early in a session, running it directly is still cheaper.

A subagent knows only its brief. Its mistakes come back as confidently as its results, so new agents are checked by the main assistant for the first few uses.

## Who does what in a feature

The main assistant keeps the parts that need the conversation: analysis, decisions, the issue text, the technical brief, and the final review of every agent's result. Writing code, tests and docs, running checks and GitHub chores go to agents. Who writes a piece of code depends on its [complexity level](#code-complexity-levels).

| Step of the [workflow](workflow.md)                                       | Who                                    | Why it pays off                                              |
| ------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------ |
| Move the issue and epic to In Progress                                    | `github-ops`                           | Mechanical; runs while the analysis starts                   |
| Read module docs, journal and related code                                | main; broad searches → `Explore`       | A search over many files returns a conclusion, not the files |
| Rewrite the issue (why, how, tasks, acceptance)                           | main → `github-ops` publishes the file | The text needs the decisions; publishing does not            |
| Technical brief: files, schema, endpoints, tricky parts, reference module | main                                   | The design lives in the conversation                         |
| Implement: code, migration, contract, tests                               | `implementer`                          | The longest typing of a feature; a fresh, small context      |
| Extra tests for gaps found in review                                      | `test-writer`                          | Test files only; the cases come from the review              |
| Format, lint, typecheck, unit, e2e, contract checks                       | `check-runner`                         | Long output; only failures come back                         |
| Review against the rules before reporting                                 | `reviewer`, main decides               | A fresh read of the diff, not anchored on the author's view  |
| Final analysis of patterns and structure                                  | main                                   | Judging the result against the design                        |
| Reference docs, index, ROADMAP status                                     | `docs-writer`, main reviews            | Facts come from the diff; the journal from the main's brief  |
| Report to the owner, wait for "commit and push"                           | main                                   | The owner talks to one assistant                             |
| Commit, push, open the PR                                                 | main                                   | Agents never commit                                          |
| Tick the issue, comment, board Done, wait for CI                          | `github-ops` (background)              | Waiting costs a cheap model nothing useful to the main       |
| CI red                                                                    | `ci-investigator`                      | CI logs stay out of the main conversation                    |
| New English UI strings                                                    | `translator`                           | Bulk, rule-bound text                                        |

Agents that do not depend on each other run in parallel: for example `check-runner` and `reviewer` on the same finished diff.

## Code complexity levels

Every task in the technical brief is marked **L1**, **L2** or **L3**. The level decides who writes the code and how closely the main assistant reviews it. A feature usually mixes levels: one L3 function inside an otherwise L1 module.

| Level           | What it is                                                                                                                                                                                                                                                                           | Examples from this project                                                                                                                                                                  | Who writes                                                                                                                                             | Main's review                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| **L1** routine  | Repeats a pattern the repository already has: CRUD on a new table, contract and DTOs, filters and cursor pagination, a config variable, an integration with a documented SDK or API                                                                                                  | LOC-01 locations and opening hours; CAT-01 product CRUD; a new list endpoint                                                                                                                | `implementer`, brief names the reference module                                                                                                        | Skim the diff, check the structure           |
| **L2** standard | A pattern used here for the first time, or logic with several rules that interact: cross-module calls through a public service, an outbox event and its idempotent handler, permission rules beyond one decorator, a first frontend screen                                           | IAM-02 staff rules (who may manage whom); PLT-15 locale resolution; ADM-01 admin app skeleton                                                                                               | `implementer` with a detailed brief: signatures, rules as a list, edge cases                                                                           | Read the whole diff                          |
| **L3** complex  | Correctness under concurrency or failure, or performance: locks and transaction ordering, stock and money (movements, FIFO lots, reservations), non-trivial SQL (ltree rewrites, recursive, window functions), hot paths and their indexes, sessions, tokens and other security code | IAM-02 locking active owners in id order (deadlock); CAT-02 subtree path rewrite (`invalid positions`); INV FIFO lots and stock movements; ORD reservations; POS sale racing the storefront | Main assistant, before the implementer starts; the brief says "done, do not rewrite". A well-understood L3 piece may go to `implementer` as pseudocode | Main wrote it; `reviewer` and tests check it |

Rules:

- When in doubt, take the higher level.
- The main assistant writes L3 pieces first, with their unit tests, so the implementer builds around a finished core.
- If the implementer meets an unmarked task that fits L3 (it needs a lock, a raw SQL trick, money or stock arithmetic, a security decision), it stops and reports instead of solving it.
- The journal shows where levels were misjudged: a bug found in L1/L2 code that needed L3 care is a reason to raise that kind of task next time.

## Agents

| Agent                                                        | Model  | Tools                               | For                                                                                                                       | Lifetime               | Status                       |
| ------------------------------------------------------------ | ------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------- |
| [`github-ops`](../../.claude/agents/github-ops.md)           | Haiku  | Bash, Read                          | Issue body from a prepared file, comments, board status, waiting for CI and reporting                                     | permanent              | trial (results checked)      |
| [`ci-investigator`](../../.claude/agents/ci-investigator.md) | Sonnet | Bash, Read, Grep, Glob              | Why a CI run failed: failed steps, key log lines, cause with `file:line`, proposed fix                                    | permanent              | trial (results checked)      |
| [`translator`](../../.claude/agents/translator.md)           | Haiku  | Read, Write, Edit, Glob             | UI message catalogs from English into another locale (Ukrainian first), keeping keys, placeholders and plural syntax      | permanent, from PLT-15 | ready, first use with PLT-15 |
| [`check-runner`](../../.claude/agents/check-runner.md)       | Haiku  | Bash, Read                          | Runs format, lint, typecheck, unit, build, docs, e2e, migration and contract checks; reports only failures with key lines | permanent              | new, first use with PLT-15   |
| [`implementer`](../../.claude/agents/implementer.md)         | Sonnet | Read, Write, Edit, Grep, Glob, Bash | A feature from the issue and the main's brief: code, migration, contract, tests; runs typecheck, lint, unit, its e2e      | permanent              | new, first use with PLT-15   |
| [`test-writer`](../../.claude/agents/test-writer.md)         | Sonnet | Read, Write, Edit, Grep, Glob, Bash | Unit and e2e tests for implemented code from the caller's cases, in the repository's patterns; test files only            | permanent              | new, first use with PLT-15   |
| [`reviewer`](../../.claude/agents/reviewer.md)               | Sonnet | Bash, Read, Grep, Glob              | Branch diff against `CLAUDE.md` rules, `openapi.json` diff, migrations, tests vs acceptance; findings with `file:line`    | permanent              | new, first use with PLT-15   |
| [`docs-writer`](../../.claude/agents/docs-writer.md)         | Sonnet | Read, Write, Edit, Grep, Glob, Bash | Reference docs, docs index, ROADMAP status and repository map from the diff; check mode lists stale docs                  | permanent              | new, first use with PLT-15   |

Rules for every agent: no commits, pushes or merges; only the operations in its brief; report exact results and errors.

## Candidates

Ideas noted during development, with the stage where they would help. Promote one to `.claude/agents/` when the same kind of subtask has come up several times.

| Candidate       | What it would do                                              | Stage / lifetime             | Seen when |
| --------------- | ------------------------------------------------------------- | ---------------------------- | --------- |
| `seed-writer`   | Generate realistic seed data for new tables from their schema | temporary — Stage 2 (PLT-08) | —         |
| `init-migrator` | Move one section of `init.md` into `docs/` and `CLAUDE.md`    | temporary — PLT-14           | —         |

## Metrics

Per feature, to see whether delegation saves tokens and where agents need a better brief. Token figures come from the session transcripts (main conversation and subagents), summed by a local script over the feature's time window; cost is an estimate at list prices.

| Feature | Setup                                                                                                                                              | Main: calls / cache read | Agents: tokens                                 | Est. cost | Review findings on agent code                                                                       | Rework by main                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| LOC-01  | main writes everything                                                                                                                             | 39 / 8.2M                | —                                              | ~$4.8     | —                                                                                                   | —                                                                                            |
| CAT-01  | main writes, `github-ops` chores                                                                                                                   | 23 / 6.4M                | ~25k Haiku                                     | ~$3.8     | —                                                                                                   | —                                                                                            |
| CAT-02  | main writes, `github-ops` chores                                                                                                                   | 19 / 7.7M                | ~14k Haiku                                     | ~$4.5     | —                                                                                                   | —                                                                                            |
| PLT-15  | main: analysis, issue, brief, L3 money, review; agents: implementer, test-writer, reviewer, docs-writer (Sonnet), translator, check-runner (Haiku) | 41 / 4.4M                | Sonnet 52 calls / 2.7M; Haiku 11 calls / 0.17M | ~$5.1     | 0 blockers, 4 test gaps, 7 nits                                                                     | 3 small edits (React provider, money cache, exported env schema)                             |
| ADM-01  | fresh session; main: analysis, issue, brief (L3 cookie/XFF as pseudocode), review, browser smoke (Playwright); agents as PLT-15                    | 64 / 8.6M                | Sonnet 91 calls / 7.4M; Haiku 11 calls / 0.15M | ~$8.9     | 1 security (TRUST_PROXY `/0`), 2 should-fix, 5 nits; docs flagged as missing before docs-writer ran | removed an unused `cn` dependency; `/0` and zone ids rejected; 409 mapping; login validation |

Baseline finding: ~95% of the cost is the main conversation re-reading its cached context — ~400k tokens per call late in a long session. The number of main calls and the context size matter more than the agents' own tokens. Starting each feature in a fresh session (state lives in the issue, `docs/`, `CLAUDE.md` and memory) cuts the cost per call several times; delegation then cuts the number of calls.

## Log

What delegation did in practice — kept short, newest first. At the end of the project this log becomes a reusable workflow for the next one.

| Date       | Agent          | Task                                                                                                                                                                          | Result                                                                                                                                                                                        |
| ---------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-28 | `check-runner` | PLT-15: format, lint, typecheck, unit, build, docs, db:check, contract regeneration                                                                                           | Correct, all green; e2e skipped and said so (Docker down). ~22k Haiku tokens, 10 tool calls, 49 s                                                                                             |
| 2026-11-28 | `docs-writer`  | PLT-15: localization reference, config, identity, web, index, journal, ROADMAP, CLAUDE.md map                                                                                 | Correct; listed the facts it took from the brief unverified — the main checked them, all right. ~41k Sonnet tokens, 25 tool calls, 52 s                                                       |
| 2026-11-28 | `test-writer`  | PLT-15: web env schema spec, 9 cases from the reviewer's gaps                                                                                                                 | 11 tests, all pass, no bugs found. ~19k Sonnet tokens, 4 tool calls, 19 s                                                                                                                     |
| 2026-11-28 | `reviewer`     | PLT-15: branch diff against the rules and #112 acceptance                                                                                                                     | 0 blockers; 4 test gaps, 7 nits, all real; also started the built server itself. ~53k Sonnet tokens, 8 tool calls, 80 s                                                                       |
| 2026-11-28 | `translator`   | PLT-15: `uk.json` from `en.json`, 6 keys                                                                                                                                      | Correct, brand kept, flagged 2 strings for a screen check. ~12k Haiku tokens, 3 tool calls, 10 s                                                                                              |
| 2026-11-28 | `implementer`  | PLT-15: package locales/react/catalog, config, `PATCH /auth/me` + migration, web glue, tests                                                                                  | Worked first time: checks green, start-up check verified on a build. Could not run e2e (Docker) or curl SSR (classifier denied starting a server). ~93k Sonnet tokens, 39 tool calls, 6.5 min |
| 2026-11-28 | `github-ops`   | PLT-15: move #112 and epic #103 to In Progress                                                                                                                                | Correct (verified). ~11k Haiku tokens, 2 tool calls, 18 s                                                                                                                                     |
| 2026-11-28 | —              | Agent `implementer` added: code moves to Sonnet, the main assistant writes the brief and does the final review                                                                | —                                                                                                                                                                                             |
| 2026-11-28 | —              | Agents `check-runner`, `test-writer`, `reviewer`, `docs-writer` added; candidates `docs-checker` and `openapi-reviewer` folded into `docs-writer` (check mode) and `reviewer` | —                                                                                                                                                                                             |
| 2026-11-21 | —              | `translator` added for UI catalogs (PLT-15); its token use per translated catalog will be logged here                                                                         | —                                                                                                                                                                                             |
| 2026-11-21 | `github-ops`   | CAT-02 finish: issue body from file, comment, board Done, wait for CI                                                                                                         | All four correct (verified). ~14k Haiku tokens, 3 tool calls, 62 s                                                                                                                            |
| 2026-11-21 | `github-ops`   | CAT-01 finish: issue body from file, comment, board Done, wait for CI                                                                                                         | All four correct (verified). ~13k Haiku tokens, 4 tool calls, 75 s — mostly waiting for CI while the main assistant worked on                                                                 |
| 2026-11-21 | `github-ops`   | CAT-01: move #34 and epic #4 to In Progress                                                                                                                                   | Correct (read-back matched, verified by the main assistant). ~12k Haiku tokens, 1 tool call, 27 s                                                                                             |
| 2026-11-21 | —              | Agents `github-ops` and `ci-investigator` added                                                                                                                               | —                                                                                                                                                                                             |
