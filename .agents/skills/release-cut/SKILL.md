---
name: release-cut
description: Cut an official mimir release — one cut commit (`loom changelog write`), a tag, and the verify gate. Use when the user grants a release cut: "cut the release", "cut vX.Y.Z", "release the cycle".
---

# Cutting a release

A **cut** is **one commit and a tag**, then a **verify gate** — an official release
is not done until it's verified, not glanced at.

Between releases, `packages/cli/package.json` holds the last release. The pending
fragments in `packages/cli/.changes/` decide the next version:
`loom changelog write` computes it, writes the release section, sets the version,
and deletes the fragments. There is no cycle to open afterwards.

## 1. Pre-cut checks

- When the release has a task, read it again now with its dependencies and
  notes, even if you read it earlier in the session: another session can add a
  hold at any time. `mimir get <id> --col annotations` prints the notes; plain
  `mimir get <id>` only counts them. Stop while the release waits on anything:
  an unfinished dependency, a hold, or a condition in a note.
- On `main`, working tree clean, fetched fresh (`git fetch && git status`).
- `bun run verify` is green.
- Preview the release: `bun run --cwd packages/cli loom changelog write --dry-run`
  prints the section and `Next version: X.Y.Z`. That is the target version. It
  fails when no fragments are pending — then there is nothing to ship; stop.
  The [delivery checklist](../../../docs/contributing/delivery.md#changelog) and
  `changelog-guard` check each PR. Step 2 checks the section as a whole.
- No published prerelease has a base above `X.Y.Z` (`gh release list`); a cut
  below one leaves `self-update --channel next` serving the higher build. The
  prerelease tagger refuses that state, so a red tagger run on `main` means
  resolve it first: restore the breaking or feature fragment that raised the
  minor, or delete those prereleases with their tags, since the tagger reads
  git tags: `gh release delete <tag> --cleanup-tag` for each release, and
  `git push origin --delete <tag>` for a tag with no release.

## 2. Cut commit (PR)

On a branch:

- Cut the changelog: `bun run --cwd packages/cli loom changelog write` (add
  `--date YYYY-MM-DD` to date it other than today). It prepends the
  `## vX.Y.Z - YYYY-MM-DD` section to `packages/cli/CHANGELOG.md`, sets
  `packages/cli/package.json` `"version"` to `X.Y.Z`, and deletes the consumed
  fragments. It needs full git history; a shallow clone fails it.
- Read the new section whole, as a reader of this release. Each entry was
  written when its PR merged, so a later change in the same cycle can leave it
  **outdated**: a control promised "in a later release" that ships here, or a
  page, action, or destination a later entry moves or replaces; a "nothing
  reads this yet" that a later entry reads. Rewrite each outdated entry in
  `CHANGELOG.md` to the shipped state, naming the later change when that
  helps. Done when every entry holds for the release as cut. v0.31.0's
  section shipped six outdated entries that review caught only after the PR
  opened.
- Check every Migration section's **Validation** as the operator will run it.
  When the cycle holds several schema or transfer-version steps, each
  fragment names the version its own step reached, but an upgraded host
  reports the release's last one: rewrite each version an upgraded store or a
  new export is checked for to the final store schema (the last entry in
  `packages/core/src/store-sql/migrations.ts`) and transfer version
  (`STORE_EXPORT_SCHEMA_VERSION`). Keep a version that names an older input
  or a compatibility boundary, such as "an import of version 16 still
  works". Run or read each named
  command and confirm that its default output shows what the step says to
  check, for example that it needs `-f json`, and that it runs where the
  reader runs it: the CLI has no store, so a store check on the
  host names `mimir-host`. v0.32.0's cut rewrote four intermediate schema
  versions, and review caught three more unrunnable or outdated steps after
  the PR opened.
- Refresh the lockfile: `bun install`, which rewrites the `"version"` line under
  `bun.lock`'s `"packages/cli"` entry.
- Stage and commit together: `packages/cli/package.json`, `bun.lock`,
  `packages/cli/CHANGELOG.md`, and the deleted `packages/cli/.changes/` fragments
  (the fragment deletions are what satisfy `changelog-guard` on this PR). No
  `git add -A`.
- _Optional, only when the release warrants it:_ refresh the README (status
  callout, screenshots). Not a gate — skip it for a routine cut.

Open the PR and let CI pass. Just before you merge, read the release's task
again as in step 1, and do not merge while it waits on anything. v0.35.0's
cut missed a hold added to its task while the PR was being prepared.

Merge. Then **immediately** — before any other merge — tag the cut commit (now
`main`'s HEAD) and push:

```bash
git checkout main && git pull
git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z
```

Don't let another PR merge between the cut merge and the tag push: the tag must
sit on the cut commit, or a stray change gets baked into the binaries while its
fragment stays pending for the _next_ cut — binary and notes diverge
silently. Push the tag with your
own credentials, **not** a bot / `GITHUB_TOKEN`: GitHub's anti-recursion guard
suppresses the `push: tags` trigger for `GITHUB_TOKEN`-authored pushes, so the
build silently won't fire (this is why the prerelease tagger uses
`workflow_dispatch`).

The tag fires `release.yml`: it builds the three platform binaries, checksums them,
extracts the release notes **from the changelog section you just cut**,
publishes the GitHub Release, and (official tags only) prunes old prereleases.

Publication is staged (MMR-387): the release starts as a **draft**, each asset is
uploaded with bounded retries and verified by size + SHA-256, and only the exact
complete set flips it public. If the `publish` job fails, the draft stays behind
with a per-asset diagnosis in the log — **re-run the failed `publish` job**
(`gh run rerun <run-id> --failed`); it resumes from the draft with the same build
artifacts, keeping verified assets and re-sending the rest. Do not rebuild, retag,
or upload by hand. A release that is already public is never modified: a re-run
against a complete one is a no-op, against an incomplete one a refusal.

## 3. Verify gate — not a glance

Wait for the release run to finish (`gh run watch`), then confirm **every** item:

```bash
gh release view vX.Y.Z --json isPrerelease,tagName,assets \
  --jq '{prerelease: .isPrerelease, assets: [.assets[].name]}'
```

- `prerelease` is `false`.
- assets are exactly the three binaries — `mimir-darwin-arm64`, `mimir-linux-x64`,
  `mimir-linux-arm64` — plus `SHA256SUMS`. (Keep this list in sync with
  `release.yml`'s build matrix.)
- Download one binary and confirm its checksum matches `SHA256SUMS`.
- Prune ran lag-by-one: the just-shipped cycle's `vX.Y.Z-next.*` trail **and the
  previous official's cycle trail** both remain; only cycles older than the
  previous official are gone (`gh release list --limit 500`; the default shows
  only the newest 30). The one exception is the version in
  `packages/cli/src/last-local-version.ts`, which always remains. An early cut
  with no qualifying older cycle deletes nothing — that's correct, not a failure.

A failure here is a release problem — fix forward, do not paper over it.

The gate installs nothing. `install.sh` is the installer `loom init` manages and
`self-update` is Loom's plugin, so Loom's releases test them; the asset check
above is the Mimir side of that contract.

## 4. After the cut

Nothing reopens a cycle: `package.json` now holds `X.Y.Z`, and the next merge that
adds a fragment publishes `vX.Y.(Z+1)-next.1` or `vX.(Y+1).0-next.1`, whichever the
pending fragments decide. Until then, build-affecting merges publish no prerelease.
