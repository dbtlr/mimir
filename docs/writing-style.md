# Documentation writing guide

Mimir's public documentation should be easy to read and easy to verify.

## Write for the reader

- Lead with the outcome or action. Add background only when it helps the reader
  make a decision.
- Prefer short sentences, concrete nouns, and active verbs.
- Keep paragraphs focused. Use a list or table only when it makes comparison or
  sequence clearer.
- Explain one workflow at a time. Link to deeper material instead of interrupting
  the workflow with every edge case.
- Use Mimir's public terms consistently: project, initiative, phase, task,
  Artifact, Scratchpad, Seed, linked work, and operator console.

## Avoid synthetic prose

Do not use language that sounds generated, promotional, or detached from the
product. In particular, avoid:

- canned openings such as "in today's fast-paced world";
- fake quotations, invented reader questions, or claims about what "you might
  be wondering";
- vague praise such as "powerful," "seamless," "robust," or "game-changing"
  when a concrete capability would say more;
- repetitive summary sections that restate the preceding paragraph;
- decorative headings, excessive bold text, emoji, or long strings of dashes;
- rhetorical contrasts in the form "not only X, but also Y";
- narrating the writing process or referring to an assistant, model, prompt, or
  generated content.

Read the finished page aloud. If a sentence sounds like a sales template rather
than a person explaining Mimir, rewrite it.

## Keep claims current

Verify user-facing behavior against its owning surface before publishing:

| Claim | Primary source |
| --- | --- |
| CLI commands and flags | `bun run mimir --help` and command help |
| Agent tools | `packages/host/src/server/mcp-tools.ts`, which `mimir mcp` also serves |
| Host routes | `packages/host/src/start-routes`, `packages/wire/src/server.ts`, and integration tests |
| Console workflows | `packages/host/src/router.tsx`, components, and mutations |
| Stored model and invariants | [Schema reference](schema-reference.md), store schema, and core mutations |
| Product intent | [Mimir’s six principles](principles.md) |
| Installation and host behavior | `install.sh`, `packages/cli/loom.config.json`, and `docs/guides/` |

Prefer workflow examples over exhaustive command listings. CLI help owns exact
syntax; guides own intent, sequence, and the reason a workflow matters.

## Mimir artwork

The [dbtlr.com identity guide](https://github.com/dbtlr/dbtlr.com/blob/2bc11b34b4904a3460d1acb4aa4b898ce2e23f69/DESIGN.md)
pairs the illustrated well with the eye above an open book. The README banner
uses the shelf illustration and Fraunces lettering converted to paths.
Keep local copies so a build needs no website assets.

Use the two small drawings in `packages/host/public/icons` for browser tabs.
The 32px drawing also supplies the console header and the root `favicon.svg`.
The full app icon and its maskable version use scalable SVGs without fixed
dimensions. For the maskable version, extend the cream background to every
edge and keep the book and eye inside the central 80% diameter circle.
After editing either app SVG, run `bun run --cwd packages/host icons`.

## Refresh screenshots

Screenshots use a generated demo workspace, never a personal store. Generate
it into a data directory, then serve the console from it with the development
host:

```sh
bun run fixtures:docs .dev/fixtures/docs/store.sqlite
MIMIR_DATA_DIR="$PWD/.dev/fixtures/docs" bun run dev:ui
```

The generator replaces a previous fixture and refuses any other store. The
development host listens on port `64747`. It binds Vite's default `localhost`,
which can resolve to `[::1]` only, so open `http://localhost:64747`, not
`127.0.0.1`. Restart it after regenerating: a
running host keeps the replaced file open.

Capture a dark 1440 × 900 viewport after the page settles:

| File | Route |
| --- | --- |
| `docs/assets/console-overview.png` | `/` |
| `docs/assets/console-project.png` | `/p/AUR` |

For the README detail (`docs/assets/console-handoff.png`), use a copy of
the fixture. Clear the two demo blocks and link a provisional cache retry
decision to the cold-start crash and a new test task. Capture Home at 358px
wide and 2× resolution in dark mode. Crop from Inbox through the crash
card in Now, with a 1px edge to separate the image from a dark page.

Regenerate the fixture immediately before capture. Inspect both images at full
size and at the width used by the rendered Markdown page.

## Review checklist

- Every feature claim matches the current source-built product.
- Examples use fictional names and contain no personal paths or workspace data.
- Links resolve from the page containing them.
- Images have useful alt text and remain legible at the rendered width.
- The page can be skimmed by reading its first sentence and headings.
- Removing a sentence would lose useful information; otherwise remove it.
