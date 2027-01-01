---
description: Repository structure, runtime setup, checks, and contribution workflow.
---

# Contributing to Mimir

Start with [Mimir’s six principles](docs/principles.md). They explain what
the board promises people and agents. Use the [current references](docs/README.md#look-up-a-term-or-contract)
for behavior and [the architecture constraints](docs/architecture.md)
for package boundaries. When a choice changes, update its explanation in
place so a new reader can find the current answer.

The numbered architecture decisions in [the historical documentation](https://github.com/dbtlr/mimir/tree/f9ca9b55c2e35f5dc74e8ce81b60a573c0c994bc/docs)
are retired. Use that snapshot to look up historical citations only.

## Getting started

Install [Bun](https://bun.sh) 1.4.5. If you use mise, `mise install` reads
the version from `.tool-versions`. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run verify
```

`verify` runs formatting, lint, type checks, and the default Bun and UI
tests. It uses SQLite and PGlite locally. The integration checks below run
separately.

| Change | Additional checks |
| --- | --- |
| Store migrations | [Real PostgreSQL and both host images](docs/contributing/checks.md#store-migrations) with `bun run test:postgres` and `bun run test:host` |
| Installer, binary, or MCP binding | [Built CLI](docs/contributing/checks.md#release-binaries-and-native-tests) with `bun run test:sandbox` |
| Host or console | [Host and browser tests](docs/contributing/checks.md#host-and-browser-changes) with `bun run test:host` and `bun run test:pwa` |
| Engine or console schemas | [Regenerate and review the snapshot](docs/contributing/architecture.md#engine-contract-changes) with `bun run contract:snapshot` |

Use [development sandboxes](docs/guides/development-sandboxes.md) for
disposable stores. The PostgreSQL, host, and installer checks use Docker.
Install Chromium for the browser tests. CI runs
`test:pwa` on console changes, and a failure blocks the merge.

Format changed code with `bunx vp fmt <paths>`. To apply lint fixes too,
run `bunx vp check --fix`, then `bun run check` to see remaining findings.
Edit Markdown by hand. Avoid `bun fmt` and stock Prettier because they
rewrite unrelated files.

## Tests that run slow or time out

[Diagnose slow tests](docs/contributing/testing.md#tests-that-run-slow-or-time-out)
and [measure their timings](docs/contributing/testing.md#measure-test-times).
CI rejects a default test over three seconds unless it has a recorded exemption.

## Which tests to write

[Choose the layer that owns the behavior](docs/contributing/testing.md#which-tests-to-write).
Test shared rules once and keep focused checks of each caller’s wiring.

## Project shape

[Follow a command through the packages](docs/contributing/architecture.md)
to find the code that owns a change.

## Engine contract changes

[Check compatibility and update the snapshot](docs/contributing/architecture.md#engine-contract-changes).
Include a breaking fragment even for an additive Engine contract change.

## Pull requests

`main` is protected: changes land via PR with a green CI check.

- Keep PRs small and focused — one logical change per PR.
- Run `bun run verify` locally before pushing. CI runs the same checks, and
  the PostgreSQL, sandbox, host, and browser ones too.
- If the change affects CLI/MCP behavior, output format, the schema, or
  configuration, add a changelog fragment to `packages/cli/.changes/`, in
  [Loom's fragment format](packages/cli/.changes/README.md). The
  file name sets the kind: `breaking.<slug>.md` for a change a user must adapt
  to (it ends with a `### Migration` section), `feature.<slug>.md` for a
  feature, and `<slug>.md` for a fix; the task id is the conventional slug.
  The kinds decide the next version: below 1.0 a breaking or feature fragment
  bumps the minor and a fix the patch.
  A cycle that changes the Engine
  contract, additively included, carries a breaking fragment; the guard
  refuses an Engine schema snapshot or `MIN_CLIENT` change without one. `packages/cli/CHANGELOG.md` itself is written only at the
  release cut, so parallel PRs never conflict on it. Run
  `bun run --cwd packages/cli loom changelog check` to validate fragments. The
  `changelog-guard` check enforces this: a PR touching build-affecting paths
  (`packages/**`, `skills/**`, `plugins/mimir/skills/mimir/**`, `package.json`, `bun.lock`, `Dockerfile`,
  `.dockerignore`, `install.sh`, the release workflows and their shared
  host-image action) fails CI unless it
  touches a fragment.
  For a genuinely behavior-preserving change (internal refactor, test- or
  build-meta only), apply the `skip-changelog` label with a one-line reason
  instead.

## Landing PRs

`main`'s branch protection requires status checks to be **strict** — a PR
must be up to date with `main` before its checks count toward merge. With
more than one PR open at once, this forces a serial rebase train: only one PR
can be up to date and mergeable at a time, and merging it makes every other
open PR behind again, needing its own rebase and a fresh CI cycle. Budget for
one full CI cycle per PR in the train, not one for the whole batch. Land PRs
in dependency order, and have whichever PR first touches shared plumbing
(config, shared types, a common seam) own that change — don't let two PRs in
the same train edit the same shared surface independently.

A few sharp edges in the tooling around this:

- **A `gh pr merge` on a behind branch can defer silently.** If the target
  branch isn't up to date with `main`, `gh pr merge` may queue or defer the
  merge rather than merging immediately or failing loudly — and still exit
  `0`. Don't treat a zero exit as "merged." Check `mergeStateStatus` (or the
  PR's merged state) after the command returns to confirm the merge actually
  landed, not just that the command didn't error.
- **`gh pr checks` can report the prior commit's results right after a
  push.** There's a gap between a push registering and CI re-running checks
  against the new head SHA; `gh pr checks` polled in that gap can show the
  previous SHA's (possibly green) results, which reads as "already passing"
  when the new commit hasn't been checked yet. Poll check-runs against the
  head SHA explicitly rather than trusting the first `gh pr checks` result
  after a push.
- **Re-settle after every merge.** Before handing a branch off (or moving to
  the next PR in the train), rebase it onto the latest `origin/main` and
  re-verify — don't leave a branch behind for someone else to discover at
  merge time. After each PR in the train lands, re-settle the next one before
  attempting its merge.

## Commit messages

Conventional, plain-English commit messages. The first line is a short
imperative summary (under ~72 chars); body paragraphs explain the _why_, not the
_what_. `git log` is the best style reference.

## Documentation

Read the [documentation writing guide](docs/writing-style.md) before changing
the README or user guides. Public documentation should be concise, concrete,
and verified against the current product surfaces. Do not copy command help
into narrative guides.

## Releases

[Release channels, official cuts, and staging images](docs/contributing/releases.md)
are documented for maintainers.

## The live deployment

Fleet manages the live host. Follow the [deployment instructions](docs/contributing/releases.md#the-live-deployment)
for changes to the service, proxy, or installed CLI.

## Code of conduct

Be respectful. Assume good faith. Disagreements about design are normal;
personal attacks are not.

## Security

Security issues should not be filed as public issues. See [`SECURITY.md`](SECURITY.md).
