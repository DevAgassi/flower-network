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

| Step of the [workflow](workflow.md)                                       | Who                                                                         | Why it pays off                                              |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Move the issue and epic to In Progress                                    | `github-ops`                                                                | Mechanical; runs while the analysis starts                   |
| Read module docs, journal and related code                                | main, narrow reads; questions over several files → `Explore`                | A search over many files returns a conclusion, not the files |
| Rewrite the issue (why, how, tasks, acceptance)                           | main → `github-ops` publishes the file                                      | The text needs the decisions; publishing does not            |
| Technical brief: files, schema, endpoints, tricky parts, reference module | main                                                                        | The design lives in the conversation                         |
| Implement: code, migration, contract, tests                               | `implementer`                                                               | The longest typing of a feature; a fresh, small context      |
| Extra tests for gaps found in review                                      | `test-writer`                                                               | Test files only; the cases come from the review              |
| Format, lint, typecheck, unit, e2e, contract checks                       | `check-runner`                                                              | Long output; only failures come back                         |
| Browser smoke test of new screens                                         | `smoke-tester`                                                              | Script writing and reruns stay out of the main conversation  |
| Review against the rules before reporting                                 | `reviewer`, main decides                                                    | A fresh read of the diff, not anchored on the author's view  |
| Final analysis of patterns and structure                                  | main                                                                        | Judging the result against the design                        |
| Reference docs, index, ROADMAP status                                     | `docs-writer`, main reviews                                                 | Facts come from the diff; the journal from the main's brief  |
| Report to the owner, wait for "commit and push"                           | main                                                                        | The owner talks to one assistant                             |
| Commit, push, open the PR                                                 | main, one shell call                                                        | Agents never commit                                          |
| Tick the issue, comment, board Done, wait for CI                          | `github-ops` (background)                                                   | Waiting costs a cheap model nothing useful to the main       |
| CI red                                                                    | `ci-investigator`; a fix beyond a few lines → `implementer` / `test-writer` | CI logs and the fix stay out of the main conversation        |
| New English UI strings                                                    | `translator`                                                                | Bulk, rule-bound text                                        |

Agents that do not depend on each other run in parallel: for example `check-runner` and `reviewer` on the same finished diff.

## Token budget of a feature session

Measured on 2026-11-28 over five features ([metrics](agents-log.md)): the main assistant made 48–85 calls per feature, and every call re-reads the whole conversation. A fresh session already starts at ~50k tokens (system prompt, tools, `CLAUDE.md`, memory); by the end of a feature a call reads 150–200k. Whatever enters the context early is paid for on every later call, so the rules aim at fewer main calls and a smaller context:

1. **One feature per session.** When the PR is pushed and CI is green, write the handoff and stop; the next feature starts after `/clear`.
2. **Read narrow.** Start with `node scripts/agents/feature-context.mjs <ID>` (skill `feature-start`): ROADMAP row and dependencies, issue, module documents, journal lessons, the ADR index and `docs/architecture.md` sections with line ranges in one call of about 5 KB. Then `grep -n`, signatures and line ranges instead of whole files, whole architecture sections or issue JSON. A question that needs more than about three files ("how does module X do Y") goes to `Explore`, which returns the answer, not the files.
3. **No full diff in the main conversation.** `git diff --stat` for the overview; `reviewer` reads the diff; the main reads only the hunks the reviewer flags and the L2/L3 parts it designed.
4. **Browser smoke → `smoke-tester`.** The main starts the servers (the agent never does), names the flows and the expected results; the agent writes, runs and fixes the script. Servers on other ports reach the kit through `SMOKE_API_URL` / `SMOKE_ADMIN_URL` / `SMOKE_WEB_URL`.
5. **CI red after the push.** `ci-investigator` finds the cause; a fix of more than a few lines goes to `implementer` or `test-writer` with that finding. If the main context is already above ~150k, write the handoff and fix it in a fresh session.
6. **Ship in two calls.** One shell call commits (`-F` file), pushes and opens the PR; `github-ops` moves the board and waits for CI.
7. **Metrics** come from `node scripts/agents/session-metrics.mjs --feature <ID> --append …` (skill `finish-feature`), never from reading transcripts in the conversation. Log entries go into [agents-log.md](agents-log.md) without reading the whole file.
8. **Patterns come from recipes.** Agents that write or review code load the `repo-recipes` skill instead of exploring reference modules; a brief names the recipe instead of pasting code.

Target per feature: at most 50 main calls and 6M cached tokens read (2026-11-28 average: 68 calls, 8.8M). These rules never apply to L3 code or to the design of a feature: those are read in full. After 5–10 features under these rules, compare quality (review findings, rework, bugs found later) and tokens with the features before; relax a rule that cost quality.

## Skills, hooks and scripts

Added on 2026-12-12 after a token review of Stages 1–3 (57 feature sessions, 465M tokens of main context). Findings: tool results were 28% of the main context, and 57% of those were reads of code and documents through `sed`/`cat`/`grep`; the `implementer` spent 51% of its tool results re-reading the repository's patterns; the end of a feature (ship, CI, handoff, metrics) took 30% of the main context at the highest context size; padded Markdown tables made `docs/README.md` (37 KB) and the metrics log (89 KB) expensive to read; the same mistakes came back in review (shell-stripped regexes, `this.db` inside transactions, hard-coded permission lists, invented names in docs, smoke reruns on selectors).

| Tool                                                                        | Kind             | Used by                                         | Replaces                                                                                                                                    |
| --------------------------------------------------------------------------- | ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`feature-start`](../../.claude/skills/feature-start/SKILL.md)              | skill            | main, start of a feature                        | 15–25 separate reads of ROADMAP, docs index, journals, the architecture doc                                                                 |
| [`finish-feature`](../../.claude/skills/finish-feature/SKILL.md)            | skill            | main, end of a feature                          | ad hoc ship steps, hand-made metrics, long handoffs                                                                                         |
| [`repo-recipes`](../../.claude/skills/repo-recipes/SKILL.md)                | skill            | preloaded in implementer, test-writer, reviewer | exploring reference modules file by file; review findings that repeat                                                                       |
| [`seed-change`](../../.claude/skills/seed-change/SKILL.md)                  | skill            | implementer, main                               | the `seed-writer` candidate; 9-minute demo runs while iterating                                                                             |
| [`feature-context.mjs`](../../scripts/agents/feature-context.mjs)           | script           | `feature-start`, implementer                    | reading whole planning documents                                                                                                            |
| [`session-metrics.mjs`](../../scripts/agents/session-metrics.mjs)           | script           | `finish-feature`, stage reviews                 | summing transcripts by hand in the conversation                                                                                             |
| [`kit.mjs`](../../scripts/smoke/kit.mjs)                                    | script           | smoke-tester                                    | login, waits, bilingual labels and logging written anew per feature                                                                         |
| [`check-rules.mjs`](../../scripts/check-rules.mjs) (`pnpm rules:check`, CI) | check            | everyone, CI `checks`                           | review findings: `this.db` in a transaction, `@ApiQuery` without a description, `console.*`, environment reads, regexes without backslashes |
| [`no-shell-code-writes.mjs`](../../.claude/hooks/no-shell-code-writes.mjs)  | PreToolUse hook  | every Bash / PowerShell call                    | regexes losing backslashes in shell writes (FUL-03, POS-03)                                                                                 |
| [`format-file.mjs`](../../.claude/hooks/format-file.mjs)                    | PostToolUse hook | every Write / Edit                              | Prettier fix rounds, CRLF from docs-writer, U+FFFD in agent text                                                                            |

Rules:

- A recurring review finding becomes a check (`check-rules.mjs`, a unit test) or a hook before it becomes another line of prose.
- A recurring kind of subtask becomes a recipe or a script before it becomes an agent: a script costs no tokens.
- A document read by most sessions stays small: lists instead of wide tables, split by topic above about 25 KB.
- After 5–10 features with these tools, compare `session-metrics.mjs` output with the rows before 2026-12-12 and record the result in the [log](agents-log.md).

## Supervising background agents

A background agent is never left alone for long (ADM-03: a `smoke-tester` ran about 40 minutes over its rerun limit before anyone looked).

1. **Heartbeat.** When an agent that may run longer than ~5 minutes starts (`implementer`, `smoke-tester`, `test-writer`, `check-runner` with e2e), the main assistant arms a `Monitor` that ticks every 7 minutes (timeout 30 minutes, re-armed while the agent runs) and stops it when the agent reports.
2. **Check without the transcript.** On a tick, look only at what the agent leaves on disk: the scratch folder and its `progress.log` (`smoke-tester`), `git status --short` and `git diff --stat` (`implementer`, `test-writer`). Never read the agent's JSONL transcript. Tell the owner one line of status.
3. **Stuck → steer, then stop.** No new file for two ticks, or the same failure across three runs: `SendMessage` the agent with hints and a "finish in one more run" limit. If the next tick still shows no progress, stop it with `TaskStop` and report what was done.
4. **Limits in the prompt.** Every brief names the stop condition (`smoke-tester`: at most 3 reruns, then report).
5. **Check the report against the disk.** A claim of new tests is confirmed with `git diff --stat` and a `grep` of the test names before it is believed (NTF-04: an `implementer` reported 8 new e2e cases as passing, but its scripted write had not reached the file; the `reviewer` caught it). Ask the agent to paste the test names from the runner's output.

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
| [`smoke-tester`](../../.claude/agents/smoke-tester.md)       | Sonnet | Bash, Read, Write                   | Browser smoke test of admin or storefront flows with a scratch Playwright script; pass/fail per step with screenshots     | permanent              | new, from 2026-11-29         |

Rules for every agent: no commits, pushes or merges; only the operations in its brief; report exact results and errors.

## Candidates

Ideas noted during development, with the stage where they would help. (`seed-writer` became the `seed-change` skill on 2026-12-12.) Promote one to `.claude/agents/` when the same kind of subtask has come up several times.

No candidates at the moment.

Per-feature token metrics and the delegation log: [agents-log.md](agents-log.md).
