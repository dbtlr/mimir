# Release and deploy Mimir

[Contributing](../../CONTRIBUTING.md) · [Documentation](../README.md)

## Releases

Releases are tag-driven, and the binary reports the exact tag it was built from.
The release workflow stamps the tag's version into `packages/cli/package.json`
and compiles with `loom build --release`, which bakes that version into the
binary's release facts; `mimir version` and self-update read them. Between cuts
`packages/cli/package.json` holds the last release, and a source or local build
reports the next minor's development version (`0.25.0` reports `0.26.0-next`).

**Continuous prereleases.** Every build-affecting merge to `main` auto-publishes
a `vX.Y.Z-next.N` prerelease, where `X.Y.Z` is the version the pending
fragments decide (`loom changelog write --dry-run`) and `N` counts up per
version. Docs-only merges, and merges while no fragment is pending, produce
nothing. Install one with `./install.sh 0.26.0-next.5` (a version
argument), update to the newest with `mimir self-update --channel next`, or pin
a build with `mimir self-update 0.26.0-next.5`.

**Cutting an official release** is one commit and a tag. The cut commit runs
`loom changelog write` in `packages/cli`, which prepends the
`## vX.Y.Z - YYYY-MM-DD` section to `packages/cli/CHANGELOG.md`, sets
`packages/cli/package.json` to `X.Y.Z`, and deletes the consumed fragments;
`bun install` then refreshes `bun.lock`. After it merges, the `vX.Y.Z` tag
starts the release workflow, which builds the per-platform binaries and
publishes a non-prerelease GitHub Release with notes pulled from the changelog.
There is no next-cycle commit: the next fragment to merge starts the next
prerelease stream. An official cut also prunes old prereleases lag-by-one,
keeping the previous official's cycle trail one release longer. It never prunes
the version in `packages/cli/src/last-local-version.ts`, which the CLI tells an
operator to install to [export a local board](../guides/move-to-a-host.md).

The full operational runbook — exact commands and the post-publish verify gate —
lives in the `release-cut` skill (`.agents/skills/release-cut/`).

## Build a staging image for one main commit

A staging deployment can follow main more closely than the release channels.
The `staging-image.yml` workflow builds the host image for one main commit,
including a commit that no prerelease built. Start it with the full SHA:

```sh
gh workflow run staging-image.yml --repo dbtlr/mimir --ref main -f sha=<full sha>
```

The run is named `staging image <full sha>`. It publishes
`ghcr.io/dbtlr/mimir-host:sha-<full sha>` for linux/amd64 and writes the
image's digest to the run summary. Deploy by that digest. The image reports the
commit's development version, such as `0.32.0-next`, and its
`org.opencontainers.image.revision` label is the SHA.

- A SHA that is not 40 lowercase hexadecimal characters, or that main does not
  reach, fails before anything builds.
- A second run for the same SHA reuses the published image when its revision
  label matches and it has linux/amd64. An existing `sha-` tag that fails either
  check fails the run and stays as it is. Runs for one SHA wait for each other.
- A `sha-` tag is a build address, not a release: its version matches no CLI
  release.
- The workflow never moves `latest`, `next`, or a version tag, and publishes no
  GitHub Release or CLI binary.
- The workflow does not check the commit's CI. Choose a commit whose checks
  passed.

## The live deployment

This section is for maintainers and their agents. Mimir has one live
deployment: the maintainers' installed CLI and the host container that owns its
store. The maintainers' infrastructure repository, Fleet, deploys the host and
its proxy route, and Fleet's own sessions make those changes.

- **Deployment changes go to Fleet.** When a Mimir change needs the host
  deployed differently (its service, proxy route, or container settings), file
  a seed on Fleet's board (`FLT`) that states the facts the deployment must
  meet, even when the Mimir task spells out the steps. Do not edit the
  infrastructure repository or run its commands from a Mimir session. Set the
  Mimir task's upstream to the seed, block the task, and check the live host
  when Fleet resolves the seed.
- **Leave the live install alone.** Do not upgrade the live CLI or move the host
  to a prerelease because a task's done criteria say the live install runs the
  new build. The host updates before its clients, and Fleet deploys
  it. Split the live upgrade into its own parked task tied to the next stable
  release, close the code task when its code merges, and ask before running
  anything against the live install.
- **Prefer the clean change.** Mimir has no known users outside the live
  deployment. A breaking change still carries its fragment and migration
  section, but it needs no deprecation aliases or compatibility shims for a
  release nobody installed, and its migration section need not describe what
  installs of such a release lose. Keep the live install's own upgrade path
  working, and revisit this when Mimir gains outside users.
- **Check main on staging.** Fleet runs a private staging host for checking
  main against production data without touching production. Each night it
  restores production data and deploys main's head. During the day it deploys
  on request. To ask for a deploy of main to staging, or for a read-only SQL
  query against the staging store, send Fleet a request whose first line
  starts with `Fleet request from dbtlr/mimir`, followed by what you need.
  Staging data is disposable, and every night's restore resets it.
