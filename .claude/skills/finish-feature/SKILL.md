---
name: finish-feature
description: End of a feature in this repository — full local checks, report to the owner, then on "commit and push" one shell call to commit, rebase, push and open the PR, the board and CI through github-ops, the metrics row by script and a short handoff. Use when the implementation and review of a feature are done.
---

# Finishing a feature

The end of a feature runs on the largest context of the session, so every step here is a fixed command or a delegated chore. Target: report in 2–3 calls, ship in 4–5.

## 1. Before the report

0. Smoke (UI features): **the main starts the servers** the flows need, waits until they answer, then launches `smoke-tester` with the flows and, for non-default ports, the origins (`SMOKE_API_URL`, `SMOKE_ADMIN_URL`, `SMOKE_WEB_URL`). The agent never starts or stops servers. Afterwards the main stops every server it started (by PID) and checks the ports are free.
1. After the smoke, the review **and the fixes of its findings**: `check-runner` (background) with **all** checks, including the full API e2e and `pnpm rules:check`. The full e2e runs **once**, on the final code; before that run only the affected e2e files. A code change after it means running it again; a change of docs only does not. When the code is still the same at the push, do not repeat it. Not while a smoke test writes data.
2. In parallel, `docs-writer` with the decisions and journal facts — after the last code fix, so it documents what the code does, not what is planned.
3. Every reviewer finding is fixed, or has an issue/ROADMAP row (owner OK for `gh roadmap sync`). No "known gaps" in the report.
4. Report to the owner in Ukrainian: what was built, decisions, checks with counts, smoke result, cost so far (`node scripts/agents/session-metrics.mjs --feature <ID>`), open questions. Then **stop** until the owner says to commit and push.

## 2. Ship (on the owner's command)

Write the commit message with the Write tool to `%TEMP%/<id>/commit.txt` (subject `<ID>: …`, body, `Closes #N`, the attribution line), then **one** shell call in the background (the pre-push hook takes minutes):

```bash
git add -A && git commit -q -F "$TEMP/<id>/commit.txt" && git fetch -q origin && git rebase -q origin/main \
  && git push -u origin HEAD && gh pr create --fill --base main --body-file "$TEMP/<id>/pr.md"
```

`pr.md`: summary, `Closes #N`, checks run, the attribution line. If the auto-mode classifier denies a step, ask the owner to allow it — never route a denied action through a subagent.

Then `github-ops` (background): issue to **Done**, tick the issue's task list, wait for CI and report. Check that the PR head equals the local `HEAD` before the owner merges.

## 3. Close the context

1. Metrics row, one command:

   ```bash
   node scripts/agents/session-metrics.mjs --feature <ID> --append --setup "…" --findings "…" --rework "…"
   ```

   Commit it with the next feature, or as a follow-up commit on the same branch before merge.

2. Handoff memory (`project-handoff`): **at most 25 lines** — state of the branch and PR, what the next session must do first, open owner questions, the next feature. Lessons go into the module journal (repository), not the handoff. Replace the previous state; history lives in git.
3. Stop any dev server or background task you started; drop scratch databases that are no longer needed (say which).
4. Remind the owner to run `/clear` before the next feature.
