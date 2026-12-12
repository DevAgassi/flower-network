---
title: Process journal
module: process
kind: journal
audience: [developer]
---

# Process journal

Problems with tooling, the board and the workflow. Newest first. Entries are not rewritten later.

### `git push` hung when the branch contained a workflow file

- **When:** 2026-11-18 · PLT-07 (#29)
- **Symptom:** `git push` of the branch with `.github/workflows/ci.yml` hung until the timeout; earlier pushes sometimes hung too.
- **Cause:** git authenticates through Git Credential Manager, whose stored token lacks the `workflow` scope that pushing workflow files requires; GCM then waits for an interactive sign-in that never appears in a non-interactive shell. The `gh` token has the scope.
- **Fix:** that push used the `gh` token once: `git -c credential.helper= -c "credential.helper=!gh auth git-credential" push`.
- **Lesson:** a hanging `git push` is usually an authentication prompt. For a permanent fix sign in to GCM again with the `workflow` scope, or run `gh auth setup-git` so git uses the `gh` token.

### A failing check was hidden by a pipe

- **When:** 2026-11-18 · PLT-06 (#101)
- **Symptom:** `pnpm format:check | tail -1 && git commit …` committed an unformatted file.
- **Cause:** a pipeline returns the exit code of its last command — `tail` succeeded, so `&&` continued.
- **Fix:** a follow-up commit formatted the file; CI (PLT-07, #29) now runs every check on a clean machine.
- **Lesson:** never pipe a check into `tail`/`grep` when its result decides the next step; run it plainly or use `set -o pipefail`.

### Commits pushed to a pull request that was already merged

- **When:** 2026-11-15 · #97
- **Symptom:** two follow-up commits (PLT-13, PLT-14 tracking) were pushed to the branch of #97, but `main` never got them.
- **Cause:** #97 had been merged a few minutes earlier; GitHub does not add later pushes to a merged pull request.
- **Fix:** the commits were cherry-picked onto `main` in #100.
- **Lesson:** before pushing more work to a branch, check its pull request is still open (`gh pr view <n> --json state`); if it is merged, open a new pull request from `main`.

### Work started before the issue description was published

- **When:** 2026-11-15 · PLT-05 (#27)
- **Symptom:** packages were already being installed while the issue still had only its generated header; the owner could not follow what was being done.
- **Cause:** research and implementation flowed together; the description was planned for "after the decisions".
- **Fix:** the description was published mid-way.
- **Lesson:** research may come first, but the issue description is published before any change on the branch — installs included.

### Merging a stack of pull requests in a loop broke the stack

- **When:** 2026-11-15 · PLT-03 (#90)
- **Symptom:** after a base branch was deleted, the pull requests stacked on it were closed; the loop then timed out and merged #90 into a branch other than `main`.
- **Cause:** GitHub closes pull requests whose base branch disappears; the script did not check the base before merging.
- **Fix:** branches restored, pull requests reopened, retargeted to `main` and merged one by one with checks.
- **Lesson:** merge stacked pull requests one at a time; retarget to `main` before deleting a base branch; no automated merge loops.

### A bulk board change moved the active stage to Backlog

- **When:** 2026-11-15
- **Symptom:** all issues, including the Stage 1 ones planned for work, ended up in Backlog.
- **Cause:** a script moved every issue without looking at the stage being worked on.
- **Fix:** Stage 1 issues returned to Todo by hand.
- **Lesson:** bulk board changes must respect the active stage; small board moves are faster by hand than by script.

### Generated issues were almost empty

- **When:** 2026-11-15 · PLT-04 (#26)
- **Symptom:** an issue held only a title and links to `init.md`; the feature was unclear without reading the spec.
- **Cause:** `gh roadmap sync` generates issues from one line of the registry.
- **Fix:** before a feature starts, its issue body is rewritten in detail ([Workflow → Refine the issue](workflow.md#2-refine-the-issue-before-starting)).
- **Lesson:** the issue is the brief; it has to stand on its own.

### Links in issues broke when opened from the Project board

- **When:** 2026-11-15
- **Symptom:** links such as `ROADMAP.md` in issue bodies led to `github.com/users/…/projects/1/blob/main/ROADMAP.md` (404).
- **Cause:** relative links resolve against the page they are viewed on; the Project page is not the repository.
- **Fix:** `gh roadmap` writes absolute URLs; 86 existing issue bodies were rewritten.
- **Lesson:** use absolute URLs in anything shown outside the repository (issues, PRs, boards).

### Prettier broke the tables that `gh roadmap` parses

- **When:** 2026-11-15
- **Symptom:** `gh roadmap sync` could not read the feature registry after formatting.
- **Cause:** Prettier pads and realigns Markdown tables.
- **Fix:** `ROADMAP.md` and `init.md` are listed in [.prettierignore](../../.prettierignore).
- **Lesson:** files parsed by tools are excluded from formatters.

### GitHub Projects rejected the field name "Type"

- **When:** 2026-11-15
- **Symptom:** creating a custom Project field `Type` failed.
- **Cause:** `Type` is reserved by GitHub (issue types).
- **Fix:** the field is called `Level` (epic / feature).
- **Lesson:** check reserved names before designing fields.

### Mermaid diagrams did not render with hyphenated node IDs

- **When:** 2026-11-15
- **Symptom:** diagrams with node IDs like `E-PLT-S1` failed to render.
- **Cause:** a hyphen is not valid in a Mermaid node ID.
- **Fix:** node IDs use underscores (`E_PLT_S1`).
- **Lesson:** Mermaid IDs: letters, digits, underscores; put display text in the label.

### Personal email in commit history before going public

- **When:** 2026-11-15
- **Symptom:** a work email address was found in early commits right before the repositories were made public.
- **Cause:** git used the machine's global email.
- **Fix:** history rewritten to the GitHub `noreply` address.
- **Lesson:** set the `noreply` email in a repository before its first commit.

### Padded Markdown tables made the most-read documents expensive

- **When:** 2026-12-12
- **Symptom:** `docs/README.md` was 37 KB and the metrics log 89 KB; sessions read them often, and their size was mostly spaces.
- **Cause:** Prettier pads every cell of a Markdown table to the widest cell in its column, so one long row widens the whole table.
- **Fix:** the docs index and the agent log became lists, the metrics went to a CSV written by `session-metrics.mjs`, and `orders.md` and `seed-data.md` were split by topic.
- **Lesson:** a document that many sessions read uses lists, not wide tables; split it by topic above about 25 KB.

### The same review findings came back feature after feature

- **When:** 2026-12-12
- **Symptom:** regexes written through the shell lost their backslashes, `this.db` was used inside a transaction, `@ApiQuery` had no description, permission lists in e2e tests drifted from the matrix — each found again in review.
- **Cause:** the rules lived only in prose (CLAUDE.md, briefs); agents rediscovered patterns by reading reference modules.
- **Fix:** a PreToolUse hook blocks shell writes into code files, a PostToolUse hook formats every written file, `pnpm rules:check` runs in CI, and the `repo-recipes` skill gives agents the patterns and the pitfalls ([agents.md](agents.md#skills-hooks-and-scripts)).
- **Lesson:** a finding that repeats twice becomes a check, a hook or a recipe, not another sentence in a brief.
