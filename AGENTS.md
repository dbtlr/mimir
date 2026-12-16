# Mimir

## Skills

A skill's home depends on who receives it:

- `skills/` holds only the skills the `mimir` binary ships. `loom build`
  carries every folder in it into the binary, and `mimir skills install`
  writes each one into the global skills directory of every machine that
  installs Mimir. Add a skill here only when every Mimir user's agents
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
  pinned version (ADR 0046). Refresh it with the command in
  `packages/host/AGENTS.md`; `packages/host/scripts/ui-sdk-skill.test.ts`
  fails when the copy drifts.
