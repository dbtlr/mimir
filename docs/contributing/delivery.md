# Delivering a change to Mimir

Use these checks with [deliver](../../.agents/skills/deliver/SKILL.md) and,
for several tasks, [the group method](../../.agents/skills/deliver/references/group.md).
The lead owns the board and PR. Read
[Contributing](../../CONTRIBUTING.md) and check the target's branch
rules. Confirm the target, method and who merges separately. Propose squash
for one task or rebase to keep one commit per member. Keep an agreed method
unless the operator changes it.

Use one independent reviewer and a separate Judge for findings.
Independent review is required here. If either required role is unavailable,
hand off the unfinished review. For a single task, leave it in progress
until independent review and any fixes are complete. Do not submit it or
open a draft first. Groups follow [their own submission order](#publication-order).
Follow the repository's UI review requirements even for a group.

In T3 Code, name the thread for the task and use harness `t3`, host
`T3CODE_ENVIRONMENT_ID` and session `T3CODE_THREAD_ID`. Set the lead's
handles on the delivery itself as well as on tasks. For a phase, exclude
release work unless agreed. Where supported, keep one recovery check for
missed board notifications and interrupted work. Save its ID and the
delivery's change cursor in the journal. Leave PR waits to the PR watch.

## Before publication

1. Run `bun run verify` on the candidate with zero warnings. It stops at
   the first failure. Run any remaining scripts individually before reporting
   failures (`check`, `test`, `test:ui`). Rewrite nested ternaries rather
   than applying a format fix that conflicts with lint.
2. Run the [applicable checks](checks.md)
   and smoke the actual change with representative data on a
   [throwaway store](../guides/development-sandboxes.md).
   Use a pseudo-TTY for CLI changes, curl against the development host for
   HTTP, Playwright for UI and isolated sessions for workflow changes.
   Pair a source CLI only with the development host.
3. Apply the [changelog rules](#changelog). Decide whether the label is
   justified before opening a PR. Apply it once the draft exists.
4. Review the agreed change and tests. Check every added or edited test
   against [Which tests to write](testing.md#which-tests-to-write).
   Follow the repository's UI design review and keep unresolved picks and
   dependent work with the operator. Repeat affected checks after fixes.

## Publication order

- **One task.** Complete local checks and independent review of the branch,
  including verified fixes. Submit the task and open the draft. Keep it
  under review while addressing PR findings.
- **Group.** Submit each member when its review starts. Once the first
  member clears local checks and review, push it and open the shared draft.
  Record the PR on the delivery immediately. Push subsequent reviewed
  members and fixes there. Stage each only after verified fixes and hosted
  success on a pushed commit containing that work. If another push would
  cancel needed checks, hold it locally or verify the replacement commit.
  After staging, review only interactions, settle answers and corrections,
  and check the combined candidate. Submit the delivery at readiness.
  Return a submitted delivery and affected staged members before rework.
  Submit and stage corrected members again through the same checks.

Check for an existing PR before creation. Use the harness PR tools when
available. Check the actual target and pushed head, link the PR, and keep
its description current with scope, tests and remaining work. Attach proof
of new behavior directly to the PR. Record the verdict there. Mark ready
after local gates, agreed decisions and fixes are complete and draft checks
show no known failures. Watch for checks and reviews as the harness directs.
Restore a missing watch on resumption.

## Hosted checks and reviews

- Require `gate` and `changelog-guard` and any other required checks on
  the exact pushed revision. Inspect runs and commit statuses. Missing,
  pending, skipped, cancelled or failed required results cannot pass.
  Check again after edits and label changes, even on the same SHA. Repeat
  after every push. Local success cannot replace unavailable CI.
- Fetch the agreed target branch and verify the PR still targets it. Bring
  the candidate up to date with that branch and verify it contains the
  fetched tip. After a base change, account for the diff and any conflict
  resolutions, reinstall matching dependencies, rerun local checks before
  pushing and verify fresh CI and review coverage. Use a lease for
  authorized rewrites. Keep the reviewed revision for comparison.
- Read every page of reviews, summaries, edited comments and threads after
  each wake and immediately before handoff or merge. CodeRabbit and Kody
  are advisory. Record evidence of a skip, rate limit or failed review and
  proceed without that review. Wait for active reviews on the candidate,
  including a new CodeRabbit run after an earlier pass. Green CI alone
  cannot clear one.
- Send every finding, including late and outside-diff findings, to the
  independent Judge. Keep the evidence for and against each on the task,
  with its ruling, reason, revision and verification. Name the finding and
  evidence in a fix commit. Give separate tasks the case for acting and
  why it won. Give seeds the open question and both sides. Link long
  evidence as an artifact on the task or the seed's project.
- Reply with the ruling and evidence on the original thread or PR comment.
  Check for new replies before resolving only answered thread IDs. Verify
  fixes, push and refresh the whole candidate check. Hold handoff and merge
  for unresolved findings or missing required coverage.

## Merge and close

Repeat the final board and PR checks in **Deliver**. Verify any agreed
device result still covers this candidate. Pin an agent merge with
`expectedHeadSha` and the agreed method. Never enable auto-merge. Verify
what landed on the fetched target, including every fix. Record PR, head,
resulting commit and acceptance evidence before completing the board.
Stop obsolete watches and reminders, release owned previews and clean up
only verified integrated or explicitly abandoned work. Leave the thread's
own worktree to T3.

## Changelog

A user-facing change needs a **changelog fragment** in `packages/cli/.changes/`,
in Loom's grammar (the guide is `packages/cli/.changes/README.md`). The
file name is the kind, with the task id as the slug:

- `breaking.mmr-267.md` — a change a user or script must adapt to: a removed or
  renamed command, flag, or output field, or any Engine contract change,
  additive included (its migration: update the host before its clients). When
  the change removes or renames a field the console reads, the migration's
  Steps also say to refresh every open console tab after the host update: an
  open tab keeps its old bundle until its operator refreshes it.
  The fragment ends with the `### Migration` section and its five labels.
  `changelog-guard` refuses an Engine schema snapshot or `MIN_CLIENT` change
  while no breaking fragment is pending.
- `feature.mmr-267.md` — something new, or a compatible change.
- `mmr-267.md` — a fix.

Follow [Write the entry](../../packages/cli/.changes/README.md#write-the-entry)
for bullet style. Start each bullet with a verb and include the task ID.
Only a breaking fragment's migration takes a heading. Links are relative to
`packages/cli/` (`../../docs/…`). The kind decides the next version, so choose it
deliberately. Add the fragment on the branch, in the same PR — not at the release
cut. v0.12 deferred every entry to the cut and the per-PR record drifted for a
whole cycle. A follow-up to a change whose fragment is still pending (not yet
cut into a release) amends that fragment instead of adding a new one, so the
entry describes what ships; drop a pending fragment whose behavior no shipped
surface shows. A PR that only drops a fragment adds none, so it takes the
`skip-changelog` label, as below. Never edit `packages/cli/CHANGELOG.md` directly — the release cut's
`loom changelog write` writes it; the fragment is what makes parallel PRs
conflict-free.

Run `bun run --cwd packages/cli loom changelog check` for added or amended
fragments. For a genuinely behavior-preserving change without a fragment
(internal, test-only, documentation or build metadata), apply
`skip-changelog` with a one-line reason on the PR. Check
[the guard](../../.github/workflows/changelog-guard.yml) for the
build-affecting paths and release-cut exception. The label cannot waive
a required breaking fragment.
