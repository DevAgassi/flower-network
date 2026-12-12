---
name: feature-start
description: Start of a feature session in this repository — gather the feature's context in one command, move the board, rewrite the issue and write the technical brief with complexity levels. Use when the owner says to take the next issue or names a feature ID.
---

# Starting a feature

Goal: a decided design and a published issue in about 20 main calls, with the context small enough that the rest of the session stays cheap. Every early read is paid for again by each later call.

## 1. Context in one call

```bash
node scripts/agents/feature-context.mjs <FEATURE-ID>
```

It prints the ROADMAP row with dependency statuses, the issue body, the module's documents with sizes, the module journal's lessons, the platform journal's titles and the ADR index and the `docs/architecture.md` sections with line ranges. Read the handoff memory first (it says where the last session stopped), then this output. Do not re-read the ROADMAP, the docs index or whole journals.

Then read only what the design needs:

- the module's reference doc sections: `grep -n '^## ' <doc>`, then `sed -n` the section;
- ADRs and `docs/architecture.md` sections printed by the script;
- code: signatures and the lines that matter (`grep -n`), never whole large files — except L3 code and the design itself, which are read in full;
- a question that spans more than about three files goes to the `Explore` agent, which returns the answer, not the files.

## 2. Board

`github-ops` (background): move the issue and its epic to **In Progress**. If its parent epic is already there, say so in the brief so it does not touch it.

## 3. Decisions

Pick the recommended option yourself and state it; ask the owner only when there is no clear recommendation. No "accepted compromise": if a design needs one, redesign or ask (owner rule). Look for races, locks, money and security questions now — they decide the complexity level.

## 4. Issue

Rewrite the issue body as in `docs/process/workflow.md` §2 (why, how, decision, tasks, out of scope, acceptance, glossary; #26 is the reference). Write it to `%TEMP%/<id>/issue.md` with the Write tool and have `github-ops` publish it. Mermaid: no `;`, parentheses or line breaks inside a message text of a `sequenceDiagram`.

## 5. Technical brief for the implementer

Write `%TEMP%/<id>/brief.md`:

- every task marked **L1 / L2 / L3** (`docs/process/agents.md` → Code complexity levels); L3 pieces are written by you first, with their unit tests, and marked "done, do not rewrite";
- files to create or change, schema, endpoints with permission and status codes, the events;
- the recipe to follow (`repo-recipes`: api-module, transactions-and-events, e2e-tests, admin-screen; `seed-change`) and the reference module;
- edge cases as a list; what is out of scope;
- the stop condition: which e2e files must pass, "stop and report" on unmarked L3 work.

The implementer, test-writer and reviewer have `repo-recipes` loaded: name the recipe, do not paste patterns into the brief. API and admin work of one feature can be two briefs run back to back (the admin needs the regenerated client).

## 6. While the implementer runs

Arm the heartbeat (`docs/process/agents.md` → Supervising background agents) and prepare the review: the acceptance list, the L2/L3 hunks you will read in full.
