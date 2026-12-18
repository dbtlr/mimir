# Mimir

## How to decide

Read [Mimir’s six principles](docs/principles.md) before planning a change or
judging a finding. Then check the [architecture constraints](docs/architecture.md).
Use the [glossary](docs/glossary.md) for shared terms and
the [documentation index](docs/README.md) to find the relevant contract.
Check what the code and tests actually do. A review finding should explain
which current promise is at risk and how someone would encounter the problem.

The numbered architecture decisions are retired. Keep history with the work
in Mimir. Explain current behavior in the relevant guide and update it in
place. Change a principle or constraint only by agreement. If the code and
the guidance disagree, surface the conflict instead of reviving an old rule.

## Skills

A skill's home depends on who receives it:

- `skills/` holds only the skills the `mimir` binary ships. `loom build`
  carries every folder in it into the binary, and `mimir skills install`
  writes each one into the global skills directory of any machine where it
  runs. Add a skill here only when every Mimir user's agents
  should have it.
- `.agents/skills/<name>/` holds repo-local skills: guidance for agents
  working on this repository, such as `finishing-work` and `release-cut`.
  Link each one into Claude Code with a relative symlink,
  `ln -s ../../.agents/skills/<name> .claude/skills/<name>`, so every
  harness reads the same copy.
- A shipped skill is linked the other way: `.claude/skills/mimir` and
  `.agents/skills/mimir` point to `../../skills/mimir`, so agents here read
  the copy that ships.
- `.agents/skills/ui-sdk/` is the skill `@ui-sdk/core` ships, copied at the
  pinned version. Refresh it with the command in
  `packages/host/AGENTS.md`; `packages/host/scripts/ui-sdk-skill.test.ts`
  fails when the copy drifts.

## Testing

`docs/contributing/testing.md` holds the rules; read it before you add, move,
or review a test. The ones that cost the most when missed:

- A store case runs on `sqliteOnly`. A test opens PGlite only when its rule
  depends on SQL (Rule 3); lint refuses a static PGlite import in any test
  outside the allowlist in `vite.config.ts`.
- Prove a rule once, at the layer that owns it, against the real boundary.
  Each caller keeps one case for its wiring.
- Build shared setup once (`beforeAll`, a copied image, `sharedSeededStore`)
  instead of rebuilding it per case.
- Pure logic is tested in the Bun lane, which can import host client code
  (testing.md shows how). The Vitest lane is for what needs a DOM.
- After a change that moves test costs, refresh `test-timings.json` with
  `bun run test --update-timings`.
- A slow test gets faster setup, never a longer timeout. `bun run test:budget`
  fails a test over 3 s or a file over 15 s on the CI gate.

A review of a change that adds or edits tests checks each one against
`testing.md`'s "Which tests to write". To profile a slow suite, or before you
narrow or delete a test, follow the `test-hygiene` skill.
