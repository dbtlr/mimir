# The console (`packages/host`)

The console is React on UI SDK (`@ui-sdk/react` over `@ui-sdk/core`), its
only headless library.

Build and review console UI to the numbers in [DESIGN.md](DESIGN.md): type,
color roles, spacing, control sizes, radii, and layout widths.

## Using UI SDK

- Before you use UI SDK, follow the `ui-sdk` skill and read
  `node_modules/@ui-sdk/react/docs/llms.txt`. Both match the installed
  version; read the pages of the components you use.
- Read `node_modules/@ui-sdk/react/docs/core.md` (search it by heading) and
  `rendering.md` beside it only when you build a component UI SDK does not
  ship.
- UI SDK is pinned to one exact version in `package.json`. An upgrade is its
  own change, confined to `src/components/ui`, and refreshes the committed
  skill by replacing `.agents/skills/ui-sdk/` with `node_modules/@ui-sdk/core/skills/ui-sdk`
  (`rm -rf .agents/skills/ui-sdk && cp -R packages/host/node_modules/@ui-sdk/core/skills/ui-sdk .agents/skills/`
  from the repository root), so a file the package dropped goes too.
- The patterns rely on behaviors of the pinned version (`0.1.0-beta.25`), each
  handled where its code comment says. Recheck them on an upgrade:
  - Opening focus selects a text field's value (`form-sheet.tsx`).
  - Opening focus gives a textarea a plain focus without selecting its text,
    so the Form sheet moves its caret after the value (`form-sheet.tsx`).
  - `onOpenChangeComplete` runs at once when nothing animates
    (`navigation-drawer.tsx`).
  - A Drawer is still moving after it opens, so tests and screenshots wait for
    it to rest (`atRest` in `e2e/helpers.ts`). A tap on one that is still
    moving lets it settle where it was heading.
  - An overlay runs its `finalFocus` on a close that starts with focus inside
    it. When the app closes it through `open`, it resolves `finalFocus` again
    in a microtask after the page's focus effects, and a function that finds
    nothing falls back to the trigger, else the nearest control after it, so
    the overlay primitives keep focus the page has already moved out
    (`final-focus.ts`).
  - Drawer content keeps an inline `will-change: translate` at rest, which the
    preview drawer overrides (`drawer.tsx`).
  - A touch press outside a Drawer closes it only after the tap's
    compatibility `mousedown`, which would focus the page around the in-place
    backdrop and viewport and so skip `finalFocus`; the Drawer cancels that
    `mousedown`'s default (`drawer.tsx`).
  - Combobox reveals the highlighted row on pointer hover, closes on Tab with
    reason `focus-out`, fires no `onValueChange` when the same value is chosen
    again, and a refused controlled change calls `details.cancel()`
    (`record-picker.tsx`).

## Three layers

| Layer | Directory | May import |
| --- | --- | --- |
| Primitives | `src/components/ui` | `@ui-sdk/*` and the Meridian tokens |
| Patterns | `src/components/patterns` | Primitives only |
| Features | Everything else | Patterns, and the plain parts in `src/components/ui` |

- Only `src/components/ui` imports `@ui-sdk/*`. A lint rule enforces it, so an
  import anywhere else fails `bun run verify`.
- Primitives style UI SDK's unstyled parts with the Meridian tokens through
  their `data-slot` and state attributes. UI SDK's `web.css` is not used.
- The plain parts (`ActionButton`, `IconButton`, `Badge`, `Card`, the icons,
  `Skeleton`, and the state parts `StateMark`, `StatusMark`, `StateSegment`,
  `StatusWord`, `StatusBadge`, and `StateBadge`) wrap no UI SDK behavior, and a
  feature uses them directly. A state's mark comes from the one map in
  `src/lib/state-marks.ts` (DESIGN.md, State marks).
- A feature never builds an overlay or an input from a primitive. It uses the
  [pattern for that kind of input](DESIGN.md#interaction-patterns).
  When none fits, settle the interaction and document it in the design
  guide before adding a pattern.
- Every primitive is shown in `/kit` (dev only) in both themes.

## Testing

The Vitest lane (`bun run test:ui`) runs under the same per-test and per-file
budget as the Bun lane. Keep a file fast:

- A page test renders its route with `renderRoute`. `renderShell` mounts the
  whole console and is for tests of the shell itself.
- Split a file before it passes about 40 tests or 10 s; the budget warns from
  10 s and fails at 15 s.
- Inside `waitFor`, wait on one narrow query, then make the full-document
  `ByRole` queries once it passes. A named role query walks the accessibility
  tree on every retry.
- A test that needs no DOM goes in the Bun lane
  ([testing.md](../../docs/contributing/testing.md) shows how it imports
  host client code).

jsdom has no layout and settles focus and closing differently from a browser,
so wrapping, size, hit-area, and focus-after-unmount claims are proved in
`e2e/` (Chromium, `bun run test:pwa`). CI runs the suite on console changes
and reports a failure without blocking the pull request
([checks.md](../../docs/contributing/checks.md#host-and-browser-changes)).

- A suite that proves a page runs against one real host, built from the
  checkout and started once for the Playwright worker over a scratch store
  (`e2e/pwa-fixture.ts`).
  The lane has one worker. A failing test ends its worker, so the next test
  gets a new host and an empty board.
- A test seeds its records through the fixture's Engine. The projects it files
  stay, so each takes a key no other suite uses.
- The suites share that host's board. A test that puts a task on the Needs you
  list takes it off before it ends, in a `finally`: other suites read that
  list. The full run is the check for a leak between passing tests.
- `bun run test:pwa task-workspace` runs one file. The full run takes 15 to 20
  minutes on one worker; CI splits it across runners.
- A pattern's option that no page uses yet is proved on `/kit`, through
  `e2e/kit-worker.ts`, and so are a feed entry's presses, held keys, drags, and
  layout, which need more kinds of entry at once than a page's suite files. The production bundle has no `/kit`, so that fixture
  starts a development host over an empty scratch store. Vite allows one
  development process per checkout: stop `bun run dev:ui` first.
- `e2e/helpers.ts` holds what the suites share. The fixture host cannot fail a
  write or run an agent on request, so `dropWrites` drops the page's next
  writes and `serveRunningAgent` answers the page's agent read with a live
  run. Everything else a page reads comes from the host.
- A whole errand that crosses pages belongs in `e2e/desktop-workflows.test.ts`
  or `e2e/phone-workflows.test.ts`; a rule of one page belongs in that page's
  suite.

Screenshots and manual checks run the development host against a scratch store
(`MIMIR_DATA_DIR`). The installed `mimir` ignores that variable and always
reaches its own installation's board, which is the live board. Change a scratch
store through the repository's commands or `@mimir/core`'s verbs, as
[the sandbox guide](../../docs/guides/development-sandboxes.md#smoke-test-a-cli-build)
describes.
