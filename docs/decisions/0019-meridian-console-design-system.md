---
title: 'ADR 0019: Meridian — the console design system'
status: accepted
date: 2026-07-07
---

# ADR 0019: Meridian — the console design system

Names and fixes the console's design language: **Meridian** — deep blue-black
wells, one teal accent, violet attention, humanist type with mono reserved for
identifiers, dark-first with a fully specified light mode. It replaces the
first-generation "instrument panel" styling, which grew surface by surface
without a recorded system, leaving each new surface to re-derive (or drift
from) the same choices.

This record carries the **rules** — the hard-to-reverse semantic commitments
every surface must obey. The full high-fidelity specification (exact token
values, type scale, per-surface mocks and behavior) is frozen as artifact
`MMR-a42` on the implementation initiative `MMR-215`; pixels may be tuned
there without touching this record. This ADR also extracts the
Overview/attention model into a decision of its own (§9) — ADR 0013 had been
absorbing it as an ever-growing list of refinements.

## The decision

1. **Every hue owns exactly one job.** Four color roles, and roles never
   borrow each other's hues:
   - **Accent (teal)** — selection, active controls, links, focus. Rendered as
     _washes_ (low-alpha fill + hairline inset ring), never solid fills. Never
     marks state.
   - **Action** — the one solid button per surface. Teal-filled in dark;
     slate-filled in light (teal fills read wrong on white).
   - **Attention (violet)** — the "needs you" set only: the top-bar badge,
     verdict blocks, under-review emphasis.
   - **Status (×9)** — dots, 2px card left-borders, bar segments, tinted
     chips. (For status, the MMR-718 refinement keeps the hue on dots,
     borders, and bars; a status word draws in `ink-bright`.) Status hues never
     fill buttons; control hues never mark state. (The MMR-940 refinement
     replaces the per-status hues with six families whose marks differ by
     shape.)

2. **Attention is violet, deliberately not red.** The attention set leads with
   `under_review` — work asking for a verdict, not work that is broken. Review
   is opportunity, not error; red stays reserved for the `blocked` status hue.
   This closes the long-open badge-color question (`MMR-103`, which shipped
   red as a conventional notification affordance and was twice deferred).

3. **The status vocabulary is closed at nine and consumed identically
   everywhere** — one mapping for dots, borders, bars, chips, and the mobile
   status sheet (the ADR 0008 vocabulary, projected visually). (The MMR-718
   refinement keeps the hue on dots, borders, and bars, and retires the status
   chip.) _Going cold_ is a temperature **modifier** (glyph + demoted ink
   riding whatever status or lane a node holds), never a tenth status and
   never a fifth lane.

4. **Review is verdict-first.** Approving or returning submitted work is the
   highest-leverage operator action in the system, so an `under_review` node
   leads with its verdict block — submitted summary, external ref, inline
   Approve / Return — on every surface that shows it (board card, detail
   views, tree row), not behind a generic menu.

5. **Verbs are labeled chips; the kebab is retired.** Status moves only
   through verbs (ADR 0001), and the affordance now says so: a visible,
   labeled chip row scoped to the legal transitions, everywhere a node can be
   acted on.

6. **Two type voices with a hard boundary.** A humanist sans (Instrument Sans)
   for all prose and UI text; a monospace (JetBrains Mono) strictly for
   machine vocabulary — ids, keys, tags, timestamps-as-data. The uppercase
   microlabel is the single all-caps idiom (column/lane/section captions).
   (The MMR-719 refinement gives a feed section a sentence-case head, so the
   microlabel no longer captions one.) Fonts are self-hosted (the console is a PWA; no runtime font CDN).

7. **Light mode is a translation, not a recolor.** Six conversion rules cover
   every surface; anything unlisted converts by token table alone: washes gain
   an inset ring; glow becomes a real shadow ramp (shadow from ink, not
   black); demotion drops an ink tier instead of opacity (opacity is reserved
   for the offline full-page demotion, which is a filter on the page's
   scroller, refined below, MMR-771); machine ground stays dark (source/code
   readouts keep the dark well inside light surfaces — the inversion marks the
   boundary between UI and record; inline code is refined below, MMR-445);
   amber text on white uses the darkened family, the bright variant is
   decoration-only; unvalidated token values are validated on a rendered
   composite before implementation locks them.

8. **The motion budget is exhaustive.** Four movers: the in-progress pulse
   dot, the detail panel/sheet slide, and note expand/collapse. (2026-11-22,
   MMR-720: the preview panel's slide includes the sidebar's exit and return
   and the feed column's re-centre that travel with it. 2026-12-03,
   MMR-873: no longer; the preview is a drawer over the page, and only the
   drawer slides.) (2026-11-23,
   MMR-721: the fourth, the phone Needs you deck's turn from one card to the
   next.) Nothing else
   moves — no hover lifts, no springs. Adding a fifth mover is a revisit of
   this ADR, not a styling choice.

9. **The Overview/attention model, extracted.** Decided across
   `MMR-100`–`MMR-111` and previously recorded only as ADR 0013 refinements;
   this section is now the decision of record:
   - **Attention** names the top-bar alert only: the cross-project set that
     needs the operator — `under_review` → `blocked` → _going cold_ — ordered
     by how much the operator's action moves it. Healthy `in_progress`/`ready`
     work is never "attention"; a stale item surfaces as _going cold_, not its
     healthy status word.
   - **Lane** names the Overview's per-project standing: four values in
     action-impact order, highest-wins over a project's leaf tasks
     (`awaiting_you` → `live` → `needs_unsticking` → `at_rest`),
     recency-ordered within a lane, `at_rest` folded away. The Lane vocabulary
     is deliberately four values, not the status set — it is the
     operator-facing sibling of the container rollup word.
   - The two are distinct concepts with distinct names; reusing "attention"
     for both was the naming bug the `MMR-111` rename fixed.

## Why

- **A recorded system is what keeps N surfaces one product.** The console now
  spans board, tree, detail, browsers, authoring, and the roadmap surfaces
  (seeds, record health, archive). Without fixed roles, each surface
  re-answers "what does teal mean here" — the drift the one-hue-one-job rule
  exists to prevent, and the reason the light board clashed before the role
  split.
- **The semantic commitments are the expensive part.** Hexes and paddings are
  cheap to tune; what a hue _means_, whether review reads as error, and
  whether motion is scarce are commitments every future surface builds on —
  exactly the "expensive to reverse" bar for an ADR.
- **Verdict-first follows from the model.** `under_review` ranks just under
  `in_progress` in the interpret cascade (ADR 0008) and leads the attention
  set; a design system that buries the approve/return affordance in a generic
  menu contradicts the model's own priority.
- **The attention model deserved its own record.** Three refinement sections
  on ADR 0013 (and counting) is how a decision hides; extraction gives the
  Lane/Attention split one citable home while 0013 keeps the SPA-shape
  decision it actually made.

## Considered and rejected

- **Red attention badge** — conventional for notification counts, wrong for a
  set led by the non-error `under_review`; it taxes the operator with false
  alarm. (Shipped in v0.12, now reversed.)
- **Status hues on controls** (status-colored buttons/fills) — collapses the
  state/control distinction the role system draws; a colored button reads as
  both an action and a state and is ambiguous as either.
- **A `cold` status or a fifth `going_cold` lane** — staleness is orthogonal
  to both axes; modeling it as a value would fork the closed vocabularies
  (ADR 0008's cascade and the four-lane order) for a decoration.
- **Light mode as an independent theme** — a second design to maintain and
  drift; the translation rules keep light derivable from dark plus six
  exceptions.
- **Keeping the kebab for verbs** — hides the system's most important
  affordances behind an unlabeled control; fine for a read-only console,
  wrong once intervention is the job.
- **A per-surface motion vocabulary** — motion that varies by surface reads
  as inconsistency, not richness, at this density; the scarce budget is what
  makes the pulse dot legible as "live."

## Consequences

- Implementation is initiative `MMR-215` (foundation re-skin, then surface
  recreations), deliberately sequenced after the storage cutover
  (`MMR-131`); design artifact `MMR-a42` is the normative spec. This ADR
  governs any conflict between an implementation shortcut and the rules
  above.
- Tokens land in the existing `@theme` vocabulary (`well-*`, `ink-*`, `line`,
  `accent`, `status-*`) plus new `--action` and `--attention` roles. Status
  classes stay literal for Tailwind static extraction, or gain a
  token-indirection layer — decided at the foundation task, not per surface.
- ADR 0013 remains the decision of record for the SPA shape, navigation
  grammar, board-as-primary-lens, and offline posture; its attention-model
  refinements (v0.12/v0.13) are historical narrative superseded by §9. A
  dated pointer is appended there.
- The `MMR-103` badge-color open question is closed by §2.
- New surfaces (seeds, record health, archive) inherit the role system as a
  constraint: e.g. record-damage surfacing is amber ("the system is
  behaving"), never red, and never joins the violet needs-you set's hue.
  (2026-12-14, MMR-940: record damage now takes the red outline diamond,
  Warning, and still never joins the violet set.)

## Refinement (2026-10-10, MMR-445): inline code is coloured text; code blocks stay machine ground

Rule 4 of §7 keeps source and code readouts on the dark well in both themes,
because the inversion marks the boundary between UI and record. Fenced code
blocks and source readouts keep that treatment unchanged.

Inline code inside prose is not a readout. It renders as monospace text, with
no pill, in a dedicated token: `--color-code` (`#e59ac0` in the dark theme,
`#a8326e` in the light theme). It is the only hue in the palette with no status
meaning, so it reads as distinct from links (accent) and from code blocks
(machine ground). Measured contrast: 8.69:1 against the dark page and 8.24:1
against the dark panel; 5.41:1 against the light page and 6.28:1 against the
light panel.

Code inside a fenced block keeps the machine ink and never takes the inline
colour.

## Refinement (2026-10-12, MMR-438): only blocks you own need you

§9 put every `blocked` task in the attention set. A block waiting on another
team or board is not something the operator can move, so counting it as
needing the operator dilutes the set. With block ownership (ADR 0001, block
ownership refinement), the set's `blocked` member narrows to blocks owned by
`you`.

- A block owned by `others` keeps the `blocked` status word and its red hue
  everywhere; it leaves only the needs-you set. (Since the MMR-718
  refinement the red sits on the status dot; the word draws in `ink-bright`.)
- _Going cold_ is unchanged and still applies to blocks of either owner, so a
  stale external block returns to the set as going cold.
- The narrowed set applies wherever the console counts what needs the
  operator: the top-bar alert today, and the cross-project review page
  (MMR-440) when it lands.
- Lanes are out of scope here. The review page revisits the Overview, and
  until then any blocked leaf still reads `needs_unsticking`.

## Refinement (2026-10-12, MMR-466): grooming chips stay out of the attention hue

> 2026-12-14, MMR-940 — Needs answers draws in ink with no mark; see that refinement.

Grooming state (ADR 0033) is a pre-start judgment, not part of the needs-you
set, so its chips never take the attention violet.

- Needs answers borrows the amber that record damage uses: an unresolved
  concern while the system is behaving, not a request for the operator.
- Groomed and not groomed stay neutral. Groomed is brighter and carries a
  check, so the two differ at a glance and in greyscale. A green chip is not
  used, because on a ready card it would read as done.
- Whether needs-answers tasks join the needs-you set is the review page's
  decision (MMR-440). If they do, that page's rows take the attention hue, and
  the chip keeps its amber.

## Refinement (2026-10-12, MMR-467): a work page's needs-you set includes tasks that need answers

The work page (ADR 0013, work-page refinement) has a _Needs you_ section for
its scope. A task whose grooming state is _needs answers_ waits on the
operator's answer, and nothing else moves it, so the section includes it.

- On a work page, _Needs you_ is tasks under review, blocks owned by `you`,
  and `todo` tasks with no hold whose grooming state is _needs answers_, in
  that order. Grooming state alone never puts a parked or blocked task in
  the set: a parked task stays quiet, and a block owned by `you` is already
  in the set as a block.
- A needs-answers row takes the attention hue and shows its latest note,
  which is normally the question its grooming call wrote. Its grooming chip
  keeps its amber (MMR-466 refinement).
- _Going cold_ is not part of a work page's _Needs you_. The page lists stale
  work in its own _Going cold_ section, and a stale row in _Needs you_ carries
  the stale chip.
- This amends the block-ownership refinement's rule that one narrowed set
  applies wherever the console counts what needs the operator. A work page's
  _Needs you_ is its own set, so its count can differ from the top-bar alert.
  The alert keeps §9's set as narrowed by block ownership. The review page
  (MMR-440) still decides its own set, and whether the alert follows it.

## Refinement (2026-10-13, MMR-476): the review page decides what needs you, and the alert counts its decisions

The review page (ADR 0013, review-page refinement) replaces the Overview at
`/`. It lists what needs the operator across projects in two tiers, and the
top-bar alert follows its first tier. §9 and the refinements above are
revised:

- **Decisions** are the work page's needs-you set (MMR-467 refinement) taken
  across every active project: tasks under review, blocks owned by `you`, and
  `todo` tasks with no hold whose grooming state is _needs answers_. Each
  waits on the operator, and nothing else moves it. Their rows take the
  attention hue, and a verdict row leads with its verdict (§4). An active
  project is one that is not archived; archived projects contribute nothing
  (ADR 0015).
- **Triage** is what needs the operator eventually but stops no agent:
  untriaged seeds (a parked seed is not untriaged, MMR-473), `doctor`
  findings, and tasks going cold. The review page counts them per project.
  They never take the attention hue: seeds keep their kind hues, findings the
  amber of record damage, and going cold its cold hue. (Going cold draws in
  ink since the MMR-619 refinement, and seed kinds since MMR-626.)
- **Attention, the top-bar alert, counts decisions only.** It becomes a link
  to `/` carrying the count, and it is absent when there are no decisions.
  Its per-project `doctor` lines and its amber findings pill retire; findings
  are counted in the review page's triage tier instead. Going cold leaves the
  alert. `stale` includes `ready` tasks nobody has
  started, so a board with a deep backlog keeps the alert lit permanently: on
  2026-10-13, 90 tasks across projects were stale, and the alert carried no
  signal. This reverses the v0.13 choice (MMR-111) to keep stale tasks in the
  set. The cross-project view of stale work moves to the review page's
  _Going cold_ count, and each work page keeps its _Going cold_ section.
- **One set, one count.** The alert, the review page's title count, and the
  project list's decision counts are the same set, so they never disagree.
  A work page's _Needs you_ is that set within its scope. (2026-11-23,
  MMR-722: Home's page title names the day and carries no count; the alert
  and the Needs you deck head's items count read this set.)
- **Lanes retire with the Overview.** §9's Lane is retired as a concept, not
  only as the Overview's grouping: the `attention` facet that carries it
  leaves the facet set (the projects read, `get --col attention`, and MCP
  `get`), and `overview`'s hygiene rows drop their per-row lane word. A
  blocked or stale row already carries its status word.
- **Decisions are ordered for the agents they free.** On the page, decisions
  group by project. A project's urgency is its leading decision kind: a
  verdict, then a block on you, then a question. Projects order by urgency,
  and ties go to the project whose leading-kind decision was updated most
  recently. Inside a project, the work page's order applies. The review
  page's project list uses the same order, then lists projects with no
  decisions by their triage count (untriaged seeds, plus tasks going cold,
  plus findings), most first, then by key. The
  focus queue drops the grouping and walks every verdict first, then every
  block on you, then every question, newest first within each kind, because
  a verdict usually frees an agent that is waiting now.

Considered and rejected:

- **Keeping findings in the alert, or adding seeds.** 120 findings and 33
  untriaged seeds across projects on 2026-10-13 would keep the alert lit for
  the same reason going cold did.
- **Going cold rows on the review page.** 90 rows bury the decisions; a count
  per project that links to the work page keeps the signal without the list.

## Refinement (2026-10-13, MMR-492): Needs you opens a popover of decisions

§9 and the MMR-476 refinement made the top-bar alert a link to `/`. With the
console now framed by a project sidebar (ADR 0013, project-sidebar
refinement), a jump to the review page for every glance at the set moves the
operator out of the project they are in. §9's "the top-bar alert is a link to
`/`" is revised:

- **_Needs you_ opens a popover, a bottom sheet on a phone.** It lists the
  decisions grouped by project, in the review page's order (MMR-476
  refinement), each with its in-place verbs (_Approve_, _Send back…_,
  _Answer…_). The decision for the record on the current page is marked. The
  popover links to the review page and to the focus queue (`/?mode=focus`).
- **The hue and the count are unchanged.** Violet stays the attention hue, the
  count badge carries the decision count, and the alert is absent when there
  are no decisions. The popover lists the same set the badge counts.

(2026-11-24, MMR-723: revised; the popover and sheet retire, and the alert
links to the Needs you page.)

## Refinement (2026-10-13, MMR-504): the project listing orders by pin, then activity

The MMR-476 refinement says the review page's project list uses the decisions
order, then lists projects with no decisions by triage count. That is
superseded for the project listing (the health strip, ADR 0013 MMR-503
refinement):

- **The project listing orders pinned projects first, then the most recent
  activity, then the key.** The review report's `projects` array carries this
  order, the same one the project switcher uses.
- **Decision groups keep the urgency order.** The MMR-476 rules still govern
  `decisions` and the focus queue, and `triage` keeps its count order.

## Refinement (2026-11-02, MMR-615): a review is not a decision

> 2026-12-13, MMR-974 — From 768px, [ADR 0050](0050-desktop-task-list-width.md) puts Stage, Mark done and Send back… in the Tasks inspector and task record header. Phone actions stay the same.

`under_review` is work in flight (ADR 0001, MMR-615 refinement), so a task
under review leaves the decisions set. This ADR's §9 member list and its own
MMR-467, MMR-476, and MMR-492 refinements are revised, and so is the premise
that the attention set leads with `under_review`, in §2, the _Why_ section,
and the rejected red badge:

- **Decisions are blocks owned by `you`, then `todo` tasks with no hold whose
  grooming state is _needs answers_.** That one set is a work page's _Needs
  you_ within its scope, the review page's decisions, the top-bar alert's
  count and popover, and the project health strip's decision count.
  (2026-11-24, MMR-723: the popover retires; the Needs you page shows the
  set.)
- **The order loses its verdict tier.** A project's urgency is its leading
  decision kind, a block on you and then a question. The focus queue walks
  every block on you, then every question, newest first within each.
- **The attention role marks the decisions set only.** The task page keeps
  its verdict block for a task under review, with _Approve_ and _Send
  back…_, but the block no longer takes the attention hue or reads _Needs
  your verdict_. §1's "verdict blocks, under-review emphasis" is superseded.
  The attention hue stays violet, not red: the set is still work waiting on
  the operator, not work that is broken, and red stays the `blocked` status
  hue (§2). The `under_review` status hue is a status hue (§3) and is
  unchanged, though it is the same violet family (the identical hex in the
  dark theme), so a review's status dot in _Now_ reads violet while its row
  takes no attention rule.
- **Verdict verbs leave the lists.** Rows on the work page, the review page,
  the popover, and the focus queue no longer carry _Approve_ or _Send back…_;
  §4's verdict-first rule now holds on the task page only. (2026-11-24,
  MMR-723: the popover retires.)

## Refinement (2026-11-02, MMR-617): `under_review` takes chartreuse

> 2026-12-14, MMR-940 — `under_review` takes the green ring with a centre, and a new focused test replaces `role-hues.test.ts`; see that refinement.

The MMR-615 refinement left the `under_review` status hue on the attention
violet. That broke §1's rule that roles never borrow each other's hues: a
review's status dot read as "needs you" on rows that no longer need the
operator. The `under_review` status hue is now chartreuse.

| Token                                    | Dark      | Light     |
| ---------------------------------------- | --------- | --------- |
| `--color-status-under-review`            | `#a7bd58` | `#6b8316` |
| `--color-status-under-review-foreground` | `#c1d582` | `#4c5e08` |

- **Why chartreuse.** It takes the widest open gap in the palette's hue
  circle, between in-progress amber and done green, so amber, then
  chartreuse, then green reads as the path to done. Its OKLab distance (ΔE
  ×100) is 9.5 to `in_progress` and 9.9 to `done` in the dark theme, 8.5 to
  `done` and 11.9 to `in_progress` in the light theme. It sits at least
  20.9 from every attention token in the dark theme and at least 23.0 in the
  light theme, base and foreground alike. The closest status pairs before this
  change were `queued` and `ready` at 5.2 in the dark theme, and `awaiting`
  and `abandoned` at 4.0 in the light theme.
- **Contrast.** The foreground measures 11.73:1 against the dark page and
  11.12:1 against the dark panel, and 6.22:1 against the light page and
  7.21:1 against the light panel. The base, used for dots and borders,
  measures 9.00:1 and 8.54:1 dark, and 3.71:1 and 4.30:1 light. On a
  status chip's 12% wash, the foreground measures 9.56:1 and 8.95:1 dark,
  and 5.44:1 and 6.24:1 light, all above AA's 4.5:1. (Historical: the
  MMR-718 refinement retired the status chip and its wash.)
- **Considered and rejected.** Periwinkle (`#a09cf0` dark, `#605ac4`
  light) kept the cool family but sat ΔE 4.1 from the attention violet.
  Coral (`#ef945f` dark, `#c16229` light) cleared violet but sat about 6
  from `in_progress` and `blocked`, so a review could read as a warning.
- **What violet means now.** The attention role marks what waits on the
  operator: the decisions set (blocks owned by `you`, then questions) and
  its counts, the seed queue's ready-to-resolve lane, including a ready
  seed's spawned-work reference, and device pairing requests with their
  _Approve_ action. This widens §1's "the 'needs you' set only" and the
  MMR-615 refinement's "the attention role marks the decisions set only":
  a ready seed and a pairing request wait on the operator without being
  decisions. It narrows nothing else. A seed's spawned-work reference
  while its work is still in flight is plain ink, and seeds outside the
  ready lane keep MMR-476's rule that they never take the attention hue.
- **No status hue uses violet.**
  `packages/host/src/test/role-hues.test.ts` fails if a status token is
  declared outside the two theme blocks or more than once in one, is not a
  plain hex, shares a hex with an accent, action, attention, or code token,
  or sits within ΔE 6 of an attention token, in either theme.
  This supersedes the MMR-615 refinement's note that the `under_review`
  status hue is unchanged.
- **The vocabulary is ten.** ADR 0008's MMR-564 refinement added `queued`,
  so §3's status vocabulary is closed at ten words, not nine, and each takes
  one status hue.
- The CLI's ANSI status colors are out of scope. The terminal has no
  attention role, so `under_review` stays magenta there.

## Refinement (2026-11-02, MMR-619): the cold count draws in ink, and the cold token retires

The review page's per-project cold count drew in `--color-cold`, a token
only it and the `/kit` swatch used. That token sat on the `awaiting` status
base: the same hex, `#8a9aa8`, in the light theme, and OKLab ΔE ×100 2.2 away
in the dark theme. So the one thing the console coloured "cold" wore a status
hue, against §1. The count is text, and the light value measured 2.49:1
against the page and 2.89:1 against a panel, below AA's 4.5:1.

- **The cold count draws in demoted ink.** It uses `ink-dim` (`#8fa0ae`
  dark, `#5a6b77` light): 6.99:1 and 6.62:1 against the dark page and
  panel, and 4.76:1 and 5.52:1 against the light page and panel. The column
  header names the count. `--color-cold` is retired in both themes, and
  the `/kit` swatch with it. This supersedes the MMR-476 refinement's "going
  cold its cold hue".
- **§1 governs hues, not ink.** Ink is the console's neutral
  text, shared by every surface, so §1's one-hue-one-job rule and the
  MMR-617 distance floor, which binds a status to the attention role, do
  not apply to it. `ink-dim` shares its hex with the `new` status, and in
  the light theme it sits ΔE 1.0 from `awaiting`'s text tone (`#5f6d7a`)
  and 3.0 from `parked`'s, as all secondary text already does. Each count in the
  strip is told apart by its column header. The live count takes the
  `in_progress` hue because live work is in flight; the cold count has no
  status to show, so it takes neutral ink.
- **The count carries no glyph.** §3's glyph marks a node's modifier. The
  count is an aggregate under a header that already says _cold_, and a ◌
  before it repeated that.
- **Scope.** This refinement covers the cold count. The stale chip that
  marks a going-cold row (`⧗ stale`) draws in the `in_progress` amber;
  whether it keeps that hue is MMR-620 (settled: it moves to ink; see the
  MMR-620 refinement). No status token changes.
- **Considered and rejected.** A frost teal (`#3d908b` dark, `#207773`
  light) cleared every status by ΔE 6 and passed AA. In the light theme it
  sat ΔE 6.3 from the accent teal that colours the project key in the same
  row, and 6.1 from `done`'s text green.
- `packages/host/src/test/role-hues.test.ts` fails if either theme declares
  a `--color-cold` token, and the review page's test fails unless the cold
  count draws in `text-ink-dim`. (2026-11-23, MMR-722: the cold count left
  with Home's project health strip, and its test with it; the
  `role-hues.test.ts` check stands.)

## Refinement (2026-11-03, MMR-620): the stale chip draws in ink

The `⧗ stale` chip that marks a going-cold row drew in the `in_progress`
amber wash. `stale` also marks `ready`, `queued`, `under_review`, and
blocked tasks, and on those rows the amber read as work in flight: the
status misreading MMR-617 removed for `under_review` and MMR-619 removed for
the cold count. §3 already draws going cold as a glyph plus demoted ink, so
the chip had drifted from the decision rather than extended it.

- **The stale chip is a neutral chip.** It takes the badge's default
  ground (the `well-800` fill under a `line` hairline ring) with `ink-dim`
  text, the size chip's ground and text colour in the sans face: 6.37:1
  against its fill in the dark theme and 5.13:1 in the light. The ⧗ glyph and the word carry the
  modifier; no hue does. This settles the MMR-619 refinement's open scope
  note.
- **Considered and rejected.** Keeping the amber as a caution, in the
  family record damage and needs answers use: it still read as
  `in_progress` on a `ready` or blocked row, against §3. Bare glyph and text
  with no chip: closest to §3's words, but in a task page's row of signal
  chips it read as stray text. An outline chip with no fill: lighter than its
  neighbours, but not chosen.
- The work page's test fails unless the chip, on a frontier row and a
  _Going cold_ row, draws in `text-ink-dim` with no `status-` class.

## Refinement (2026-11-04, MMR-626): priority and seed kind draw in ink

Two chip families borrowed status hues with no recorded basis. The priority
chip drew p0 in the `blocked` red and p1 in the `in_progress` amber, in the
task page's signals and the authoring sheet's selected pill. The seed-kind
chip drew `bug` in the `blocked` red, `idea` in the `in_progress` amber, and
`feature` in the `ready` blue, on every seed surface and in the seed
capture's selected pill. The MMR-476 refinement said only that seeds keep
their kind hues. So a p0 task read as blocked and an idea as work in flight:
the status misreading MMR-617, MMR-619, and MMR-620 removed elsewhere.

- **Priority steps down the ink ramp.** Priority is ordinal, so brightness,
  which is ordinal too, carries it. Every priority chip keeps the badge's
  default ground (the `well-800` fill under a `line` hairline ring). p0
  draws in `ink-bright`, semibold, under the `line-bright` ring; p1 in
  `ink`; p2 and p3 in `ink-dim`. p3 stops at `ink-dim` because `ink-faint`
  measures 3.11:1 (dark) and 2.84:1 (light) against the chip ground, below
  AA's 4.5:1; `ink-dim` measures 6.37:1 and 5.13:1. Their labels tell p2
  and p3 apart.
- **Seed kind is a category, so every kind draws alike.** The kind chip is
  a neutral chip in `ink-dim` on the same ground; the label carries the
  kind. This supersedes the MMR-476 refinement's "seeds keep their kind
  hues".
- **A selected pill is a selection, not a status.** The authoring sheet's
  priority pills and the seed capture's kind pills select with the size
  pill's treatment (a `line` fill with `ink-bright` text), so the sheet's
  two signal pickers, which sit side by side, select alike. They keep that
  neutral fill rather than the accent wash §1 gives selection and the list
  filter chips use; whether form pickers move to the accent is left open.
  The MMR-743 refinement settles it for a form's Segmented Control, the seed
  form's Kind among them, which selects with the accent. The authoring
  sheet's pills kept this neutral fill until MMR-795 moved its Size and
  Priority onto the MMR-731 edit sheet's Segmented Control, which selects
  with the accent too.
- **Considered and rejected.** Flat neutral chips for every priority: p0
  read the same as p3 at a glance. A ▲ mark on p0 alone: a new glyph to
  learn, and p1 to p3 read the same.
- `packages/host/src/test/signal-chips.test.tsx` fails if a priority or kind
  chip carries a `status-` class, if the priority ink steps change, or if
  two kinds draw differently. Under the MMR-743 refinement, the authoring
  sheet's test fails if a selected priority carries a `status-` class or
  loses the accent wash (MMR-795), and the seed form's if a selected kind
  does.

## Refinement (2026-11-09, MMR-635): a destructive action wears a red hairline

"Status hues never fill buttons" (§1) and the rejected "status hues on
controls" leave one case open: the control that ends something, such as
unpairing a device, denying a pairing request, or stopping an agent run. These
controls use one `ActionButton` variant, `destructiveOutline`: an outline whose
hairline and label take the `blocked` red, on a neutral hover. Nothing fills,
so a destructive control never reads as the page's one solid action or as a
state. The red marks the consequence of the click, and the label names it.

- The hairline is the only status hue a control may wear, and only for an
  action that ends or removes something. A confirm keeps the destructive
  button an outline too, beside a neutral safe choice that takes focus first.
- A confirm opens as a modal dialog, never as a box that expands in place on
  the page.
- Unpair and its confirm (`/devices`), Deny (`/pair`), the agent card's Stop, the stop icon
  on a work page's Now row, and the confirm's **Stop run** (MMR-635) use the
  variant. They no longer carry their
  own copies of the classes. Settings › Notifications' **Remove this browser**
  (MMR-711) wears the same hairline and label in a phone's action sheet and
  in a desktop menu, from the classes the variant exports, which the Action
  menu pattern puts on every destructive action (MMR-736).
- **Considered and rejected.** A red-filled confirm button, the common
  pattern elsewhere: it is a status hue filling a button, which §1 rules
  out. A neutral outline for destructive actions: the hairline is the only
  cue before the click that the action cannot be undone.

## Refinement (2026-11-14, MMR-675): `staged` takes green

ADR 0001's MMR-675 refinement adds `staged`, accepted work not yet on `main`.
It takes the green between `under_review`'s chartreuse and `done`'s jade, so
amber, chartreuse, green, then jade reads as the path to done.

| Token                              | Dark      | Light     |
| ---------------------------------- | --------- | --------- |
| `--color-status-staged`            | `#78c066` | `#428c2a` |
| `--color-status-staged-foreground` | `#a4d48d` | `#356a18` |

- **Distance.** Its OKLab distance (ΔE ×100) is 5.3 to `under_review` and 5.8
  to `done` in the dark theme, 4.7 and 6.6 in the light theme. Those are its
  nearest status hues. The closest status pairs stay `queued` and `ready` at
  5.2 dark and `awaiting` and `abandoned` at 4.0 light.
- **Contrast.** On a status chip's 12% wash, the foreground measures 9.12:1
  against the dark page and 8.55:1 against the dark panel, and 4.91:1 and
  5.62:1 light, all above AA's 4.5:1. (Historical: the MMR-718 refinement
  retired the status chip and its wash.) The base, used for dots and borders,
  measures 8.53:1 and 8.09:1 dark, and 3.61:1 and 4.19:1 light.
- **Considered and rejected.** Teal (`#45b5b0` dark, `#1b8580` light) drifted
  toward `ready`'s blue. Mint (`#8ad0a8` dark, `#3f9468` light) read as a pale
  `done`.
- **The vocabulary is eleven.** §3's status vocabulary is closed at eleven
  words, and each takes one status hue.
- The CLI's ANSI status colors are out of scope; `staged` is magenta there,
  beside `under_review`, with its own glyph.

## Refinement (2026-11-16, MMR-680): the delivery page

_Revised 2026-11-30 (MMR-816): the page's order, its rail, and its header
moved onto the record patterns, and the lifecycle and hold read on the status
line; see that refinement. The phase page's cards stand as written here._

A delivery ([ADR 0042](0042-the-delivery-record.md)) gets its own page at
`/p/KEY/d<seq>`, in the layout of variant A of the build-run design's mocks
(artifact MMR-a398). It puts what needs the operator first. This refinement
records the page's read-only shape. MMR-694 adds the needs-you set's new rows,
and MMR-695 adds the answer and verb controls.

- **The address.** `/p/KEY/d<seq>` reads `KEY-d<seq>`. A sequence with leading
  zeros redirects to the canonical address, as a seed's `s<seq>` does. An
  unknown delivery, or one in an archived project, shows the not-found state.
- **The order, phone first.** One scroll, in this order:
  1. A header: the breadcrumb (project, phase, delivery), the title, the
     lifecycle and hold words, and a time bar that fills elapsed time against
     the time cap. With no cap, elapsed time shows as text with no bar. A
     delivery that has not started reads "Not started".
  2. The stop, when the delivery is `stopped`: its reason in a verdict block.
  3. Needs you: the delivery's provisional decisions, each as a decision row
     with its question, class, options, answer taken, and linked tasks, in
     the work page's needs-you group.
  4. Now: the members that are `in_progress` or `under_review`.
  5. Progress: the members as a distribution bar and a count by status.
  6. Follow-ups: each linked follow-up's status and title, and each linked
     task's checklist items.
  7. The known limitations and the declined findings.
  8. The recent run journal: the live pad's latest Journal entries, or a link
     to each frozen journal.
  9. The delivery's facts: branch, pull request, T3 thread, and start, so
     the pull request is in reach on a phone too.
- **Desktop.** At the large breakpoint and up, sections 1 to 5 sit in the
  main column. A rail holds section 9 first, then sections 6, 7, and 8. A
  fact with no value reads "None".
- **Hues.**
  - Attention takes only the stop and the open decisions, because both ask
    the operator to act (§1). A `paused` delivery is the operator's own
    pause, so its notice draws in ink.
  - A delivery's lifecycle and hold words are not task status words. They
    draw in ink, as text chips, so §3's vocabulary stays closed.
  - Members use the status hues as every task row does, `staged` green
    included. (Since the MMR-718 refinement, a status word draws in ink too,
    so the hue on its dot is what tells a status from a lifecycle word.)
- **The phase page.** A phase's page lists its live deliveries (not `landed`
  or `abandoned`) as cards. Each card shows the delivery's id, title,
  lifecycle and hold words, time, and a distribution bar over its members, and
  links to the delivery's page.
- **Long text wraps.** Titles, reasons, options, and findings wrap anywhere,
  as a seed's and an artifact's title do, so a long unbroken token never
  widens the page past a phone's width.
- **Reuse.** The page is built from the work page's sections, rows,
  distribution bar, and needs-you groups. It adds one kind of row, the
  decision row, for a decision record
  ([ADR 0043](0043-the-decision-record.md)). MMR-694 shows the same row in
  the needs-you set beside the task rows the review page groups, and renames
  the review report's `decisions` field to `needsYou`, so "decision" names
  only a decision record and a decision reads the same on every surface.

## Refinement (2026-11-16, MMR-694): the needs-you set gains decisions and stopped deliveries

The needs-you set (the MMR-476 refinement's first tier) held tasks only. Two
more records now wait on the operator alone: a provisional decision
([ADR 0043](0043-the-decision-record.md)) and a stopped delivery
([ADR 0042](0042-the-delivery-record.md)). Both join the set, so the alert,
the review page, the focus queue, and a work page's _Needs you_ show them and
count them. The MMR-476 refinement's "One set, one count" still holds.

### Membership

- **A stopped delivery:** any delivery whose hold is `stopped`, in an active
  project. A `paused` delivery is the operator's own pause, so it stays out.
  A terminal delivery holds nothing, so it is never in the set.
- **A provisional decision:** any decision whose lifecycle is `provisional`,
  in an active project, whether or not it links a delivery or any task. A
  confirmed or overturned decision is settled, so it stays out.
- **A task** keeps the MMR-615 refinement's rule: blocked with owner `you`, or
  `todo` with no hold and grooming _needs answers_.
- On a work page, the set is narrowed to the page's scope. A stopped delivery
  is in scope when its phase is the page's node or under it. A decision is in
  scope when it links a task in scope, or links a delivery whose phase is in
  scope. A project's page holds every record of the project.

### Order

Five kinds, in this order:

1. A stopped delivery.
2. A decision with work built on it: it links at least one task that is not
   `abandoned`, which is ADR 0043's test for work at risk.
3. A task blocked on you.
4. A task that needs answers.
5. A decision with no work built on it.

A stopped delivery halts an agent now, and a decision with work built on it
puts that work at risk, so both lead. Core decides each decision's kind and
carries it on the row, so no reader re-derives it. Within a kind, the newest
leads by the kind's own clock: a delivery by its `updated_at` (the delivery
last touched, which a limitation or follow-up written while it is stopped
also moves), a decision by its `created_at`, and a task by the existing
recency order. Equal instants go to the lowest sequence, then to the project
key. The order holds:

- inside each project group on the review page and in the alert's popover
  (2026-11-24, MMR-723: the popover retires; the Needs you page orders its
  project sections and their cards by this order);
- across projects in the focus queue, which drops the grouping;
- on a work page's _Needs you_.

The delivery page's _Needs you_ (the MMR-680 refinement) holds only that
delivery's provisional decisions, so it orders them by the same two decision
kinds and clocks.

A project's urgency is its leading kind, and the MMR-476 refinement's
"leading decision kind" now ranks these five. Ties go to the project whose
leading record is newest by its kind's clock, then to the project key.

### Rows

- **A stopped delivery** reads as a needs-you row: the delivery's id, title,
  and lifecycle word, the label _Stopped_, and its stop reason. It links to
  the delivery's page.
- **A decision** reads as the decision row of the MMR-680 refinement: the
  question, its class, the options with the taken one marked, and its linked
  tasks. A decision that names a delivery also links to that delivery's page,
  except on that page itself. It is read-only until MMR-695 adds its answer
  controls.
- **A task** reads as before.
- All three take the attention rule, as every row in the set does. The row
  for the record on the current page is marked _This page_: a task on its own
  page, a delivery on its own page.

### Shape and names

- **One ordered list.** A review group, and the work report's `needsYou`, is
  one list of rows in the order above, each row tagged with its `kind`:
  `delivery` (the delivery and its stop reason), `decision` (the decision and
  whether work is built on it), or `task` (the existing task row). The focus
  queue is the same order as a list of `{ kind, id }`. A count is the list's
  length, so the alert, the review page's title, and the project list never
  disagree. (2026-11-23, MMR-722: Home's page title names the day and carries
  no count.)
- **The rename.** The review report called its groups of tasks that need the
  operator `decisions`, which ADR 0043 now names a record.
  - `ReviewReport.decisions` becomes `needsYou`.
  - `ReviewDecisionGroup` becomes `ReviewNeedsYouGroup`, holding `rows`.
  - `ReviewProject.decisions` (a count) becomes `needsYou`.
  - The console's `DecisionGroups` becomes `NeedsYouGroups`, and
    `DecisionCount` becomes `NeedsYouCount`.

  "Decision" then names only a decision record. That settles ADR 0043's
  open question of how the two read side by side.
- **Copy.** The console's text follows the rename. The alert's label reads
  "N need you", the project list's count reads "N need you", and the empty
  popover reads "Nothing needs you". A count of one reads "1 needs you". The MMR-476, MMR-492, and MMR-615
  refinements' word "decisions" for the set now reads "the needs-you set":
  the popover lists the set, and the set's tasks are the ones MMR-615 names.
  (2026-11-24, MMR-723: the popover retires; the empty Needs you page reads
  "Nothing needs you.")
- **The version window.** The rename, `WorkReport.needsYou` changing from a
  list of tasks to a list of tagged rows, and `ReviewReport.queue` changing
  from a list of ids to a list of `{ kind, id }`, are not additive changes
  ([ADR 0038](0038-device-pairing-and-the-version-window.md)). Only the
  host's own console reads the console views; no CLI or MCP command calls
  them. They change in the same unreleased minor as the delivery record, so
  the contract snapshot regenerates and `MIN_CLIENT` stays at that minor's
  floor.

### The focus queue

The queue walks the set's records one at a time in the order above. Each
kind's card shows its row:

- **A stopped delivery** is labelled _Stopped_, with a link to its page.
- **A decision** is labelled with its class, with a link to its delivery's
  page when it names one.

Its _Up next_ line reads the delivery's title or the decision's question.
Until MMR-695 adds their controls, a delivery's or a decision's card offers
_Skip_ only. A task's card is unchanged.

## Refinement (2026-11-16, MMR-695): answering a decision and driving a delivery

The MMR-680 and MMR-694 refinements show decisions and stopped deliveries
read-only. This refinement adds their controls. Every write goes through the
console's waking functions, so a write that wakes the delivery's thread shows
its wake state as the state table of [ADR 0040](0040-outbound-integrations-and-host-secrets.md)'s
wake gives it. `confirm` never wakes. (2026-12-16, MMR-756: a confirm wakes a
stopped delivery; see ADR 0040's MMR-756 refinement.)

### Answering a decision

A provisional decision's row carries a chip row wherever the row shows: on
the delivery page, in a review group, in the alert's popover, on a work
page's _Needs you_, and on its focus-queue card. The chips wrap onto more
lines when a decision has many options. (2026-11-24, MMR-723: the popover
retires; the Needs you page shows decisions in their bundles' cards, which
open the walkthrough.)

- **Confirm N** confirms the answer taken, where N is the taken option's
  number. One tap commits it, with no note.
- **Take M**, one chip for each other option, overturns to option M. One tap
  commits it, with no note. A decision always has at least two options
  ([ADR 0043](0043-the-decision-record.md)), so a row always offers at least
  one Take chip.
- **Note…** opens the answer dialog, titled "Answer KEY-qN", with its
  question shown. The note is required. The dialog has two outline commits
  beside _Cancel_: _Confirm with note_ confirms the answer taken with the note
  as its outcome note, and _Answer with note_ overturns with the note alone,
  which records an answer outside the list.
- ADR 0043 also allows an overturn to an option with a note. The console
  leaves that out: _Take M_ records the option alone.
- Each chip's accessible name says what it commits, with the decision id and
  the option text, for example "Take option 2 for MMR-q7: Yes, under their
  own heading". The visible label stays short.
- The chips are attention outlines, as a task row's _Answer…_ is, because the
  row is in the needs-you set. Each takes the 44px phone touch target. A
  write in flight disables all of the row's chips. Offline disables them, as
  it does every write (ADR 0013 §5).
- Confirm and overturn are terminal and have no undo. One tap is the
  operator's ruling: the chips name exactly what they commit.
- **Focus never lands on a committing chip by itself.** A confirmed or
  overturned decision leaves the needs-you set, and focus moves on as it
  does when a task row leaves (MMR-474), with one change. When the next row
  is a decision, focus lands on the row itself, which takes focus but does
  nothing on Enter. It never lands on _Confirm N_, a _Take M_ chip, or a
  link. A key held down or pressed twice therefore writes nothing and goes
  nowhere. The mechanism: a decision's chip group is not a handoff target, so
  it sits outside the row's `data-row-actions` group, and
  `DecisionActions`' doc (`components/decision-actions.tsx`) says so. A test proves that a decision row arriving next takes focus
  on the row and on no chip. (2026-12-18, MMR-788: the handoff is now the
  console's one rule for a control that leaves, under the Action menu in
  the MMR-736 refinement, and a decision row keeps this exception there.)
- On a decision's focus-queue card, the first focus lands on the card itself,
  for the same reason. The decision's chips come before _Skip_. A stopped
  delivery's card keeps _Skip_ and its link to the delivery's page, and its
  first focus stays on _Skip_: a held key there only skips, which writes
  nothing. This replaces the MMR-694 refinement's "Skip only" for a
  decision's card.

### Driving a delivery

The delivery page offers four verbs, and only these four. `return` and
`update` stay off the page. Each verb shows only when ADR 0042 allows it for
the delivery's lifecycle and hold. They sit in a chip row under the header:

- **Clear stop** (`unblock`) shows only on a `stopped` delivery. The stop's
  verdict block (§4) carries the same control, from the same write, so one
  tap in either place commits it.
- **Pause…** (`park`) shows on a non-terminal delivery with no hold. It opens
  the reason dialog, titled "Pause KEY-dN", whose commit reads "Pause
  delivery". The reason is required.
- **Resume** (`unpark`) shows only on a `paused` delivery. One tap commits it.
  The paused notice carries no control of its own.
- **Abandon…** (`abandon`) shows on every non-terminal delivery. It opens the
  reason dialog, titled "Abandon KEY-dN", whose commit is a destructive
  outline (the MMR-635 refinement) that reads "Abandon delivery", beside
  _Cancel_. The reason is required. The chip wears the destructive red
  hairline too, because the verb releases every live member.

The rules for these chips:

- A terminal delivery shows no verbs.
- A verb chip is an outline. Only _Clear stop_ takes the attention outline,
  because only the stop needs the operator.
- A delivery write in flight disables every verb on the page, and offline
  disables them all.
- After a verb commits, focus moves to the page's title, the `h1`, which
  takes focus for this, when focus was lost with the control that unmounted.
  Focus the operator moved elsewhere stays where it is. It never moves to
  another verb, and never to _Abandon…_.
- The page's _Needs you_ group hands focus on as a work page's does.
- A stopped delivery's row elsewhere links to this page and carries no verbs.
  (2026-11-23, MMR-721: its Needs you deck card carries _Clear stop_; its
  needs-you rows still carry none.)

### Refusals

A refused write shows its error as a toast, and nothing it touched moves:

- **A dialog stays open.** The answer, Pause, and Abandon dialogs each stay
  open with their text in them, so a required note or reason is never lost.
  Other console reason dialogs keep their current behavior; changing them
  is separate work.
- **A one-tap chip keeps focus.** A refused one-tap chip returns focus to
  itself once the write ends, because its row stays.

## Refinement (2026-11-18, MMR-703): the decisions walkthrough

The MMR-695 chips answer one decision at a time, wherever its row shows. The
**decisions walkthrough** answers a set of decisions in order, one decision
per screen, and sends the answers together. Each decision reads as the
agent's briefing. The chips stay as MMR-695 defines them.

### Where it opens

- `?mode=decisions` on a delivery page (`/p/KEY/dN?mode=decisions`) opens
  the walkthrough of that delivery's provisional decisions. On a project's
  page (`/p/KEY?mode=decisions`) it opens the walkthrough of the project's
  provisional decisions that name no delivery. `mode` takes no other value,
  and the page drops one it does not know.
- This refinement defines the walkthrough and its address. The controls that
  open it from other surfaces are defined separately.

### The set

- A delivery's set is the provisional decisions of the delivery page's read.
  A project's set is the decisions of the project page's _Needs you_ that
  name no delivery. Both reads hold provisional decisions only.
- The set is fixed when the walkthrough opens, ordered by sequence number,
  oldest first. This departs from the needs-you order, newest first, on
  purpose: a walkthrough reads in the order the agent decided. A decision
  that joins the read later waits for the next opening, as in the focus
  queue. An opening holds at most 100 decisions, the oldest, which is the
  most one _Send_ takes; the rest wait for the next opening.
- A decision that leaves the live read while the walkthrough is open,
  because it was answered or moved elsewhere, shows "This decision no longer
  waits on you" in place of its answers, and _Send_ leaves it out. Its step
  has no effect line or note box, and its step's button moves on without an
  answer: "Continue", or "Review" on the last decision of a set with a check
  step. In a set of one, the button reads "Nothing to send" and is disabled.
  The decisions a _Send_ is writing count as waiting until its results
  show, because the write's own refetch lands first.
- A set with no provisional decisions shows "Nothing waits on you here" and a
  link back to the page.

### The surface

- The walkthrough covers the whole console at every width: no top bar, no
  sidebar. It is a layer over the page it opened on. The console beneath is
  inert while the layer is open, so focus and the screen reader stay in the
  walkthrough.
- Its header shows the delivery's title and id, or "Decisions without a
  delivery" and the project key, then the progress as "N of M", or "Check
  and send" on the check step. On a phone the segmented bar under the header
  shows the progress instead, and the progress text is left to a screen
  reader, so the title has the header's width and may take a second line. Close is an icon button named "Close the
  walkthrough". Close leaves the mode and shows the page; the browser's
  Back returns to the history entry before the walkthrough, which is the page when
  the walkthrough opened from it. Both keep the answers chosen so far
  (_Drafts_) and ask nothing. Leaving while _Send_ is writing does not stop
  the write; the next opening shows what landed.
- The offline notice shows at the top of the layer, and toasts show above it;
  on a phone a toast sits 8 below the layer's header, as it sits below the
  console's top bar.
- When a change removes the focused control and focus falls to the page body,
  focus moves to the screen's heading except while a commit runs. A change
  of the reply bar's arrangement, as the window crosses `md` or the note
  stops fitting beside Back and the commit, keeps focus where it was: the note, which moves between its own row and the row of
  Back and the commit and so is remounted, takes focus back with its caret or
  selection (MMR-770), and Back and the commit are never remounted (MMR-784).
- The layer uses the console's tokens, so both themes apply.

### A step

Each decision reads as the agent's briefing, top to bottom:

- A meta line: the agent mark and "Agent", the decision's class, its age, and
  its id.
- The question, as the step's heading.
- `It took <taken option> and kept building.`, with the option's text in
  bold. When the recommendation differs from the answer taken, it adds
  `It recommends <recommended option>.`
- The why, when the decision has one.
- The answers, a radio group named "Your answer to KEY-qN": one row per
  option, in order, with the option's full text. The taken option is flagged
  "Agent's answer" and the recommended one, when it differs, "Agent
  recommends". The taken option is selected on arrival, unless a draft holds
  another answer.
- A last row, "Something else", opens a box for an answer outside the list.
  While it is selected, the box holds the answer, which may not be blank, and
  the note box is hidden. The answer is sent as the overturn's note, with no
  option.
- "Built on this answer": the linked tasks, each with its id and title. A
  delivery's walkthrough takes titles from the delivery's members and a
  project's from the project's tree; a task in neither shows its id alone.

### The reply bar

The reply bar sits at the bottom of the step. On a phone the effect line
comes first, then the note box on its own row when shown, then Back and the
step's button together. On desktop the effect line sits above a single row
with Back, the note box when shown, and the step's button, in that order.

- **The effect line**, which follows the selected answer. For the taken
  option: `Confirming changes nothing.`, followed by `<ids> stay as built.`
  (`stays` for one task) when tasks are linked. For another option:
  `Overturning sends <ids> back for rework.` For _Something else_:
  `Your answer overturns this decision and sends <ids> back for rework.`
  With no linked tasks, these read `Overturning records this answer.` and
  `Your answer overturns this decision.`
- **The note box**, "Add a note for the agent (optional)", hidden while
  _Something else_ is selected. The note is the outcome note of a confirm,
  or the note of an overturn to another option. The walkthrough allows an
  overturn to an option with a note, which ADR 0043 allows. This replaces
  the MMR-695 refinement's "The console leaves that out" for the
  walkthrough; the chips still leave it out.
- **Back**, an icon button, disabled on the first step.
- **The step's button**, the surface's one solid action. Its label follows
  the selected answer: "Confirm and continue", "Overturn and continue", or
  "Use my answer and continue". On the last decision, "continue" reads
  "review". It moves to the next step and writes nothing.

The note box and the _Something else_ box start one line tall, grow with
their text to four lines, then scroll. They do this with `field-sizing:
content` and a four-line maximum height, and a script sets the height where
the browser lacks `field-sizing`.

### Check and Send

- After the last decision comes the check step, "Check your answers". It
  lists each decision's question, its outcome ("Confirmed" or "Overturned")
  with the answer, the note, and its effect (`Nothing to redo` or
  `Redoes <ids>`), with a _Change_ link that returns to that step.
- A line under the list says what _Send_ does:
  `Sending records every answer and wakes the agent on <delivery> once if any answer overturns or the delivery is stopped.`
  (2026-12-16, MMR-756: the line names the stop, since a _Send_ of confirms
  wakes a stopped delivery.)
  A project's walkthrough says `Sending records every answer.`
- **Send N answers** writes them with `answerDecisions` ([ADR 0040](0040-outbound-integrations-and-host-secrets.md),
  MMR-703 refinement), in the set's order. N counts the decisions that still
  wait on the operator.
- While a blank _Something else_ waits, _Send_ is disabled and a muted line
  beside it says why:
  `Write your own answer to "<question>", or pick another answer, before sending.`
- **With one decision there is no check step.** The step's button commits
  directly and reads "Confirm and send", "Overturn and send", or "Send my
  answer".
- Nothing is written before _Send_. A write in flight disables _Send_, Back,
  _Change_, and Close, and _Send_ (or the one-decision commit) reads
  "Sending…" until it settles. Offline disables _Send_ and the one-decision
  commit. Moving between steps still works.
- _Continue_, _Review_, _Send_, _Change_, Back, and the rail entries ignore
  the second click of a double click. Answer rows also ignore it so a
  double click on _Change_ keeps the selected answer.

### After Send

The done screen replaces the steps. Its heading is "Answers sent" for a
delivery and "Answers recorded" for a project. Under it:

- What was recorded, and the tasks sent back for rework.
- Each refused or failed answer, with its question and the reason. A
  decision that is still provisional appears in the next opening, with its
  draft; one answered elsewhere does not.
- The next set waiting: the first decision in the review read's `queue`, the
  needs-you order across projects that the focus queue uses, whose set
  differs from this one. It reads
  `<delivery id> has N decisions for you`, or for a project's decisions
  without a delivery `<project key> has N decisions without a delivery`,
  with _Review them_, which opens that walkthrough. N counts that set's rows
  in the review read.
- A link back to the page the walkthrough opened on.

The wake state shows as the MMR-695 refinement shows it for every waking
function.

### Drafts

- Each decision's selected answer, its _Something else_ text, and its note
  are kept in the browser's local storage under the decision's id as they
  change, and are restored when the walkthrough opens again.
- A draft is removed when its answer is recorded. A refused or failed answer
  keeps its draft. A draft whose decision is no longer in the set when the
  walkthrough opens is removed.
- A draft never sends by itself; only _Send_ writes. ADR 0013's rule of no
  offline write queue holds.
- Storage that is missing or refuses a write is ignored: the walkthrough
  works without drafts.
- An opening starts at the first decision. The rail marks a decision answered
  once the operator moves past it in this opening, whatever its draft holds.

### Focus

- When a step, the check step, or the done screen shows, focus moves to its
  heading, which takes focus for this. It never lands on the step's button,
  _Send_, or the one-decision commit, so a key held down or pressed twice
  writes nothing.
- A _Send_ that fails shows its error as a toast, as the MMR-695
  refinement's refusals do, and returns focus to _Send_ or the one-decision
  commit once the write ends, when focus was lost with it.
- The answers are a native radio group: the arrow keys move the selection.
- The answer group's accessible name includes the decision's id. The step
  button's accessible name includes the id except while it writes, when
  its name is "Sending…".

### Phone and desktop

- At the `md` breakpoint and up, a rail beside the steps lists the set: an
  answered decision shows a check, its outcome, and its answer, and opens its
  step again; the current one is marked in attention violet; later ones are
  dimmed and disabled. The last entry is the check step, when there is one.
- Below `md`, a segmented bar under the header shows the progress, and the
  rail is hidden.
- Controls take the 44px phone touch target.
- Attention violet marks the agent's answer and its flag, and the current
  step; the "Agent recommends" flag is dim ink. "Confirmed" takes the `done`
  green and "Overturned" the `in_progress` amber, the hue of work sent back.

## Refinement (2026-11-18, MMR-704): opening the walkthrough

The MMR-703 refinement defines the decisions walkthrough and its address.
This refinement adds the links that open it, called entries here.
The MMR-695 chips stay on every decision row, so a quick confirm stays one
tap.

### The entries

An entry is a link that opens one set's walkthrough at its first decision,
the oldest one waiting, as the MMR-703 refinement orders a set.

- **In the Needs you popover and on the review page,** each project group
  shows its entries directly under the project heading, before the rows. It
  shows one entry for each delivery that has a provisional decision in the
  group, then one for the group's decisions that name no delivery. The
  delivery entries follow the needs-you order of each delivery's first
  decision row, and the no-delivery entry comes last. A group with no
  decision rows shows no entries. (2026-11-24, MMR-723: the popover retires,
  and with it these entries' place in it; on the Needs you page each set is
  a bundle card, as on Home's deck.)
- **On the delivery page,** the _Needs you_ section shows one entry above
  its decision rows when the delivery has a provisional decision.
- Copy, with N counting the set's decision rows in the read the surface
  shows:
  - a delivery in a project group: `Review N decisions on KEY-dN`, or
    `Review 1 decision on KEY-dN`;
  - no delivery in a project group: `Review N decisions without a
    delivery`, or `Review 1 decision without a delivery`;
  - on the delivery page: `Review N decisions`, or `Review 1 decision`.
- N counts the read, not the opening. A set of more than 100 decisions
  opens with its oldest 100, as the MMR-703 refinement caps an opening, and
  the rest wait for the next opening, where the entry counts them again.
  This is accepted: a set that large is rare.
- An entry targets `/p/KEY/dN?mode=decisions` for a delivery and
  `/p/KEY?mode=decisions` for decisions without a delivery.
- An entry is a text link in the attention hue, because the set is in the
  needs-you set. On a phone, it takes the 44px touch target. Activating an
  entry in the popover closes the popover, as every link in it does.
  (2026-11-24, MMR-723: the popover retires.)
- The focus queue, a work page's needs-you group, and the T3 wake gain no
  entry. A work page's delivery row links to the delivery page, which has
  one. The wake goes to the agent after the operator has answered, so it
  keeps the ids-only message of
  [ADR 0040](0040-outbound-integrations-and-host-secrets.md).

### Leaving a walkthrough an entry opened

This replaces the MMR-703 refinement's rule that Close "leaves the mode and
shows the page" for a walkthrough an entry opened. That rule still holds
for every other opening.

- An entry opens the walkthrough as a new history entry and marks that
  history entry as opened in-app, in its history state. The mark records
  the path of the page the entry was on, the opener. It survives a reload,
  as history state does.
- On a walkthrough so marked, Close goes back one history entry, so the
  page the entry was on shows again. When that page is the walkthrough's
  own page, this keeps MMR-703's rule that Back returns to the history entry
  before the walkthrough. A replace would leave two copies of the page in
  history, and the next Back would seem to do nothing.
- A walkthrough opened any other way carries no mark: by an address typed
  or followed from outside the console, or in a new tab. The done screen's
  link to the next set passes on the mark it found, as below. On a
  walkthrough without a mark, Close replaces the history entry with the
  page without the mode, as the console does today.
- The done screen's and the empty state's link back to the page the
  walkthrough opened on keep their label and target, the walkthrough's own
  page, for every opening. This revises the MMR-703 refinement, whose link
  pushes a new history entry:
  - on a marked walkthrough whose opener is the walkthrough's own page,
    the link goes back one history entry, as Close does;
  - otherwise the link replaces the walkthrough's history entry with the
    page without the mode.

  Either way, Back from that page returns to where the operator was before
  the walkthrough and does not reopen it. It meets no second copy of the
  page unless the operator typed the walkthrough's address while already on
  its page, an unmarked opening the console cannot tell apart from a deep
  link. That case keeps the MMR-703 behavior and is accepted.
- The done screen's link to the next set replaces the walkthrough's history
  entry with the next set's walkthrough, and carries the walkthrough's mark,
  with its opener, over to it, or no mark when it had none. This revises
  the MMR-703 refinement, whose link pushes. A chain of walkthroughs then
  holds one history entry and keeps the first one's opener, so leaving the
  last one never reopens an earlier one or meets a second copy of a page.
- Scroll is not restored. The console restores no scroll position on any
  navigation, and this refinement adds none.

### The done screen

This revises the MMR-703 refinement's link copy. The done screen's link to
the next set reads _Review them_, or _Review it_ when that set holds one
decision.

## Refinement (2026-11-18, MMR-705): an option's detail in the walkthrough

ADR 0043's MMR-705 refinement lets an agent give an option a detail. The
walkthrough shows it. No other surface does.

- A detail sits under its option's text in the answers group, in a smaller,
  dim type. Its line breaks show.
- The detail stays out of the radio's accessible name. The whole row stays
  one label, so tapping anywhere on it, the detail included, selects its
  option, as a row without a detail does. The radio takes its name from the
  option's text and flags alone (`aria-labelledby`), and the detail is tied
  to it with `aria-describedby`, so a screen reader reads the detail after
  the name. A radio without a detail has no `aria-describedby`.
- A flag beside an option reads after a comma in the radio's name:
  "Remove, Agent recommends". This corrects the MMR-703 walkthrough, whose
  name ran the option's text into its flag, and applies to every option,
  with or without a detail.
- A detail clamps to two lines below the `md` breakpoint and to three at
  `md` and up, ending in an ellipsis. The selected answer's detail shows in
  full, so the operator reads all of what they pick. Moving the selection
  reflows the rows. This is accepted, because selecting writes nothing and
  the operator can read any detail by selecting it.
- An option without a detail reads as it did before this refinement,
  apart from the comma before its flag.
- The briefing line that names the taken and recommended options, the rail,
  the check step, the done screen, and the decision rows and chips show no
  details.

## Refinement (2026-11-19, MMR-714): focus after leaving the walkthrough

The MMR-704 refinement's Close, and its link back when that goes back,
return to the opener by going back one history entry. When the opener is
another page, that page renders anew, so the element that had focus is gone
and focus fell to the document. This refinement places it.

- The mark also names the control that takes focus back. For an entry on a
  page, that is the entry itself, named by its set: a delivery, or a
  project's decisions without a delivery. Every entry in the _Needs you_
  popover or sheet names the _Needs you_ alert instead, because the popover
  is closed by the time the walkthrough closes. The done screen's link to
  the next set carries the name over with the opener. (2026-11-24, MMR-723:
  the popover and sheet retire, and the alert is no longer a return target;
  a bundle card's button on the Needs you page is, named by its set.)
- When Close or the link back goes back one history entry, focus lands on
  the named control once the opener page shows. When the back lands on any
  other page, because Forward cut it short or the history before the
  walkthrough is not the opener, focus does not move, and the request is
  dropped.
- When the named control is gone, focus lands on the page's main region,
  made focusable if the page has not marked it so, as the skip link does.
  The entry is gone when the operator answered its whole set. The alert is
  gone when nothing needs the operator any more. A mark written before
  this refinement names no control, so focus lands on the main region.
- The walkthrough's dialog keeps its own focus return, which goes back to
  the element that had focus before it opened while that element is still
  on the page. On the walkthrough's own page that is the same entry, so the
  browser's own Back returns focus there as before. Back leaves no focus
  request, so it never moves focus to the main region.
- A walkthrough without a mark is unchanged: Close replaces its history
  entry and leaves focus to the dialog.

## Refinement (2026-11-19, MMR-734): one shape for a yes-or-no ask

A yes-or-no ask uses `ConfirmCard` (`components/ui/confirm-card.tsx`): a
title, a sentence or two on what the choice means, an optional answer line, and
a confirm beside its way out, the way out first.

- **Two surfaces.** `bare` is the body of a Sheet, Dialog, or Popover, whose
  title component names the dialog. `card` stands on a page as a region named
  by its title. A confirm of an action stays a modal dialog, as above, so it
  uses `bare`. `card` is only for a suggestion the page offers, such as the
  review page's notifications card, never for confirming a destructive
  action.
- **Buttons.** The confirm defaults to the solid action and the way out to an
  outline. A destructive confirm passes the destructive outline. A card on a
  page that already has its one solid button passes an outline confirm.
- **The answer line** is bright ink at medium weight, in a polite live region.
  It never takes the attention violet, which stays with the needs-you set.
- **Density** follows the surface: `default` on a card, `sm` in a sheet or
  dialog footer.

The push key reset sheet uses it. Moving the stop-run dialog and the inline
Unpair confirm onto it waits on a set of input patterns chosen by the kind of
input (MMR-736).

## Refinement (2026-11-20, MMR-736): patterns chosen by the kind of input

Features build from a fixed set of patterns over UI SDK primitives
([ADR 0046](0046-console-primitives-on-ui-sdk.md)). A new ask picks its
pattern by the kind of input it needs. A shape that no pattern provides is
added here first. The console readability phase (MMR-717) rebuilds the
console's feeds and record pages on these patterns. The inventory attached to
MMR-736 maps each of the console's asks to the task that moves it. The
mapping of every existing ask to its pattern is below, under _What this
replaces_.

### Surfaces

What a surface holds decides which one is used:

- **Dialog**: a question, modal. It is centred at every width. The one
  exception is the Walkthrough, a Dialog that covers the whole console at
  every width, as the MMR-703 refinement set out.
- **Sheet**: content or a form. It is UI SDK's Drawer: below `md`, a sheet
  from the bottom (full screen for a form); from `md` up, a panel from the
  right, 440px for content and 640px for a form. A Sheet is modal, with one
  exception (2026-11-22, MMR-720): the preview panel is non-modal from `md`
  up, a Drawer with `modal={false}` and no scrim, and modal below `md`.
  (2026-12-03, MMR-873: no longer an exception. The preview panel is a modal
  520 drawer over its own scrim from `md` up, so every Sheet is modal.)
- **Popup**: a short list anchored to its button, either a menu or a
  picker's results.
- **Navigation drawer** (2026-11-28, MMR-799): the sidebar below `lg`. It is
  UI SDK's Drawer from the left, modal, over the scrim. The MMR-799
  refinement holds its rules.

An **Action menu** opens in a Sheet below `md` (rows 44px tall, ending in a
Cancel row) and as an anchored menu from `md` up. The pattern makes that
switch, so no feature builds both shapes. A feature whose trigger changes
shape with the width, such as a row that is a full-width button on a phone,
switches it at the same `md`. An action that ends or removes something wears
the MMR-635 red hairline in both shapes. A plain action row that cannot
run is `aria-disabled` in both shapes, never natively disabled: it stays
focusable (a Tab stop in the sheet, an arrow-key stop in the anchored
menu), announces disabled, and does nothing when pressed, and a row that
turns unavailable while focused, as when the browser goes offline, keeps
the focus (2026-12-18, MMR-853). When the row that holds the menu
leaves, at once or after a refetch, focus moves on by the console's one
rule for a control that leaves, below.

**When the control holding focus leaves** (2026-12-18, MMR-788; replaces
the open design pass that MMR-767 left beside the MMR-474 row handoff).
When a control that holds focus, or an overlay opened from it, leaves the
page, at once or after a refetch, and focus would fall to the page body,
focus lands on the first of these that is still on the page and can take
focus. A control whose own action disabled it in flight, so that focus
fell to the page body while its row was still there, counts as holding
focus when the row then leaves.

1. The place the caller names (`finalFocus`), while its target is still
   connected and focusable. A landing a surface's own rule sets is such a
   place: the delivery page's title after a verb (Driving a delivery), a
   walkthrough screen's heading (MMR-703), the walkthrough's return
   (MMR-714), and `<main>` where ADR 0045 sets it (a gone browser's
   switches, the notifications suggestion card). A named target that has
   gone gives way to the steps below; a caller adds no fallback of its own.
2. Inside a list of rows, the first row after the one that left that can
   take focus: its first enabled action, else its first link, as the
   MMR-474 handoff did. A decision row takes focus on the row itself, never
   on a chip (the MMR-695 refinement's Answering a decision). A row with
   neither, such as this browser's own row, is passed over.
3. The list's heading, made focusable for it, when no following row can
   take focus.
4. Outside a list, or once the list itself has gone, the next control Tab
   would have reached from the control that left (MMR-767).
5. The page's `<main>`.

Focus the operator has moved elsewhere stays where it is. One shared hook
carries the rule (`useLeaveFocus` in `components/patterns`); the Action
menu uses it for its trigger and content, and a feature whose own control
can leave uses it directly. A list opts in by marking the element that
holds its heading and rows, and its rows by their ids. The feed deck
(Where focus goes, MMR-721 refinement), the Needs you page's list (MMR-723
refinement), and the desktop Tasks and Seeds tables (ADR 0050) are this
rule's feed and table forms: they keep their
own mechanisms, and land on a card's target or a row's title instead of
an action, so a key held down writes nothing.

### The patterns

| Pattern | For | Surface | Primitives |
| --- | --- | --- | --- |
| Destructive confirm | an action that ends or removes something and cannot be undone | Dialog | Alert Dialog, with `ConfirmCard`'s `bare` body |
| Reason | an action that takes words before it runs: optional, or required; one commit, or two where a dialog offers two answers | Dialog | Dialog, Field, Textarea |
| Choice | one or several values from a fixed set | inline | Segmented Control, Radio, Select, Checkbox, Switch |
| Record picker | a record found by search | Popup; a Dialog for the jump palette | Combobox, Listbox, Command |
| Form sheet | creating or editing a record, with several fields | Sheet | Drawer, Field, Input, Textarea, Token Input, with Choice and Record picker |
| Content sheet | a record's or a row's content and settings that apply as they change, closed by Done or the caller's own actions | Sheet, 440 from `md` up | Drawer |
| Preview panel | a feed card's key facts, its one action, and Open, opened by the card's tap (MMR-720) | Sheet, 440 from `md` up and non-modal there; a modal bottom sheet below `md` (2026-12-03, MMR-873: a modal 520 drawer over its own scrim from `md` up, and a task's preview shows more of its record) | Drawer |
| Inspector | a desktop table row's preview read beside the list while the list stays live: rows switch it, Escape, Close or its toggle put it away and keep the selection (2026-12-13, [ADR 0050](0050-desktop-task-list-width.md), MMR-972); a lifecycle or hold write from it that removes its task from the live table moves the selection to the next live row (MMR-976) | a panel beside the list from 44.5rem of list, an undimmed overlay at its right edge below; desktop Tasks from 768 and desktop Seeds from 1024 (MMR-978), the phone, and desktop Seeds from 768 to 1023, keep the Preview panel | none: the Preview panel's content in a plain `<aside>` |
| Composer | text added in place, such as an annotation | inline | Textarea |
| Action menu | a list of actions, including a record's More | Popup, or a Sheet below `md` | Menu, Drawer, Separator, Radio |
| Suggestion | a one-time offer on a page | card | `ConfirmCard`'s `card` surface |
| Notice | an outcome whose ask has closed, optionally with Undo or Retry, and one second action; or a standing state | Toast; a banner for a standing state | Toast |
| Walkthrough | a guided series of answers | Dialog, whole console | Dialog, Radio, Textarea |
| Navigation drawer | the sidebar below `lg`, opened by the top bar's menu button (MMR-799) | Navigation drawer | Drawer |

Plain parts in `components/ui` that wrap no UI SDK behavior (`ActionButton`,
`IconButton`, `Badge`, `Card`, the icons, `Skeleton`, and the state parts
`StateMark`, `StatusMark`, `StateSegment`, `StatusWord`, `StatusBadge`, and `StateBadge`, MMR-747 and MMR-940) are no
pattern.
Features use them directly, for a one-tap action such as _Approve_, _Turn on_,
or _Resume_.

### When an action asks first

The first rule that fits decides:

1. **A setting the same control turns back is a Choice.** It applies at once
   and asks nothing. A notification kind's Switch is one.
2. **An answer chip that names exactly what it commits is its own confirm.**
   A decision's _Confirm N_ and _Take M_ chips stay one tap, with the MMR-695
   refinement's focus rules. They are `ActionButton` chips, not a Choice.
3. **An action that takes words asks through Reason**, and Reason is its
   confirm. Parking, blocking, abandoning, returning, and pausing or
   abandoning a delivery use it.
4. **An action the operator can undo runs at once** and offers its undo:
   Undo in a Notice, as archiving a project does, or the reverse action in
   the same place, as Turn off offers Turn on (ADR 0045's MMR-711
   refinement).
5. **An action that ends or removes something and cannot be undone asks
   through Destructive confirm.** Stopping an agent run, unpairing a device,
   denying a pairing request, resetting the push key, and removing another
   browser are such actions. Denying a pairing request and removing another
   browser gain this confirm here. The MMR-635 red hairline stays on each
   control and on the confirm's commit.
6. **Anything else runs at once.**

No confirm expands in place, as the MMR-635 refinement already required. The
inline Unpair swap on Settings › Devices moves to Destructive confirm.

### Forms

- **One form for each kind of record**, used to create and to edit, always in
  the Form sheet. The kinds are task, phase, and initiative (one form);
  seed; project; and a T3 launch. A Dialog never holds a form of several
  fields. Reason's one field is not a form.
- **Seed capture is the seed form in the Form sheet.** It keeps the `s`
  hotkey and Enter to file.
- **A container's Direction is a field of its form**, not a dialog of its own.

### Choice

- **Segmented Control** holds a few one-word options that fit on one row,
  such as a task's size and priority, a seed's kind, and the theme.
- **Radio** holds options that need a label of more than a word.
- **Select** holds a longer fixed list, such as T3's models.
- **Checkbox** holds several independent values.
- **Switch** holds a setting that applies as soon as it changes.
- **A record is never a Choice.** A project or a parent is picked with the
  Record picker.
- **An Action menu may hold one Choice**, such as the theme in the top bar's
  _More_, shown as a group of menu radio items. Choosing it keeps the menu
  open, as the update action does (ADR 0013's MMR-715 refinement).

### Outcomes

An outcome shows where its ask was while that ask is still on screen:
`ConfirmCard`'s answer line, the sentence under the Notifications control
(ADR 0045's MMR-711 refinement), or a row's own result. An outcome whose ask
has closed is a Notice. A refusal that the MMR-695 refinement sends to a toast
stays a toast.

### Feed blocks

These building blocks of the readability phase (MMR-717) build on primitives:

- The preview panel, the Form sheet, and the filter sheet use Drawer.
- The day fold uses Collapsible.
- The record header's tabs use Tabs.
- The sidebar is a left Drawer below 1024 (`DESKTOP` in `routes/shell.tsx`), on a phone and on a narrow desktop alike (MMR-720): the Navigation drawer pattern (MMR-799).
- The phone Needs you deck uses `SwipeTrack`, a primitive over UI SDK's
  `bindDrag`, because Carousel did not fit (MMR-721 refinement, Considered
  and rejected).

The card, row group, section head, quiet line, and Shipped summary are plain
markup over the tokens and need no headless part.

### What this replaces

Each existing ask's pattern:

| Ask | Pattern |
| --- | --- |
| Stop run dialog | Destructive confirm |
| Reason dialog (node verbs, seed reject, resolve, and park, delivery pause and abandon) | Reason |
| Decision note dialog (MMR-695's _Confirm with note_ and _Answer with note_) | Reason, with two commits |
| Move dialog | The Parent field of the task form, a Record picker |
| Grooming dialog, set mode | Grooming in the task edit sheet, three segments; a note only with Needs answers, as its required Open questions (MMR-731) |
| Grooming dialog, answer mode | Reason, required (2026-12-09, MMR-958: the Walkthrough, as the question walkthrough) |
| _Direction_ dialog | A field of the container's form |
| Seed capture dialog | The seed form in the Form sheet |
| T3 launch dialog | The T3 launch form in the Form sheet |
| Push key reset sheet | Destructive confirm |
| Inline Unpair confirm | Destructive confirm |
| Another browser's sheet and menu | Action menu |
| Jump palette | Record picker in a Dialog |
| Project picker, Home picker, depends-on field | Record picker |
| Task and seed edit forms, authoring sheet, promote sheet, new project and project settings sheets | Form sheet, one form per kind |
| Top-bar _More_ and T3's launch menu | Action menu |
| Toasts (Sonner) and the update and offline banners | Notice |

It also changes these accepted passages:

- **The MMR-734 refinement's surfaces.** `ConfirmCard`'s `bare` surface is now
  the body of Destructive confirm, so the push key reset leaves its sheet.
  The `card` surface is the Suggestion pattern alone.
- **The MMR-635 refinement's list.** _Deny_ on `/pair` and _Remove this
  browser_ now ask through Destructive confirm, and _Remove this browser_'s
  sheet and menu are the Action menu pattern.
- **The MMR-703 refinement's "The answers are a native radio group".** They
  are UI SDK's Radio, which keeps the arrow keys moving the selection.
- **ADR 0038's inline Unpair confirm.** _Unpair_ on the devices page now asks
  through Destructive confirm, and _Deny_ on `/pair` gains one.
- **The MMR-492 _Needs you_ popover and phone sheet** stay until the Needs you
  page (MMR-723) replaces them. They take no new pattern.

## Refinement (2026-11-20, MMR-712): the Switch of the Choice pattern

The Notifications page's kinds (ADR 0045's MMR-712 refinement) are the first
Switch of the MMR-736 refinement's Choice pattern: a setting that applies as
soon as it changes and asks nothing. This refinement adds how the Switch
looks and behaves while it saves.

- **The row.** The setting's name is the row's text, and a `<label>` wraps it
  and the switch, so the name labels the switch and a tap on the text flips
  it. The row is at least 44 pixels tall on a phone.
- **The switch** is 40 by 24 pixels: accent when on, and faint ink when off,
  at least 3:1 against the card in both themes.
- **While it saves,** the switch shows its new position and is disabled. A
  failure returns it to the saved position and says why in a polite line
  under its group.
- **The primitive.** The Switch is UI SDK's, styled in `components/ui/switch.tsx`
  (ADR 0046), and the notification kinds use it.
- **Not for an action.** A choice whose outcome is not known until a prompt or
  a call answers stays a button that names the action, as Turn on does (ADR
  0045's MMR-711 and MMR-736 refinements).

## Refinement (2026-11-21, MMR-743): a form's choices, the Content sheet, and the switcher

The Form sheet (MMR-743) settles three questions the MMR-626 and MMR-736
refinements left open, and records one exception (Workspace); the project
switcher's, recorded here too, has since closed.

- **A form's Segmented Control selects with the accent.** A selected segment
  is the `accent/12` wash with a 1px `accent` inset ring (§1 and DESIGN.md,
  Color roles), as the seed form's Kind and Launch in T3's options draw.
  This replaces the MMR-626 refinement's neutral selected pill for a form,
  and its test clause for the seed capture: the seed form's test fails if a
  selected kind carries a `status-` class or loses the accent wash. The
  authoring sheet's priority pills kept the neutral `line` fill until MMR-795
  moved them onto the MMR-731 edit sheet's Segmented Control.
- **Workspace stays a Segmented Control.** Launch in T3's Workspace offers
  "Project checkout" and "New worktree", labels longer than a word, which the
  MMR-736 refinement's Choice gives to a Radio. It stays a Segmented Control,
  as in the source mock: its two options fit one row at every width, and it
  sits under Advanced among other one-row choices. A third option, or a label
  that wraps, moves it to a Radio.
- **The Content sheet is a pattern.** A Sheet that holds content rather
  than a form, 440 wide from `md` up and from the bottom below it, takes the
  row added to the patterns table above. It shows a record's or a row's
  content and settings that apply as they change, so it asks nothing; one
  Done closes it unless the caller gives its own footer actions, and its
  title may set a key in mono. Another browser's notification kinds are the
  first: their switches are hairline-separated rows on the sheet, since a
  group is never a card inside a sheet. Its sides keep the Form sheet's
  padding, 20 on a phone and 32 from `md` up.
- **The project switcher** held its own listbox and keyboard model inside
  the Record picker's popup until the MMR-800 refinement put it on Combobox
  and Listbox like every other Record picker.

## Refinement (2026-11-22, MMR-718): readable type, and the status word in bright ink

Measured on a phone on 2026-11-18: meta lines and IDs at 11.5px and
timestamps at 10.5px, all in `ink-faint`, which measured 3.4:1 on the dark
page (`well-900`) and 2.6:1 on the light one, below AA's 4.5:1. Row titles
were 14px at regular weight, the same as body text, so a feed's titles did
not lead. Status words carried their hue as text, so the grey statuses were
the hardest to read: `parked` measures 2.5:1 and `abandoned` 1.8:1 against a
dark card (`well-850`), and `abandoned` 3.9:1 on a light one, in a 10.5px
uppercase pill, and lower still on the 12% wash the pill sat on.

- **Nothing that carries information is under 12px.** `text-tag` and
  `text-micro` rise to 12px. `text-mono-id` rises to 12.5px, for an ID that
  stands alone in a row's ID column, half a step under the meta line so it
  does not compete with the title beside it. An ID that shares a line with
  sans text, a meta line or a header's status line, takes that line's 13px,
  as DESIGN.md's mono rule says. Decoration (a grip, a separator dot) is
  exempt.
- **Text that carries information is `ink-dim` or brighter.** `ink-faint`
  and `ink-ghost` draw only what carries no information: a control's edge, an
  off switch, a grip, a separator, a disabled glyph. This ends DESIGN.md's
  standing exemption for the authoring sheet's and pairing's `ink-ghost`
  placeholders: they draw in `ink-dim`, as a search box's does.
- **Demotion stops at `ink-dim`.** §7's demotion still drops ink: a demoted
  row's title (a done, abandoned, or going-cold row) draws in `ink-dim`, the
  demoted ink MMR-619 names, and no text drops below it. A status word never
  drops an ink tier; the offline page's filter (§7) is a separate demotion.
- **Titles lead.** A row or card title in a feed is 16px at weight 500 in
  `ink-bright` (`text-title`), at every width; it replaces the phone-only
  15px `text-card-mobile`. Its meta line is 13px `ink-dim` (`text-meta`).
- **The microlabel stays the one all-caps idiom (§6), at 12px.** It is
  600-weight, tracked 0.1em (from 0.13em, which spread a 12px word too far),
  and `ink-dim` or brighter. Whether feed sections keep it is MMR-719's
  section head.
- **A status word is bright; only its dot carries the hue.** A status reads
  as its dot in the status hue followed by its display label (In progress,
  not `in_progress`) in `ink-bright`, semibold, 13px, with no wash and no
  ring. On a record
  header the status leads the line, then a hairline, then the record's ID
  and type in `ink-dim`. This narrows §1's "tinted chips" and §3's "chips"
  for status: dots, card borders, and bar segments keep the hue, and a
  status no longer renders as a tinted chip. The MMR-438 refinement's red
  for an external block, and every later hue on a status word, sit on the
  dot. Every status word then measures 13.6:1 or better on every well in
  both themes, `parked` and `abandoned` included.
- **Words beside a status follow it.** A seed's lane reads the same way: a
  dot in the lane's hue, then its word in bright semibold ink, leading the
  seed's header line; the seeds list's lane group headers draw in dim ink,
  as the tasks list's status groups do. A held task's callout keeps its hued wash and edge,
  and its label reads in `ink-bright`. A delivery's lifecycle and hold words
  and an artifact's frozen mark are not status words (MMR-680), so they keep
  their ink chips and their place on the line.
- **Considered and rejected.** Brightening `ink-faint` until it passes 4.5:1:
  one token change, but `ink-faint` would become a second `ink-dim`, and
  every control edge and grip that uses it would brighten with it. Keeping
  the tinted pill with a bright word: the wash still carries the hue, so the
  word and its ground disagree. Sentence-case section headings in place of
  the microlabel: a better read in the mocks, but they belong to MMR-719's
  section head, so they wait for it.
- `packages/host/src/test/readable-type.test.tsx` fails if a `--text-*`
  token under the floor returns, in any unit; if a styles.css rule sets a
  `font-size` or `font` shorthand under 12px, applies faint text or an
  undersized size, or sets faint ink as a text colour; and if a console
  source draws faint text outside its listed decoration uses (as the
  utility, the `text-(--…)`, `text-[var(…)]`, or `[color:var(…)]` form, an
  inline style, or a Typography text variable) or a literal size under 12px
  (in a `text-[…]` utility, a `[font-size:…]` property, or an inline style;
  in px, rem, em, pt, a keyword, or an unreadable `calc()`). An em size is
  read against the 13px meta base, so a relative size inside a smaller
  parent needs a `max()` floor, as the Markdown body's do. Its
  status-word cases fail if the shared status word part (`StatusWord`, which
  `StatusBadge` and the lane badge use) takes a status hue, and the work,
  seed, artifact, and delivery page tests each check that the word they
  render is that bright part.

## Refinement (2026-11-22, MMR-719): the feed blocks

The readability phase (MMR-717, design of record in artifact MMR-a420)
rebuilds the console's feeds from shared blocks. This refinement records six
of them: the section head, the card, the row group, the day fold, the
Shipped summary, and the quiet line and quiet sentence. The Needs you deck
(MMR-721) and the preview panel (MMR-720) are recorded by their own tasks.
The six live together in `components/patterns/feed`, so a page assembles
them rather than drawing its own. Like the other patterns, they import
primitives only, and a feature hands them its own parts (a status badge, a
chip) through slots. The operator picked their form from the third round of
mocks, after blind design review of each round (MMR-719: chips on their own
row, and 15px heads). `packages/host/DESIGN.md` holds their numbers.

The blocks change no page by themselves. The task that rebuilds a page
decides which blocks it takes (Home in MMR-722, the Needs you page in
MMR-723, list pages in MMR-724, scoped pages in MMR-727), and until then
ADR 0013's section rules (Shipped as rows grouped by day among them) and the
needs-you rows of the MMR-694 and MMR-695 refinements stand. A decision's
row keeps its answer chips: the feed card's one-button limit binds feed
cards, not those rows or the focus queue's card.

- **A feed section's head is a sentence-case heading, not the microlabel.**
  It reads as the section's name in 15px/600 `ink-bright`, followed by its
  count in 13px `ink-dim` inside the same heading, and ends in an optional
  _See all_ link at the right. Its row is 44px tall on a phone, with or
  without the link, so every section starts at the same distance from its
  head. This narrows §6: the microlabel stays the one all-caps idiom, for
  column and lane captions, and no longer captions a feed section. The
  MMR-718 refinement left that choice to this block.
- **A feed card is one target, with at most one button stacked over it.** It reads
  top down: a status line, the title (16px/500, `text-title`), an optional
  detail line (13px `ink-dim`, two lines at most), an optional chip row, and
  an optional button. The status line leads with what the item is and the
  record's ID, and keeps the age
  at its right end on the first line. Each part of the line moves to the
  next line whole. A status's dot and word never part (status words are a
  closed set of short words); a long name after them, such as a project's,
  wraps rather than run past the card. A task's card leads with its status badge. A card that stands for
  a set of provisional decisions (one delivery's, or a project's decisions
  without a delivery, as the phase design bundles them) leads with the word
  _Decisions_ after an attention dot, set as a status word is (13px,
  semibold, `ink-bright`); it names a set, not a delivery's lifecycle, so
  MMR-680's ink chips do not apply to it. (2026-11-23, MMR-721: a stopped
  delivery's card leads with _Stopped_ after an attention dot, set the same
  way. 2026-11-23, MMR-752: in the Needs you deck, a task that needs answers
  leads with _Question_ after an attention dot, set the same way.) Which ID such a card shows and
  where its preview's Open leads are settled by the MMR-721 refinement below. Chips (size, grooming, stale) sit in their own row under the title,
  never on the status line, so a long title never leaves a chip alone on a
  line. The whole card is one stretched target whose accessible description
  is its status line and chip row. Its one button is stacked over that
  target as a separate target, so a tap beside the button still reaches the
  card. (2026-12-13, MMR-977: on desktop Work, a Needs you card that
  carries its task's agent run adds the run's Stop after its button, 8
  apart, as [ADR 0050](0050-desktop-task-list-width.md)'s MMR-977
  refinement records; every other card keeps one button.) The stretched
  target was a link to the record's page until MMR-720
  made it a button that opens the card's preview (the MMR-720 refinement
  below); the preview's Open reaches the record's page. (2026-12-03,
  MMR-873: from 768 up, on every device, the status line's ID is a link to
  where Open leads.)
  A going-cold card's title is demoted to `ink-dim` (§7, MMR-718).
- **A row group is a list of doors.** Each row is one link, at least 44px
  tall on a phone and 36px on desktop: an optional key in a mono column of
  fixed minimum width, a name (16px/500, two lines at most), and a count.
  A row whose count is zero is left out. When the group is capped, its last
  row is a link of the same shape ("5 more projects") that opens the list
  page with a filter set (principles 2 and 6 of MMR-a420). (2026-11-23,
  MMR-722: a row with no destination is a plain row, and a group may stand
  framed; see the MMR-722 refinement below.)
- **A day fold is a disclosure built on Collapsible.** Its trigger is a row
  44px tall on a phone and 36px on desktop: a chevron that points right when
  closed and down when open, the day in 14px/500 sans `ink`, and the
  day's count. It opens and closes at once, without the primitive's height
  animation or chevron turn, within §8's motion budget. Days run newest
  first, as do the rows within a day, and only the latest day starts open. Inside it, finished work is rows, each a link: the
  status dot, the title demoted to `ink-dim` (§7, MMR-718), and the time in
  mono. An abandoned row adds a second line with its status word in bright
  ink and its reason, and every row's status is in its accessible text. A
  day with more rows than its cap (the caller's to set) ends in a _Show N
  more_ button that reveals the rest in place and moves focus to the first
  revealed row. (2026-11-24, MMR-761: a row that holds focus stays shown when
  a refetch pushes it past the cap, until focus leaves the day's rows and its
  _Show N more_ or a refetch drops the row.) (2026-11-24, MMR-779: below `md` a finished title takes up to
  two lines; from `md` up it keeps one.)
- **The Shipped summary is a seven-day column chart, then a row group.**
  Each day is one column, with its count above the bar and its short name
  below, and all columns share one baseline. Any day above zero draws at
  least 4px, so a smaller day never draws taller than a larger one. Bars
  draw in the `done` hue, as §1 keeps hues on bar segments. Today's bar is partial, so it is outlined in
  the `done` hue over a weaker fill and labelled "so far". The chart's
  accessible name lists every day's count. Counts past 999 are shortened on
  screen to four characters (1.2k, 12k, 1.2M, 1B), so on a 320px phone a
  label stays within its column and the gaps beside it and never touches a
  neighbour, and stay exact in the accessible name. A row group of
  counts one level down follows the chart.
- **Quiet states are plain sentences.** A quiet line replaces one empty
  section with a sentence ("Nothing needs you."). A quiet sentence replaces
  the rest of a page's empty sections with one sentence. Both are body text
  in `ink`, with no frame: a card reads as something to tap, and a quiet
  state offers nothing to tap. This departs from MMR-a420's block table,
  which offered "one card" for the quiet sentence.
- **Considered and rejected.**
  - Chips on the status line: it kept a card a line shorter, but at 320px
    the chips wrapped and pushed the line to two rows.
  - Keeping the microlabel for section heads: at 12px `ink-dim` it was the
    faintest text in the section it headed.
  - A 16px/600 head: on a scoped page it sat one pixel under the 17px/600
    record title above it.
  - A list chart of horizontal bars: it took 180px against the columns'
    110px.
  - A framed quiet card: it read as tappable.
- `packages/host/src/test/feed-blocks.test.tsx` checks each block's
  behavior: the head's count and link; the card's single link
  and separate button, and its description; the row group's door; the fold's
  disclosure, focus after _Show N more_, and only the latest day open; and
  the chart's accessible name, shortened counts, and partial day. The
  readable-type guard covers their type and ink; sizes and wrapping are
  checked in a real browser, as jsdom has no layout.

## Refinement (2026-11-22, MMR-720): the preview panel

Tapping a feed card opens its preview (principle 4 of MMR-a420). The
**preview panel** is a pattern in `components/patterns/feed`, built on Drawer
beside the MMR-719 blocks. On a phone it shows as a bottom sheet, and on
desktop as a panel from the right. A feature hands it the record's facts, the
card's action, and Open through slots, so the pattern reads no data of its
own. The operator picked its form from the third round of mocks, after blind
design review of each round (MMR-720). `packages/host/DESIGN.md` holds its
numbers, under Feed blocks.

The preview panel changes no page by itself: `/kit` shows it with sample
data, and each page task from MMR-722 on passes the facts its feed already
has. It keeps no URL state. Back does not close it, no link opens it, and
Open navigates to the record's page.

- **A preview offers no action the card does not.** It shows the card's status
  line and title, the facts that matter, the card's one action, and Open
  (MMR-a420's principle 4). It adds no third action, and it does not show the record's
  full description: Open reaches the record's page for the rest.
  (2026-12-03, MMR-873: a task's preview now shows its latest note, earlier
  updates, summary, and the description's first paragraph, with the rest in
  place; it still adds no action. See the MMR-873 refinement below.)
- **On desktop the panel is non-modal.** A 440 panel slides in from the
  right, starting at the top bar's measured bottom (`--top-bar-height`), so
  the bar's Needs you alert and More stay in reach. It is a Drawer with
  `modal={false}`: unlike the Content sheet, it draws no scrim and leaves the
  feed usable, because the feed stays live beside it and clicking another
  card switches the preview to that card. A non-modal Drawer closes on an
  outside press only with `closeOnOutsidePress`, so the click rules below
  are the pattern's to apply. This is the one non-modal Sheet (the Sheet
  surface and the patterns table above). On a switch the selected card's
  ring moves, the panel's content changes in place at once, and its body
  scrolls back to the top. (2026-12-03, MMR-873: no longer. From `md` up the
  preview is a modal 520 drawer over its own scrim, and a press outside it
  only closes it; nothing switches.)
- **The card's tap is a button that opens the preview.** The stretched
  target that MMR-719 made a link becomes a button with
  `aria-haspopup="dialog"`, because a tap no longer navigates. Open in the
  preview panel is the link to the record's page.
- **Focus moves to the panel, but on desktop no trap holds it there.**
  Opening or switching moves focus to the panel's title, so a screen reader
  announces the record. The title shows a ring only for keyboard focus
  (`:focus-visible`). Close follows the title in tab order. Shift+Tab from the title goes back
  to the selected card,
  and Tab from the panel's last button goes on to the control after the
  selected card's stretched target: its own button when it has one, else the
  next card. Escape closes the topmost layer first: an open menu, the jump palette, or
  the sidebar drawer before the panel, and the panel from the panel or the
  feed. Closing
  returns focus to the card that opened the latest preview: a switch makes
  the newly clicked card the opener. On a phone the bottom sheet sits over a
  scrim, so it is a modal Drawer like any other sheet and holds focus until
  it closes. When the card's action leaves the panel for another surface, as
  a bundle's walkthrough does, the panel closes and that surface's opener is
  the selected card's own button, so focus returns there as the MMR-714
  refinement describes. (2026-12-03, MMR-873: on desktop too the drawer is
  modal and holds focus until it closes; the handoff to the card's own button
  stands.)
- **What a click does while the panel is open.** Clicking the selected card
  closes the panel. Clicking another card switches it, but clicking that
  card's button runs the button's action. See all, a sidebar link, or
  a top-bar control that navigates closes the panel as it navigates. Clicking empty feed space closes it.
  (2026-12-03, MMR-873: no longer. A press anywhere outside the drawer
  closes it and does nothing else; a press on a notice is not outside it.)
- **The desktop layout makes room for the panel in three ranges.** The
  console's sidebar sits beside the page from 1024 (`DESKTOP` in
  `routes/shell.tsx`) and is a drawer below it.
  - From 768 to 1023 there is no sidebar column. The panel sits beside the
    feed, and the feed's columns follow the container rule below.
  - From 1024 to 1599 the 256 sidebar yields while the panel is open: it
    slides out with the panel and comes back when the panel closes. At 1280,
    keeping the sidebar would leave the feed 584 beside the panel, one
    column; without it the feed has 840, two columns.
  - From 1600 up the sidebar stays, and the feed column re-centres 220 to
    the left, half the panel's width, in step with the panel's slide, and
    moves back as the panel closes.

  (2026-12-03, MMR-873: no longer. The drawer lies over the page, and
  opening it moves neither the sidebar nor the column.)
- **A feed's columns follow its own width, not the viewport's.** From `md`
  up, a card grid shows two columns only when two cards of 300 or more fit:
  612 of grid, or 652 of room with the column's 20 gutters. This changes the
  MMR-719 refinement's card grid, which turned two columns at `md`:
  `CardGrid`'s `md:grid-cols-2` becomes a container query. A closed feed
  keeps two columns at every desktop width, since 768 without a sidebar
  column and 1024 beside it both leave a 728 grid. An open feed is one
  column from 768 to 1091 and two from 1092. At 1024 the `md` rule would
  have drawn two cards of 266 beside the panel. (2026-12-03, MMR-873: the
  container rule stays, but the open drawer no longer narrows the feed, so
  a feed keeps its columns while it is open.)
  (2026-12-12, [ADR 0050](0050-desktop-task-list-width.md): desktop Tasks adds a third column at 924 of grid.
  2026-12-13, MMR-971: from 768 desktop Tasks is a table instead of a card grid.)
- **The selected card stays in view.** A reflow on open, switch, or close can
  move the selected card, as when two columns become one. After any such
  reflow, the selected card scrolls into view, at once rather than smoothly. The feed and the panel scroll
  separately. (2026-12-03, MMR-873: no longer; opening the drawer causes no
  reflow.)
- **The footer is Open, then the card's action.** Open is always an outline,
  and it stands alone when the card has no button. The card's action follows
  it as the panel's one solid button, even where the card draws that action
  as an outline (a task's Answer). The panel is its own surface, so its
  solid action may stand beside a feed that shows its own one solid button.
- **The body opens with the reason the item is here.** Under the header's
  status line and title, the body opens with the reason, in complete
  sentences, then the facts as a definition list. A task's reason says what
  it waits on ("Needs an answer before it can start.", then the question). A
  seed's reason is its card's detail sentence, followed by its text in 14px
  `ink`, cut at the end of a sentence. (2026-12-08, MMR-935: the Engine makes
  the cut, and it falls back to a word with an ellipsis; see the MMR-935
  refinement below.) A decision bundle's reason is "This
  delivery has N provisional decisions." (for a project's decisions without
  a delivery, "This project has N provisional decisions without a
  delivery."); its facts name the affected tasks, and the delivery or
  project where the header does not already name it. It does not list the
  decisions, which the walkthrough holds. A relation (a parent, a
  dependency, a bundle's task) is plain text, its ID and title, not a link.
  No fact repeats the status line, so there is no Lane, Project, or Oldest
  row: the status line already shows a seed's lane, a bundle's project, and
  the age. (2026-12-03, MMR-873: a task's body adds its newest note, earlier
  updates, and an About block between the reason and the facts. A task's
  preview has a reason only when its card is in the needs-you set; every
  other task card's status sentence goes.)
- **The card whose preview is open is selected.** Its fill takes a 7%
  `accent` wash mixed into `well-850`, lighter than a selected segment's
  `accent/12`, and its 1px edge turns `accent`, as a selected segment's ring
  is. The ring moves when the preview switches. The card's outline button
  takes an `ink-dim` edge, since its original `ink-faint` edge fell under 3:1 on the
  wash. (2026-12-03, MMR-873: the selected card keeps its wash and ring under
  the drawer's scrim, and the preview no longer switches.)
- **On a phone the preview panel is a bottom sheet that fits its content.**
  It grows with its content up to 88% of the visible viewport, over a tappable scrim.
  The grip, the header with Close centred on the status line, and the footer
  stay put, and only the body scrolls. The footer splits into two equal
  tracks, so a long action label wraps inside its button instead of
  squeezing Open. Each button is 44 or taller, and the footer pads for the
  safe area. When the body continues under the footer, a cue shows it.
  Swipe-down closes the sheet only when the body is scrolled to its top;
  elsewhere the gesture scrolls the body. The sheet's top seam is one named
  token, `sheet-seam`, that clears 3:1 against the rendered scrim in both
  themes. `ink-faint`, which DESIGN.md gave the Select bottom list's seam,
  measures under 3:1 against the light scrim, so the Select bottom list
  takes the same token.
- **The panel moves as §8 now states.** §8's panel slide includes the
  sidebar's exit and return and the feed column's re-centre that travel with it (the
  2026-11-22 amendment to §8). A switch adds no cross-fade, which would be a
  fourth mover (now a fifth). Under `prefers-reduced-motion` the panel does not slide: the
  panel, the sidebar, and the feed column change at once. (2026-12-03,
  MMR-873: only the drawer slides now; the sidebar and the column stay.)
- **Considered and rejected.**
  - A scrim on desktop, as the Content sheet draws: a click on another card
    would land on the scrim and close the panel instead of switching it.
    (2026-12-03, MMR-873: adopted, with a lighter scrim and no switching.)
  - The record's full description in the body: the preview shows the facts
    that matter, and Open reaches the rest. (2026-12-03, MMR-873: a task's
    preview now shows the description's first paragraph, and the rest opens
    in place.)
  - A third action in the footer: the preview never offers more than the
    card (MMR-a420's principle 4). (2026-12-03, MMR-873: it still offers no
    third action, but a task's preview now shows more of its record than
    the card does.)
  - A cross-fade on switch, which round 3's mock drew: it would add a fourth
    mover (now a fifth) to §8's exhaustive budget.
  - A list of a bundle's decisions: the walkthrough holds them, and the
    bundle's action opens it.

## Refinement (2026-11-23, MMR-721): the needs-you set shows as a deck of cards

The **Needs you deck** shows the needs-you set as feed cards (the MMR-719
refinement), one ranked list across projects, paged rather than listed in
full. It is a pattern in `components/patterns/feed` beside the MMR-719
blocks and the MMR-720 preview panel, with a module that turns the set's rows
into cards, previews, and actions. The operator picked its form, variant A,
from three deck mocks; two rounds of blind design review then iterated it
to a score of 9 from both reviewers (MMR-721).
`packages/host/DESIGN.md` holds its numbers, under Feed blocks.

The deck changes no page by itself: `/kit` shows it with sample data, and
Home (MMR-722) mounts it as its one ranked deck across projects. The Needs
you page (MMR-723) stays grouped by project and decides how it reuses these
cards and bundles within its project groups. Until then, the needs-you rows
of the MMR-694 and MMR-695 refinements stand on every page that shows them,
with their answer chips.

### One order, bundled

- **One ranked order across projects.** The deck uses the needs-you set's
  order of the MMR-694 refinement and drops its project grouping, as the
  focus queue does. The review report's `queue` already walks every member
  in that order across projects; the deck follows it and takes each
  member's row from its project's `needsYou` group. The first card is the
  set's first record, from any project.
- **A provisional decision shows in a bundle, not alone.** A delivery's
  provisional decisions make one card, and a project's decisions that name
  no delivery make one card per project, the sets of the MMR-704 entries.
  Every bundle takes the place of its first decision in the order. Unlike
  MMR-704's entries, which put the no-delivery entry last in its group, a
  project's bundle takes its first decision's place too. A stopped delivery
  and its own decisions are two cards, each in its own place.
- **The deck's count counts cards, not records.** The section head's count
  and the pager's N are the number of cards, because the pager moves through
  cards and its N must match the head. The MMR-476 refinement's "One set,
  one count", which MMR-694 keeps, binds the counts of the set's records:
  the alert, the review page's title, and the project list still count
  records and still agree with each other. The deck is a view that bundles
  the set, so its head counts what it shows, and each bundle's button names
  how many decisions it holds, so no record is out of sight. On a page that
  shows both, the alert and the deck's head can read different numbers.
  (2026-11-23, MMR-722: on Home the head reads both counts, "N cards, M
  items", the second the alert's; see the MMR-722 refinement below. Home's
  page title names the day and carries no count.)

### The cards

Every card is the MMR-719 feed card and opens its preview (MMR-720). Each
card's button is an outline, the feed card's own, never a solid and never
the attention outline of the MMR-695 rows: the attention dot or status
badge already marks the card, and a solid on a lower card out-pulled the
higher ones. The preview carries the card's one solid action (MMR-720).

- **A delivery's bundle** leads with an attention dot and _Decisions_
  (MMR-719), then the delivery's ID (`KEY-dN`) and the project's name, and
  the age of its first decision in the order. Its title is the delivery's
  title. Its detail counts the distinct tasks its decisions link that are
  not `abandoned`: "Across 4 tasks." ("Across 1 task."), or "No work is
  built on them yet." when there are none. Its button, _Review N decisions_
  (_Review 1 decision_), opens the delivery's walkthrough as the MMR-704
  entry does, and its accessible name adds the set: "Review 3 decisions on
  FLT-d2". Its preview's reason is "This delivery has N provisional
  decisions.", its facts are Tasks (the tasks the detail counts) and Phase,
  and Open goes to the delivery's page ("Open FLT-d2").
- **A project's bundle** leads the same way, then the project's key in mono
  and its name. Its title reads "Mimir decisions without a delivery", in the
  MMR-704 entry's words. This amends the reviewed mock, which read "outside
  a delivery": the title, the button, and the entries keep one phrase. Its
  detail, button, and preview follow the
  delivery's bundle; the button's accessible name reads "Review 4 decisions
  without a delivery in MMR"; the preview's reason is "This project has N
  provisional decisions without a delivery."; its only fact is Tasks, left
  out when the bundle links no tasks, and it has no Phase fact; and Open
  goes to the project's page, named "Open MMR", the name `openName` in
  `preview-panel.tsx` derives from the key the header shows.
- **A stopped delivery** leads with an attention dot and _Stopped_, set as a
  status word, then its ID and the project's name, and the age of its
  `updated_at`. Its detail is its stop reason, two lines at most. Its
  button, _Clear stop_, is the delivery page's write (MMR-695), from the
  same waking function, so it wakes the delivery's thread as the page does.
  This amends the MMR-695 refinement's rule that a stopped delivery's row
  elsewhere carries no verbs: the deck's card carries _Clear stop_, and the
  delivery's needs-you rows elsewhere still carry none. Its preview's
  reason is the stop reason's first sentence, and the rest of the reason
  follows in full, so the operator reads why it stopped before clearing it.
  When the same delivery's decisions are in the set, a _Decisions_ fact
  says so: "3 decisions on this delivery are waiting. They are their own
  card in Needs you." Its other fact is the phase. Open goes to the
  delivery's page. This card and the same delivery's bundle are two cards
  with two identities (The deck's state).
- **A task that needs answers** leads with an attention dot and
  _Question_, set as a status word, then its ID, as the _Stopped_ and
  _Decisions_ cards lead; its preview's status line leads the same way. It
  shows its question as the detail and carries _Answer…_, which opens the
  existing answer dialog unchanged (`GroomingAnswerDialog`; 2026-12-09,
  MMR-958: it opens the task's question walkthrough instead). It carries no
  _Needs answers_ chip, since the lead already says why it is here. Its
  preview is otherwise the MMR-720 task preview. (2026-11-23, MMR-752: this
  replaces the status badge and chip the card first led with. The lead is
  the deck's alone: a task's card in Now or a list keeps its status badge
  and grooming chip.)
- **A task blocked on you** leads with its status badge and shows its block
  reason as the detail. It has no button, so in a grid row it keeps the
  room at its foot (MMR-719). Its preview opens with "Blocked on you." in
  600, then the reason, and its footer holds Open alone.
- **Detail copy amends the mock** as the project bundle's title does. The
  reviewed mock wrote each detail as a sentence of its own ("Choices the
  agent made before the delivery stopped, across 4 tasks.", "4 choices
  recorded with no delivery and no live task built on them.", "Blocked on
  you: approve the notarization account…"). No record holds such
  sentences, so a bundle's detail is the count "Across N tasks." or "No
  work is built on them yet.", and a blocked card's detail is its block
  reason alone, since its status badge already says it is blocked.

### Where each field comes from

The deck reads the review report (`ReviewReport`) and adds one field to it,
beside `needsYou`. That field is additive: core joins it from the existing
delivery records, phase nodes, and task nodes, and the store does not
change. It holds an entry for each delivery the deck shows, that is each
delivery a bundle's decisions name and each stopped delivery: the
delivery's title, its phase's ID, and the phase's title joined from the
phase node. It also holds, for each bundle, the distinct tasks its
decisions link that are not `abandoned`, by the test core's `workBuiltOnIt`
applies to each decision's tasks.

- **Project name:** the review report's `projects`, by the row's project
  key. A key missing there shows alone.
- **Phase:** both kinds of delivery card name the phase the same way, from
  the new field: its title, or its ID when no title is available.
- **A delivery's bundle:** its title comes from the new field. Without an
  entry, the title reads "Decisions on FLT-d2" and the Phase fact is left
  out. The detail's count and the Tasks fact come from the new field's
  tasks for the bundle. The Tasks fact lists them by ID alone. The age is
  the first decision's `created_at`.
- **A stopped delivery:** its title, stop reason (`hold_reason`), project,
  and `updated_at` come from its own needs-you row (`kind: 'delivery'`);
  that row carries the phase's ID only, and the phase's title comes from
  the new field. A stop with no reason shows no detail line, and its
  preview's reason reads "This delivery is stopped."
- **A task:** its `NodeView`; the question is the row's `question`, and the
  block reason is the task's `holdReason`. Either one missing leaves the
  detail line out.
- **Not shown:** the reviewed mock's Time fact ("4h 02m of a 4h cap") and
  its In flight fact, a stopped delivery's task in flight. The delivery
  page's dossier (`deliveryPage`) carries the time as `elapsed_minutes` and
  `time_cap_minutes`, which the review report omits, and the deck does not
  fetch a dossier for each delivery. The review report's `now` rows carry
  in-flight tasks as `NodeView`s with their titles, but the deck does not
  read them: it shows linked tasks by ID and omits In flight.

### The phone deck

Below 768 the deck shows one card at a time.

- The current card sits at the page's 14 gutter, and the next card's first
  38 peeks at the screen's right edge, in full ink. Every card takes the
  height of the deck's tallest card, so the pager never moves as the deck
  turns.
- **The peeking card is out of reach of focus and screen readers.** It is
  out of the tab order and `aria-hidden`, but it is not given the HTML
  `inert` attribute, which would swallow the tap: a tap anywhere on it turns
  the deck to it and never presses its button or opens its preview. Its tap
  target takes in the 8 gap before it, so it is 46 wide while 38 shows,
  meeting the 44 minimum for a phone's tap targets.
- **Swipe** turns the deck: the card follows the finger, the position
  changes once the card passes halfway, and the deck rests on one card, at
  most one card per swipe. A mostly vertical gesture scrolls the page.
- **A swipe or a tap on the peek moves focus with the turn,** as every turn
  does (The deck's state), so focus never stays on a card that is off
  screen or `aria-hidden`.
- **The pager** sits centred under the deck: a Previous arrow, the position
  "1 of 10", and a Next arrow. The arrows are named "Previous card" and
  "Next card". At an end, the arrow is disabled but keeps focus
  (`aria-disabled`), so focus never drops to the page.
- **Arrow keys.** With focus anywhere in the deck, Left and Right turn one
  card. Focus on the old card moves to the new card's target; focus on an
  arrow stays there. Each card is a group named by its position ("2 of 10"),
  and a turn announces the incoming card once: a live announcement when
  focus stays outside the incoming card, as on an arrow, and none when
  focus moves into it, since the screen reader reads the card's group as
  focus enters it.
- **At the last card** the card stays at the gutter, with nothing peeking
  and the space at its right empty; Next is disabled.
- **A single card** fills the width between the gutters, with no peek and
  no pager.
- The deck's position is not kept in the URL. The deck starts at its first
  card on initial mount, except on a walkthrough's return (The deck's
  state).

### The desktop deck

From 768 the deck shows a page of four cards in the Card grid of the
MMR-720 refinement: two by two at two columns, and four stacked when the grid
is one column, as beside an open preview panel from 768 to 1091.
(2026-12-03, MMR-873: the open preview no longer narrows the grid, so the
deck keeps its columns while the drawer is open.)

- **Paging moves four cards.** The range "1–4 of 10" and the arrows,
  "Previous page" and "Next page", sit in the section head, left of _See
  all_. When the head cannot hold them on one line, as in the 288 column
  beside the panel at 768, the range and arrows move together to a line of
  their own under the name, at the right. The head then grows by that line,
  a second row as tall as the arrows, and keeps its 12 to the cards.
  (2026-12-03, MMR-873: the 288 column is gone, as the drawer no longer
  narrows the feed; the wrap stays for a head that cannot hold the pager.)
- **Every page holds one grid height.** When the deck has more than one
  page, each page takes two rows of the deck's tallest card (four rows in
  one column), so a short last page keeps its height and the section below
  never moves between pages. A deck of one page draws only its own rows.
- **Arrow keys.** With focus in the deck, Left and Right turn one page.
  Focus on a card moves to the first card's target on the new page; focus
  on an arrow stays there. Each card is a group named by its position ("5 of 10"), and
  a page turn announces the new range once ("5–8 of 10"). A page turns at
  once, without a slide.
- A deck of four cards or fewer shows no range or arrows.

### The deck's state

These rules hold on both decks unless they name one. They form one model:
the deck holds one current card by its identity; the phone always shows
that card, and desktop shows the page that holds it only while the card is
anchored; focus moves only when the element holding it goes; and anything
that moves focus into the deck first brings its card into view.

**Which card is current**

- **Every card has one identity, never its index:** a task's ID, a stopped
  delivery's ID, or a bundle's set, `delivery:FLT-d2` or `project:MMR`
  (the names `entryName` in `decisions-entry.tsx` gives). A stopped
  delivery's card and that delivery's bundle are two identities, `FLT-d2`
  and `delivery:FLT-d2`, so one leaving never moves the other.
- **The deck keeps one current card.** A turn makes the incoming card
  current: on the phone an arrow, a key, a swipe, or a tap on the peek; on
  desktop a page turn makes the new page's first card current. Focus
  entering a card makes it current, and so does opening its preview or
  switching the preview to it. The preview rule also covers a click that
  does not focus the button, as in Safari. (2026-12-03, MMR-873: the preview
  no longer switches; opening it still makes its card current.)
- **What is shown follows the current card.** The phone always shows the
  current card, wherever a refetch moves it. On desktop the current card is
  anchored while a card holds focus or has the open preview: the page shown
  is then the one that holds it, page ⌊k/4⌋ for the card at index k,
  counted from 0. While nothing anchors it, the next refetch keeps desktop's
  page number, clamped to the last page when the deck shrinks, and the page
  refills from its neighbours; the shown page's first card then becomes
  current. Releasing focus alone changes no current card. A change of
  page the operator did not make, by an anchored card moving to another
  page or by the clamp, announces the new range as a page turn does.
- **Focus outranks the preview as an anchor.** When focus is on one card
  while another card's preview is open, the focused card is current and
  desktop shows the page that holds it. The open preview closes if its card
  is no longer on the shown page, and focus stays on the focused card.
  (2026-12-03, MMR-873: this can no longer happen. The modal drawer holds
  focus while it is open, so the open preview alone anchors the deck.)
- **Crossing 768 never changes the current card,** anchored or not: a
  crossing is neither a turn nor a leave. Desktop shows the page that holds
  the current card, and the phone shows that card.

**Cards that leave or arrive**

- **A card leaves when its record leaves the set,** and only then: when a
  refetch drops it, including the refetch after a cleared stop or an answer
  on the deck. A refetch can also add and reorder cards; the deck applies
  it by identity, by the rules above, and focus stays on the element that
  holds it whenever that element survives. A refetch that arrives during a
  swipe applies once the swipe settles.
- **When the current card leaves, its successor becomes current:** the
  nearest card after it in the old order that is still in the deck, or,
  with none after it, the nearest card before it. The phone shows the
  successor in the same place, or moves back one. On desktop the successor
  rule applies only to an anchored deck, which shows the page that holds
  the successor.
- **An unanchored desktop deck keeps its page.** When a refetch changes
  the shown page's cards with no card focused and no preview open, only the rule that keeps the page number applies: the page is
  clamped and refilled, its first card becomes current, and a last page
  left empty turns back one.
- **When no old card survives a refetch but cards remain,** on the phone
  and on an anchored desktop deck the new card at the old current card's
  former index, clamped to the new last card, becomes current, and focus
  that was in the deck moves to its target. An unanchored desktop deck
  keeps its page by the rule above. The quiet line comes only when no card
  remains.
- **A card that leaves while it holds no focus moves no focus.** When
  _Clear stop_ on card 2 succeeds after the operator moved on to card 5,
  the phone keeps showing card 5 and focus stays where it is. On desktop,
  with focus on Next, the second page keeps its place and refills, so it
  now starts at the card that was 6th; with focus on card 5, the first
  page, which now holds card 5, shows and its range is announced.

**Where focus goes**

- **Focus moves from a card that left to its successor's target,** when it
  was in that card, in its preview, or in a dialog opened from it: the
  stretched target that opens its preview, never its button, so a key held
  down writes nothing, as the MMR-695 refinement keeps focus off committing
  chips.
- **Every turn moves focus held in the outgoing card.** A turn by any
  means, a key, a swipe, a tap on the peek, or a pointer click on a pager
  arrow (which Safari does not focus), moves focus held in the outgoing
  card to the incoming card's target; on desktop that is the target of the
  new page's first card. A desktop page turn also closes the open preview
  (The preview follows its card), and focus that was in it moves the same
  way. (2026-12-03, MMR-873: no page turn happens while the modal drawer is
  open.)
- **A deck control that unmounts hands focus on.** A pager control that
  holds focus keeps it while it survives, as an arrow at an end does. A
  pager unmounts when the deck drops to one card on the phone or four on
  desktop, and when the viewport crosses 768, which swaps the phone's pager
  for the head's; focus on it then moves to the current card's target.
- **With no card left, focus goes to the quiet line.** Whenever an update
  removes the element holding focus in the deck, in its preview, or in a
  dialog opened from it, and no card remains, the quiet line "Nothing needs
  you." takes the section's place (MMR-719) and takes focus, made focusable
  for it. So when the last card's _Clear stop_ succeeds from its preview's
  footer, focus goes to the quiet line.
- **Focus never falls to the page body,** and never stays on a card that is
  off screen, on another page, peeking, or `aria-hidden`. Anything that
  moves focus into the deck turns the deck to that card first, at once:
  the rules above, a swipe or a tap on the peek, the answer dialog's
  return, and a walkthrough's return. (2026-12-09, MMR-958: the answer
  dialog is gone; a question's walkthrough return turns the deck the same way.)

**Previews, writes, and the answer dialog**

- **The preview follows its card.** Opening a preview or switching it makes
  its card current, so the shown page follows it. When the previewed card
  leaves, the preview closes and focus follows the rules above rather than
  returning to the card. On desktop a page turn closes the open preview;
  focus stays on an arrow that took it, and otherwise follows the turn
  rule above. On the phone the preview's bottom sheet is modal: the deck
  takes no swipe or key until the sheet is dismissed. (2026-12-03, MMR-873:
  the preview is modal on desktop too, so no page turns while it is open,
  and the deck takes no key until it closes. A previewed card that leaves
  still closes it.)
- **A write in flight** marks that card's button and its preview's footer
  action, which are one write, `aria-disabled` rather than natively
  disabled, so focus stays on the pressed control; the other cards stay
  live. A preview stays open while a write from its footer is in flight,
  but the operator may still turn the page, close the preview, or switch it
  to another card, and the write goes on. (2026-12-03, MMR-873: the
  operator may close the preview, and the write goes on; turning the page
  or opening another card's preview waits until the drawer has closed.) When the write settles, it never
  moves focus that has left that card and its preview. On success the card
  leaves only if the refreshed set drops it. A refused write shows its
  toast and the card stays (MMR-695); focus returns to the pressed control
  only when focus is still in that card or its preview. The pressed control
  is the one the press ran from, not the focused element: a click in Safari
  focuses no button (MMR-789).
- (2026-12-09, MMR-958: this rule retires with the dialog; the card's
  _Answer…_ and its preview's footer open the question walkthrough, and the
  walkthrough mark's return applies.)
  **The answer dialog** (`GroomingAnswerDialog`) opens from the card's
  _Answer…_ or its preview's footer. An answer can keep the task at
  `needs_answers`, which the dialog offers as a choice; its note then
  becomes the task's latest question. So the card leaves only when the
  refreshed set drops it; otherwise it stays and its question updates in
  place. The dialog closes once the refetched records render, and focus is
  resolved after it closes. While the card survives, focus goes to the
  card's own _Answer…_ button from either entry point: the MMR-720 preview
  closes when its footer action runs and hands the card's button on as the
  opener. When that button no longer exists, as when the task was blocked
  meanwhile, focus goes to the card's stretched target. When the card is
  gone, the rules for a card that left apply. A refused answer keeps the
  dialog open with its draft.

**A walkthrough's return**

- **The deck is asked before the page.** A bundle's button is the return
  target the MMR-714 refinement names, by its set's name. Today
  `lib/walkthrough-mark.ts` resolves a return with `document.querySelector`
  on `data-walkthrough-return` and falls back to `focusMain()`, so it would
  miss a bundle on another page or behind the peek. The deck registers its
  sets with the opener-focus request, a change to `lib/walkthrough-mark.ts`
  in this task, so the request asks the deck before it queries the
  document. The name matches bundle cards only, never a stopped delivery's
  card. (2026-12-09, MMR-958: a question card matches too, by its task's
  ID.) When the bundle is in the deck, wherever it sits, its card becomes
  current, the deck turns to it at once, and then focus lands on its
  button. When it is gone, the document query and then the MMR-714
  refinement's fallback hold: focus lands on the page's main region, also
  when the deck is now empty.

**Offline** disables both of a card's write entry points, its button and
its preview's footer action, for _Clear stop_ and _Answer…_ on every card
(ADR 0013 §5). They are `aria-disabled`, still focusable and doing nothing,
as a write in flight marks them, and never natively disabled, so focus on
one survives going offline. _Review N decisions_ stays live: it opens the
walkthrough, which is navigation, not a write, and the walkthrough's own
writes follow ADR 0013 there. An answer dialog already open when the
connection drops keeps its draft, and its _Answer_ commit is
`aria-disabled` and guarded while offline, so nothing queues for
reconnect. `GroomingAnswerDialog` has no such guard today; adding it is a
change to `components/grooming-answer-dialog.tsx` in this task.
(2026-12-09, MMR-958: _Answer…_ is now navigation to the question
walkthrough and stays live offline, as _Review N decisions_ does; the
dialog is gone.)

### Edges

- **An empty set** shows the quiet line "Nothing needs you." in the
  section's place, with no head, as the MMR-719 refinement gives every
  empty feed section.
- **A three-digit total** keeps the pager still: the numbers are tabular,
  and the phone's position holds the width of the total's digits for the
  index, so the arrows never shift as the index grows. The desktop range
  reserves the width of both its numbers at the total's digit count before
  the head decides whether the pager wraps, so a page turn never makes it
  wrap. Counts are exact.
- **Long names at 320** wrap as the MMR-719 card's status line does; the
  phone card is 260 wide there.

### Motion

The phone deck's turn is a mover §8 now names (the 2026-11-23 amendment to
§8). A turn from an arrow, a key, or a tap on the peek slides the cards to
rest, with no overshoot; a swipe is the finger's own movement, and the deck
then settles on one card. When a card leaves, the phone's successor slides
into its place as a turn does. Under `prefers-reduced-motion`, a turn from
an arrow, a key, or a tap happens at once; a swipe may still track the
finger, but its settle and the reflow after a card leaves happen at once.
The deck moves by `SwipeTrack` (`components/ui/swipe-track.tsx`), a
primitive that follows the pointer with UI SDK's `bindDrag` and turns the
row with a transform; under reduced motion its transitions are off
(`motion-reduce:transition-none`), so a turn and a settle land at once. A
native scroll-snap settle would slide even under reduced motion.
The desktop deck never slides: a page turn, and a page refilling after a
card leaves, happen at once, so they add no motion.

### Considered and rejected

- **Project by project** (variant B): it kept each project's items together,
  but the first card was no longer the set's most urgent record.
- **Neighbours peeking on both sides** (variant C): centring the card left a
  narrower card, and the previous card showed from the second position on.
- **A solid button on each bundle:** DESIGN.md allows one solid per surface,
  and solids on lower bundles out-pulled the stops above them.
- **Collapsing a short last page:** the section below moved by a row between
  pages.
- **Counting records in the head:** the pager's N would not match it, and a
  bundle of 12 decisions would read as 12 of something the deck shows once.
- **UI SDK's `Carousel` for the phone deck:** it pages by native scroll
  snap and failed four checks. The last card rested at the end of the
  content (x=60 at 390), not on the 14 gutter. A mouse drag past either end
  sprang back. Its scroll-snap settle is the browser's own animation, which
  slides even under reduced motion. Its peek is `inert`, so a tap on it
  turns nothing. `SwipeTrack` replaces it (Motion).

## Refinement (2026-11-23, MMR-722): Home's options on the feed blocks

Home (ADR 0013, MMR-722 refinement) is the first page assembled from the
feed blocks. It adds four options to the blocks rather than new blocks.
`packages/host/DESIGN.md` holds their numbers, under Feed blocks.

- **A row with no destination is a plain row.** A row group's row takes an
  optional destination. Without one it is not a link: it draws the row's key,
  name, and count at the row's height, with no chevron and no hover fill,
  since a chevron promises a place to go. Home's rows have no destination
  until the MMR-724 list pages give See all and these rows somewhere to lead:
  Shipped's rows by project and the spare-minute rows.
- **A row group may stand framed.** A row group that is a section's whole
  block, not a part of another block, may sit in a card's frame (`well-850`,
  the card's `line` edge and 10 radius, 16 sides), so it matches the Shipped
  summary's card beside it on the page. This departs from DESIGN.md's row
  group, which is unframed rows, and seed MMR-s110 records the departure for
  the design system to settle. (2026-11-24, MMR-780: settled; the framed
  group is a named row group option, for a group that is a section's whole
  block beside a framed section.)
- **The deck's head can count records beside its cards.** A deck given the
  records its cards hold reads "N cards, M items" in its head: the cards, as
  the MMR-721 refinement counts them and the pager's N matches, then the
  records, the count the top-bar alert shows. Home's deck reads both; the
  deck elsewhere counts cards alone.
- **A capped section's head reads what shows of the whole.** A section head
  takes a count the caller words. Home's Now shows four cards on a phone and
  six from 768 and reads "6 of 9" (or "4 of 9") when the cap hides cards,
  and the plain count when every card shows.
- `packages/host/src/test/feed-blocks.test.tsx` checks the plain row, the
  frame, and a worded count; `feed-deck.test.tsx` the deck's two counts; and
  `home-page.test.tsx` how Home uses them.

## Refinement (2026-11-24, MMR-726): the record header, More, and the record tabs

> 2026-12-12, MMR-970 — [ADR 0050](0050-desktop-task-list-width.md) replaces the project header and project tabs from 1024px.
> 2026-12-13, MMR-974 — From 768px, [ADR 0050](0050-desktop-task-list-width.md) gives the Tasks inspector and task record header direct Stage, Mark done and Send back… actions. New task takes an outline while the inspector has the primary action. Phone actions stay the same.
> 2026-12-13, MMR-978 and MMR-979 — From 1024px desktop Seeds moves New task into More behind File a seed, and desktop Artifacts draws New task as the page outline; "New task, always" holds elsewhere. See ADR 0050's MMR-978 refinement and the MMR-979 refinement below.
> 2026-12-13, MMR-980 — From 1024px a task's, seed's and artifact's header has no trail, and a task and a seed have no Details tab: its facts sit in the record margin beside every tab. See the MMR-980 refinement below.

Project, initiative, phase, and task pages open with one header, drawn by
the record header pattern (`components/patterns/record-header.tsx`), and the
three containers put everything else behind tabs, the record tabs pattern
(`components/patterns/record-tabs.tsx`) on the Tabs primitive.
The operator picked the form from three rounds of mocks after blind design
review (principles 8 and 9 of MMR-a420). `packages/host/DESIGN.md` holds the
numbers, under Record header. The artifact page took the header with
MMR-815, the delivery page with the MMR-816 refinement, and the seed page
with MMR-814.

- **The header says what the record is, in one order.** A quiet trail of the
  record's ancestors, outermost first, in one `ink-dim` line with no type
  labels and `ink-faint` slashes between them; then the title; then the
  status line; then the summary, clamped to three lines with a _more_ text
  button when it runs past them; then a chip row for what the summary
  leaves out (a task's grooming state, only before it starts); then the
  actions. A project heads its own trail, so it has none, and its
  description stands in for the summary it does not have. On a phone the
  trail folds the ancestors between the project and the parent into "…",
  which shows them; on desktop they give way first, each to 120px, then fold
  the same way, and the parent keeps its whole name until it alone
  overflows. The trail is the way up: the "↑" parent link it replaces is
  gone, and the trail draws no arrow.
- **The status line leads with the status, then the type, then the ID.** The
  status's dot and bright word (the MMR-718 rule), a `line-bright` hairline,
  then the type in words ("Task", "Project") and the ID in mono, both
  `ink-dim`. It is the feed card's status line with a type, so the header
  and a card read the same.
- **One main action, the rest under More.** The header offers the single
  action the record's state calls for, as the one solid button, and More
  beside it. A container's is New task, always. A task's is Start while it
  is ready; Approve and _Send back…_ (an outline) while it is in review; and
  nothing while an agent runs it, while it waits on others, or once it is
  finished, when More stands alone. ADR 0013's MMR-728 refinement adds
  _Unblock_ while a task is blocked on the operator, since that block waits
  on them. The review's text stays in the task's body, without the verdict
  buttons it used to repeat. On desktop the
  actions sit beside the title while the title keeps at least 440px;
  otherwise, and always on a phone, they drop 16px below the summary.
- **More is the ⋯ icon button** (2026-11-30, MMR-812, from the MMR-732
  design pass). It keeps its place in the actions row, after the main action
  or alone, and on desktop beside the title. It is the icon button drawn as
  an outline on the page surface: a 44px square with a 20px glyph on a
  phone, a 36px square with an 18px glyph from `md`, the `ink-dim` edge
  below, and 8px radius. Its accessible name is "More actions for <ID>". It
  replaces the labelled "More" outline with its desktop chevron; the top
  bar's More already drew the icon. Mocks that moved the icon out of the
  actions row (onto the trail row, beside the title, or onto the status
  line) each raised worse layout problems, so it keeps More's place. `record-more.test.tsx` checks
  its name, its sizes, and that it opens the Action menu.
- **More groups everything else, in four groups.** Edit, which on a task
  opens the edit sheet that holds the move and the grooming too (MMR-731); then
  the status changes, with the T3 rows after them where Start is offered
  and T3 is configured; then the holds (park, block, and their undoing);
  then _Abandon…_ alone, wearing the MMR-635 red hairline. A separator falls
  between two groups, and an empty group takes none. More is the Action
  menu as it ships (the MMR-736 refinement): an anchored menu from `md`, a
  bottom sheet with 44px rows and a Cancel row below it, headed by the
  record's title and ID (2026-12-08, MMR-911: a separator before Cancel, and
  a project's key line; see the MMR-911 refinement below), its top edge the `sheet-seam` with the light
  theme's upward shadow, as the preview sheet's. Offline, every row is disabled where it stands. A
  project's More holds Edit, which opens the project's settings, and _Edit
  direction…_; an initiative's or phase's holds _Edit direction…_. The
  task's Actions chip and its rail section are retired. The T3 rows replace
  the Launch in T3 split button and keep its one-click launch: a _Start on
  <System>_ row per catalog system, the system the defaults name first,
  launches with that system's defaults (or opens the settings form set to it
  when it has none) and is disabled for a system that cannot take the
  launch; _Start in T3…_ follows and opens the settings form at the
  remembered choice. A T3 state that cannot launch reads as one disabled row
  that says why.
- **An outline button on the page surface takes an `ink-dim` edge.**
  The original `ink-faint` measured 2.6:1 on `well-900` in light, under the 3:1 a
  control's edge needs, so More, _Send back…_, and every record page's phone chips
  draw their edge in `ink-dim` there. On a card or a sheet (`well-850`) an
  outline keeps `ink-faint`.
- **Tabs follow the header, Work first.** The Tabs primitive takes a 44 ×
  44 tap target below `md`, with its label at the left of its box so the
  first label sits on the page's gutter, and 36px tall from `md` with 20px
  between tabs. A row too wide for the screen scrolls sideways and is never
  clipped. The selected tab's 2px underline covers the row's hairline, which
  the row draws as an inset shadow: the scrolling row clips to its padding
  box, so a border under it cut the underline to 1px. A tab's count is 13px sans in `ink-dim`, a step under its label.
  Which tabs a page has, and how the URL holds the selected one, are ADR
  0013's (its MMR-726 refinement).
- `packages/host/src/test/record-header.test.tsx` checks the clamp, where
  the actions sit, and the desktop fold; `node-page.test.tsx`,
  `project-page.test.tsx`, and `work-page.test.tsx` check how the four
  record pages use the header, More, and the tabs.

## Refinement (2026-11-24, MMR-723): the Needs you page lists the set by project

The needs-you set gets a page of its own (ADR 0013, MMR-723 refinement),
built from the deck's cards and laid out as a **grouped card list**: one
feed section per project, each holding every one of its cards. The
operator picked its form, variant A, from three mocks, and kept the
top-bar alert counting records (P1); one round of design review scored it
9 from both reviewers. `packages/host/DESIGN.md` holds its numbers, under
Feed blocks.

This revises the MMR-492 refinement: the alert no longer opens a popover
or a bottom sheet. It links to the page, as §9 first had it link to `/`.
The popover's in-place verbs (_Approve_, _Send back…_, _Answer…_ on
grouped rows) retire with it; the page acts through the deck's cards,
whose actions the MMR-721 refinement sets. It also settles the MMR-721
refinement's open question about how the page reuses the deck's cards
and bundles. The earlier rules that place things in the popover or sheet
(MMR-694's order, MMR-695's chips, MMR-704's entries, MMR-714's return to
the alert) carry a dated note where they stand.

### The list

- **Every card is the deck's card.** The page shows the cards
  `needsYouCards` makes, with the same identities, leads, details, single
  outline button, and preview as the deck's (MMR-721, The cards). It adds no
  card and drops none, so each record in the set appears once, inside a
  card, and a bundle is never split across projects. To group and count
  them, the card model gains two fields: the project's key, and the records
  the card holds (one, or a bundle's decisions). One thing differs from the
  deck: a card's status line, and its preview's, leave out the project's
  name, which the section head above it already carries (the MMR-719 card
  names the project only where a feed spans projects).
- **One section per project, in the set's order.** A project's place is
  its first card's place in the set's one ranked order, and its cards
  follow in that order. So the first section holds the set's most urgent
  card, and reading down the page reads each project's cards in rank.
- **The section head** is the MMR-719 Section head: the project's name,
  then its worded count "N cards, M items", the cards it holds and the
  records in them, each singular at one ("1 card, 1 item"). The head is
  not a link: the page is for acting on the cards, and the project is
  reached from a card's record page or the sidebar. A project missing from the report's `projects`
  shows its key, as a card's status line does.
- **Cards stack on a phone and sit in the Card grid from `md`,** by the
  Card grid's container rule (MMR-720), so beside an open preview the
  sections drop to one column exactly as Home's feed does. (2026-12-03,
  MMR-873: the open drawer no longer narrows the sections.)
- **The page head** is Home's: the title "Needs you" and one sentence,
  "N cards, M items in K projects." (singular at one), over a hairline.
  M is the alert's count, the set's records. The sections' items add up
  to it whenever each record in the set has its row, which the review
  report gives; a queue member without a row makes no card, as on the
  deck, and no section counts it.
- **No pager, no cap.** The list is the whole set. A long set scrolls the
  page; nothing pages, folds, or caps it.

### Work through all

- **A bar at the bottom of the page holds the page's one solid
  button,** _Work through all N_, where N is the records the focus queue
  walks (the alert's count). With one record it reads _Work through 1
  item_. It opens the focus queue at `/?mode=focus` (ADR 0013). The cards'
  buttons stay outlines and the preview keeps its own solid (MMR-720), so
  the bar is the page's one solid and the preview's footer, a separate
  surface, is the preview's.
- **On desktop a note leads the bar:** "One item at a time, in queue order
  across projects, then back here." It says why the queue's order differs
  from the page's project groups. Where the note and the button cannot
  share a line, the note stacks above a full-width button. A phone shows
  the button alone, full width.
- **The bar is navigation, so it stays live offline,** as _Review N
  decisions_ does (MMR-721, Offline); the queue's own writes follow ADR
  0013 there.
- **The bar sits outside the page's scroller, so it never covers a
  card.** The page's area is its scroller with the bar under it, and the
  shell's version footer strip stays under both, as on every page
  (`routes/shell.tsx`). The scroller ends at the bar's top edge, so
  nothing scrolls beneath the bar: a card brought into view, by the
  preview's scroll or by focus, is whole above it. The room under the
  last section is Home's column bottom padding alone (40 on a phone, 48
  from `md`). The bar takes no safe-area inset of its own: the footer
  strip (about 27 tall, with no inset) lies between it and the screen's
  edge, so the button clears a phone's home indicator by the bar's 12
  bottom padding plus the strip, about 39 against a 34 inset. Its top edge is the overflow cue while the scroller
  has more below, and a plain hairline once it reaches its end, as the
  preview's footer behaves (MMR-720).
- **A desktop Notice floats over the bar** as it floats over any content
  (DESIGN.md, Content under a Notice): it sits 20 above the footer strip at
  the content area's left gutter, over the bar's left end, for its few
  seconds, and the bar does not move for it.
- **_Work through all_ is a return target.** Its button carries the
  MMR-714 return-target attribute with the name `needs-you:work-through`,
  outside the `delivery:` and `project:` names of the sets, so the queue's
  return (ADR 0013, MMR-723 refinement) lands on it.
- **With the preview open on desktop** the bar spans the room left of the
  panel, where the column sits; the panel keeps its own footer.
  (2026-12-03, MMR-873: the bar keeps its place under the scrim, and the
  drawer lies over its right end.)

### The list's state

The deck's state rules (MMR-721) are written for a deck that shows a
current card or page. The list shows every card, so it keeps the rules
that are about cards and focus, and has nothing to turn, page, or anchor.

- **What the list shares with the deck.** A card's action, its write in
  flight, a refused write's focus return, offline, the answer dialog, and
  the preview's footer action behave as the MMR-721 refinement's
  _Previews, writes, and the answer dialog_ and _Offline_ set. Each comes
  from one place, in its layer:
  - **In `components/patterns/feed`,** a card-action hook holds the
    writes in flight, offline's `aria-disabled`, the card's outline
    button, the preview's footer action, and a refused write's return
    to the pressed control. It finds a card by an identity attribute
    the surface passes in, so the deck keeps `data-deck-card` and the
    list sets its own. The deck moves onto it and its behaviour does
    not change.
  - **In the feature layer,** one mapping from the report's cards to
    their actions (the walkthrough's navigation with its mark,
    _Clear stop_, the answer dialog's state and mounting) serves both
    the deck's view and the page. (2026-12-09, MMR-958: the answer
    dialog is gone; _Answer…_ is the question walkthrough's navigation
    with its mark.)
  - **Per surface:** where focus goes after a card leaves or a dialog
    returns. The deck's rules turn and page it (MMR-721); the list's
    are below.
- **A card leaves when its record leaves the set,** on the refetch that
  drops it, and a refetch applies by identity: focus stays on the element
  that holds it whenever that element survives, and a card that holds no
  focus moves none when it leaves.
- **Focus from a card that left goes to its successor's target:** when
  focus was in the card, its preview, or a dialog opened from it, it moves
  to the stretched target of the nearest card after it in the old order
  that is still on the page, or, with none after it, the nearest card
  before it, across sections. Never its button, as the deck keeps focus
  off a write. When no card that was on the page survives a refetch but
  cards remain, that focus moves to the first card's target.
- **The answer dialog's return** goes to the card's _Answer…_ button
  while the card survives, else its target, as on the deck; once the card
  has left, the rule above applies. (2026-12-09, MMR-958: the dialog is
  gone; the question walkthrough's return follows the walkthrough mark.)
- **A section leaves with its last card.** When a project's last card
  leaves, its section goes; the next section moves up.
- **With no card left, the page falls to its empty state.** The quiet line
  "Nothing needs you." takes the sections' place, the bar goes, and the
  alert leaves the top bar (it is absent at zero). When focus was in the
  last card, its preview, or a dialog from it, or on _Work through all_,
  the quiet line takes focus, made focusable for it, so focus never falls
  to the page body (MMR-721).
- **The preview follows its card,** as on the deck: when the previewed card
  leaves, the preview closes and focus follows the rules above.
- **A walkthrough's return** lands on the bundle's button when the bundle
  is still on the page. A card's action may name a return target, and a
  bundle's button on the list carries the MMR-714 return-target attribute
  (`data-walkthrough-return`) with its set's name, and a question's
  _Answer…_ carries it with its task's ID (2026-12-09, MMR-958), so the MMR-714 document
  query finds it: every card is in the document, and the list registers
  nothing with the opener-focus request. The deck keeps its resolver
  (MMR-721). When the bundle is gone, the MMR-714 fallback holds: the
  page's main region.

### Edges

- **An empty set** shows the title and the quiet line "Nothing needs you."
  with no sentence, no hairline, no sections, and no bar. The alert is
  absent then, so the page is reached by a kept link, or by staying on it
  while the last item clears.
- **Long project names** wrap in the section head, the count following
  inside the heading, as the Section head does.
- **Many items** scroll; counts are exact.

### Considered and rejected

- **Each project heading as a door row to its project** (variant B), with
  _Work through all_ in the page head: a head that leaves the page competed
  with the cards' own previews, and the queue's one action scrolled away.
- **An index of projects above sticky section heads** (variant C): with the
  few projects a set spans, the index repeated the section heads one
  screen higher.
- **Counting cards in the alert** (P2): the alert would no longer match the
  _Work through all_ count or the app badge, and a bundle of twelve
  decisions would count as one.
- **The deck itself, paged, on the page:** a page exists to show the whole
  set, and paging a full list hides what the page is for.

## Refinement (2026-11-24, MMR-724): the list page and the Filter sheet

> 2026-12-12: [ADR 0050](0050-desktop-task-list-width.md) allows a third card column on desktop Tasks only. Search follows the first column; other lists keep their grid.
>
> 2026-12-13, MMR-971 — from 768, desktop Tasks lists live tasks as table rows under a compact toolbar: a 36 search beside the chips. Its groups, chips, Filter sheet, finished day folds and Show more stay as below. Other lists and the phone keep this page as written.
>
> 2026-12-13, MMR-972 — the desktop Tasks table is one list in the groups' order with no group headings. The toolbar adds Sort and the inspector toggle and keeps its height during inspection ([ADR 0050](0050-desktop-task-list-width.md)).

Every kind of record gets one list page (principle 2 of MMR-a420), and they
share one layout, the **list page**, in `components/patterns/list-page.tsx`.
The Tasks tab is the first (ADR 0013, MMR-724 refinement); Seeds,
Artifacts, and Projects follow in MMR-725 on the same parts. (2026-11-25:
MMR-725 brought Seeds and Artifacts; 2026-11-26: MMR-790 brought Projects,
see its refinement.) The operator
picked variant A of three mocks; two members of a design review scored its
third revision 9. `packages/host/DESIGN.md` holds its numbers, under Feed
blocks, List page.

- **The page reads top down:** a count line in words, the search on its own
  row, the chip row, then the groups. The chip row holds the preset as one
  removable chip, then Filter, which opens the Filter sheet. The other
  presets live in the sheet, so the row never overflows a phone (variant
  B's row of every preset did). The search is `BrowserSearch`, the list
  page's one search box, 44 tall, as DESIGN.md's Input is at every width.
- **A group's heading pins while its group scrolls,** as a band in the
  page's own ground with a `line` hairline only while it is pinned. The
  hairline says the heading is pinned; a band at rest carries none, so the
  page reads as it did before scrolling. The band reaches the column's
  gutters, so a card passing under it never shows at its sides.
- **Live work is cards and finished work is rows** (principle 5). Live
  tasks are MMR-719 feed cards in the Card grid, each opening the MMR-720
  preview. Finished tasks are the day folds, unchanged, with only the
  latest day open; when the list holds only finished work they sit straight
  under the chips, with no status heads.
- **One text button pages the list.** A list that loads by window ends in
  _Show N more_, the day fold's text button, naming how many the next window
  adds. It stays focusable and `aria-disabled` while that window loads, so
  a press during the load neither repeats it nor drops focus.

### The Filter sheet

A list's filters are a Sheet (MMR-736) of its own kind, beside the Content
sheet: content-sized from the bottom below `md` and a 440 panel from the
right from `md` up, **modal at every width**, as every Sheet but the
preview panel is (2026-12-03, MMR-873: the preview is modal now too).
Escape, an outside press, and its close back out with
nothing applied, and focus returns to the Filter chip.

- **Nothing applies until its commit,** which names what it will show
  ("Show 5 tasks"), counted with the list's own read before it is pressed.
  Clear resets the fields and applies nothing. A field set that can show
  nothing (no status checked) holds the commit.
- **Its choices are pills.** One choice is a radio group and several are a
  group of checkboxes; both are native inputs, so the arrow keys move a
  radio group's choice and Space toggles a checkbox. Each pill is 36 tall
  in a 44 tap area on a phone, checked in the accent wash with its label at
  600, so the state reads without hue. A long set (tags) shows its first
  pills and those checked, then _N more_.
- **Pills departed from the Choice pattern.** The MMR-736 refinement's
  Choice gave a form's choices to a Segmented Control, a Radio, or a Select.
  The operator approved pills for the filter sheet, which a filter's many
  short values fill better than a stacked Radio or a Select; the build kept
  them, and seed MMR-s118 recorded them for the design system to settle.
  Sort, a few one-word options on one row, stays a Segmented Control.
  (2026-12-08, MMR-931: settled; DESIGN.md's A form adds the pill choice for
  a filter sheet's fields as built, with no check glyph on either choice,
  and every other form keeps the Segmented Control, the Radio, and the
  Select.)

Considered and rejected:

- **Every preset as its own chip on the page (B).** Its row overflowed a
  phone.
- **A menu of rows that apply at once (C).** Each field took a second
  surface, and nothing stated the result before it applied.
- **A non-modal desktop panel, as the preview's.** The preview stays live
  beside the feed because a tap on another card switches it; a filter's
  draft has nothing to switch to, and a press outside that discarded a
  draft unseen would lose work. The mock drew the desktop panel without a
  scrim; the build keeps the Sheet's scrim. (2026-12-03, MMR-873: the
  preview no longer switches either; it is a modal drawer.)

`packages/host/src/test/tasks-page.test.tsx` checks the presets from the URL
and the sheet, their reads and chips, the sheet's count, apply, Clear, and
focus return, old `?status=` links, the day folds, and Show more's windows;
`e2e/list-page.test.ts` checks the pinned heading in Chromium at a phone's
width and a desktop's.

## Refinement (2026-11-25, MMR-725): the Seeds and Artifacts lists

> 2026-12-13, MMR-979 — From 1024px the Artifacts list takes the page's width and the Artifact row its wide option; see the MMR-979 refinement below.

The project's Seeds and Artifacts tabs take the list page and the Filter
sheet of the MMR-724 refinement, with the options below; the URLs and reads
are ADR 0013's MMR-725 refinement. The operator picked variant C of three
mocks (seed cards, artifact rows); two members of a design review scored its
second round 9. `packages/host/DESIGN.md` holds the numbers, under List page.

- **Seeds are cards, set apart lanes fold.** A seed is a live thing to
  triage, so it is an MMR-719 feed card that opens the MMR-720 preview, as a
  task's does: its status line holds the seed kind chip (neutral ink, the
  MMR-626 rule), the ID, "from KEY" when another project filed it, and its
  age; its detail line says where its spawned work stands ("Became
  MMR-456", "MMR-699 is done"). A list card carries no button. To triage,
  Ready to resolve, and Promoted head pinned groups. Parked and Settled,
  work set aside, follow them as fold rows shaped like a day fold ("Parked
  15"), closed until opened; a settled card's title is demoted as a cold
  task's is.
- **Artifacts are rows in day folds.** An artifact is an archive entry
  scanned by title and day, which is what finished work's day folds
  already are. The row is the Finished row's `artifact` option: no dot, the
  title in `ink-bright` since nothing about it is demoted, and one meta line
  with the kind as a word, then "On" and the records it is attached to,
  three at most and the rest as "+N". Only the newest day opens on a fresh
  visit, and an open day shows five rows before its _Show N more_.
- **A count line can hold one text action.** The Seeds list's _File a seed_
  sits at the count line's right in the See all style, so it is always in
  reach and never reads as a filter. It opens the seed form. The list page
  takes it as `countAction` (`CountLineAction`), a 44 target on a phone and
  36 on desktop that keeps the line's 20.
- **A filter a link carries keeps its own chip after Filter.** The
  Artifacts list's plain tag and date bounds have no field in the sheet, so
  each shows in the preset chip's accent wash with its value ("Tagged
  `workspace_unconsolidated`", "Since 20 November") and removes itself.
- **The Seeds Show field is five segments,** All, To triage, To resolve,
  Parked, and Settled, each sized to its label (FilterSegments' `fit`), a
  named exception to the MMR-736 Choice rule: the row fits at 390, and at 320
  its longer labels clip. Kind
  is pills, several at once; the Artifacts Kind is pills, one choice, since
  the read takes one tag. The Seeds sheet counts from the seeds the list
  already holds, so its commit answers at once.
- **Every chip and pill has a 44 square on a phone.** The chip row's chips
  and the sheet's pills are 36 tall in a 44 tap area, and the area reaches 4
  past each side, half the 8 between them, so a 36 pill ("S") meets the 44
  minimum without changing the spacing.
- **The command key draws from a symbol face.** Neither bundled face has ⌘
  (U+2318), so both font stacks name the platform symbol faces before their
  generic family.

Considered and rejected:

- **Cards for both (A).** A lede on every seed card doubled what the preview
  shows and made a long lane long to scroll; artifact cards in a two-column
  grid read as live work.
- **Rows for both (B).** A seed row opens a page, not the preview, so
  triage means leaving the list and coming back. (2026-12-13, MMR-978: from
  1024, beside the sidebar, desktop Seeds lists seeds as rows after all. A
  single press inspects a seed beside the list with its lane's verbs, which
  removes this reason; see
  [ADR 0050](0050-desktop-task-list-width.md)'s MMR-978 refinement. Below
  1024 the cards stay.)
- **File a seed as a chip in the chip row, or at the list's end.** A chip
  reads as a filter, and the list's end is out of reach on a long list.

`packages/host/src/test/seeds-page.test.tsx` and `artifacts-page.test.tsx`
check the views and filters through the URL and the sheets, the count lines,
the lane folds and day folds, File a seed, the empty states, and the
Artifacts list's windows; `seed-list.test.ts` and `artifacts.test.ts` sweep
the count line's words and the kind reading.

## Refinement (2026-11-26, MMR-790): the Projects list

`/projects` takes the list page of the MMR-724 refinement with no search and
no chips, and its rows are the MMR-719 row group with options; the route and
reads are ADR 0013's MMR-790 refinement. The operator ruled "A on mobile, C
for desktop", then "Basically A, but with the new project button on top and
taking advantage of the extra space desktop has using C's columns"; two
members of a design review scored its third round 9. `packages/host/DESIGN.md`
holds the numbers, under List page.

- **The row group gains options rather than a table.** `keepZero` keeps
  rows that count zero; a row's count `shows` in words ("36 live", "Nothing
  live") or as the attention pill ("2 need you"); a row may be `setBack`,
  its name in `ink-dim`; `columns` lays each row's figures under captions.
  The key column's 48 minimum holds the longest key a project may have (four
  letters), so groups set apart line up with no option. Callers that set
  none of them are unchanged.
- **A phone row says one count.** The attention pill while anything needs
  you, else how much is live, else "Nothing live" with the name set back. A
  project that needs you keeps its name in ink, even with nothing live.
- **A desktop row says five,** from `md` up: Need you, To triage, In
  flight, Live, and Going cold, right-aligned in tabular figures under
  uppercase captions, with Key and Project captions over the key and name.
  A zero is an en dash in `ink-dim`, Live's included. Need you's figure
  takes the attention dot. The rows share one grid (CSS subgrid), so each
  figure lines up under its caption. The caption row pins to the top of the
  page's scroller as a list group's head does, and is hidden from a screen
  reader, since each figure carries its caption in its own name ("0 going
  cold"). Names wrap balanced, two lines at most.
- **Archived projects fold** after the list in the Day fold's trigger
  ("Archived 3"), closed until opened, the Seeds list's lane fold. Its rows
  show the key and name in `ink-dim` with no count and no indent, so they sit
  in the active rows' key and name columns.
- **New project is an outline button beside the title,** 44 tall on a
  phone, pulled back to the title's line so the title sets the 4 to the
  count line, and 36 from `md` up.
- **The sidebar's Projects section ends in a See all row** in the See all
  treatment (13 / 20, 500, `accent-foreground`, underlined on hover), its
  words aligned with the rows' keys, 44 tall in the drawer. On `/projects`
  it takes the sidebar's selection treatment.

Four parts departed from `packages/host/DESIGN.md` as approved: the phone's
need-you pill on a row group, the desktop count columns, uppercase captions
on a list rather than a dense feed, and an action beside a list page's
title rather than on its count line. Seed MMR-s126 recorded them for the
design system to settle. (2026-12-08, MMR-931: settled; DESIGN.md adopts all
four as built: the Row group's Attention pill and Columns options, the
microlabel in the Columns option's caption row, and the count-line action
beside a list page's own title.)

Considered and rejected:

- **One count on desktop too (A throughout).** It leaves the width a desktop
  has unused, where the columns show what a project holds at a glance.
- **New project on the count line, two counts a row (B),** Seeds' frame
  whole. The operator kept A's one count and moved the action beside the
  title.
- **C's counts on a phone as a meta line under the name.** It doubles a
  phone row's height for counts the phone has no room to compare.
- **New project as the list's last row (A).** It is out of reach on a long
  list.

`packages/host/src/test/projects-page.test.tsx` checks the page's order,
counts, captions, fold, empty states, and New project;
`project-list.test.ts` sweeps the order and the words, and
`feed-blocks.test.tsx` the row group's options.

## Refinement (2026-11-26, MMR-728): the state banner, and the threaded day-folded timeline

> 2026-12-13, MMR-974 — From 768px, [ADR 0050](0050-desktop-task-list-width.md) keeps the review note in the body and offers Stage, Mark done and Send back… in the task record header and Tasks inspector. Phone actions stay the same.
> 2026-12-13, MMR-980 — From 1024px Details' sections are the record margin's groups, and a banner leaves out what the header or the margin already shows. See the MMR-980 refinement below.

A task's page moves onto the record tabs (ADR 0013's MMR-728 refinement),
and two patterns come with it. The operator picked variant A, "Cards on a
thread", from three mocks; two members of a design review scored its third
round 9. `packages/host/DESIGN.md` holds the numbers, under Task page.

- **The state banner says what the task's state asks of the reader.** It is
  one card at the top of _Work_ (`components/patterns/state-banner.tsx`), on
  the Card block's surface: the state's dot and title, its age at the right,
  then the state's prose and facts. _Agent at work_ shows only while a run is
  live (in progress with a session): the latest note, the harness, worker,
  and branch, and Open in T3. _Submitted for review_ holds what was written
  since the submit (`verdictSummary`) and the external ref as its pull
  request; Approve and _Send back…_ stay in the header (MMR-726). A hold
  shows its reason: _Blocked on you_ takes the attention violet on its dot
  and edge, as only what needs the operator may, and _Blocked on others_
  and _Parked_ stay neutral. A finished task, or one waiting to start, has
  no banner, and an ungroomed task's Groom with agent card takes its place.
  It replaces the verdict block and the hold callout.
- **Facts are one pattern** (`components/patterns/facts.tsx`): the label and
  value columns the container's _Details_ used, now shared by a task's
  _Details_ sections and a banner. A fact whose value is a link is one
  target at least 44 by 44 on a phone, pulled back so the list keeps its
  rhythm.
- **A record's timeline hangs on a thread.** The day folds of the MMR-719
  refinement gain a `thread` option: a day's rows hang on one line through
  their dots, an event as one line of words with its time, a note as a card
  (`components/patterns/feed/thread.tsx`). The composer leads the timeline,
  and its _Add note_ is an outline, quiet while empty, so it never makes a
  second solid beside the header's main action. A long note is cut at 12
  whole lines, the last one faded, above _Show all N lines_.

Three parts departed from `packages/host/DESIGN.md` as approved: the stacked
relation rows on _Work_ (the status dot and title first, the ID and status
word under them), event rows shorter than the Day fold's finished rows since
they are not links, and the long note's clamp with its one-line fade. Seed
MMR-s129 recorded them for the design system to settle. (2026-12-08,
MMR-931: settled; DESIGN.md adopts all three as built: the Relation row's
stacked form, the Day fold's Thread option, whose events take their text's
height, and the Long note. It also gives the State banner and the Thread
their rows under Task page.)

Considered and not picked: plain statements for the state with no card,
and notes as cards among row groups of events (variant B); and full-width
bands with a chronological ledger, time first and the composer last
(variant C).

`packages/host/src/test/node-page.test.tsx` checks the tabs, each banner in
its state, _Details_, and the timeline's folds, order, clamp, and composer
on task and container pages.

## Refinement (2026-11-26, MMR-731): one edit sheet for a task

Edit in a task's More opens one Form sheet holding everything about the
task that can change, so _Move…_ and _Set grooming…_ leave More, and the
inline task form and the move and grooming dialogs retire with their Base UI
imports. The operator picked variant B, "Content, then planning", from three
mocks; two members of a design review scored its third round 9.
`packages/host/DESIGN.md` holds the numbers, under A form and Examples.

- **Content first, then two groups.** The sheet is headed "Edit task" with
  the context line "`MMR-730` The sidebar lists where you are", the ID and
  the saved title. Title (focused on open, the caret after its text),
  Summary (one line that grows to three, then scrolls, and holds Save past
  the Engine's 256 characters with "Summary must be 256 characters or fewer"
  under it), and Description come first. A Planning group holds Size,
  Priority, Grooming, and Parent; a Links group holds Tags and External
  ref. Every field but Title and the choices that always hold a value carries
  the Form sheet's _optional_ marker, so the conditional Open questions reads
  as required. Grooming shows only on a todo task (`visibleGrooming`).
  Choosing Needs answers adds a required Open questions field under it, saved
  as the grooming note; until it holds text Save is the quiet disabled
  button. A task that already needs answers opens with no Open questions
  until grooming changes away and back, since only a choice sends a grooming
  write. Only Needs answers carries a note: the retired grooming dialog let
  any state take one, and the sheet sends none with Not groomed or Groomed,
  a decided narrowing. The sheet is the task's (`TaskDraft` in
  `lib/task-edit.ts`); MMR-793 and MMR-794 bring containers and projects onto
  a sheet with their own fields.
- **Grooming is three segments, an exception to the Choice rule.** "Not
  groomed" and "Needs answers" run past a word, which the MMR-736 Choice
  gives to a Radio; as the Seeds list's Show (MMR-725), the picked mock draws
  them as a Segmented Control on one row. On a phone each segment is sized to
  its label (the Segmented Control's `fit` option, 6 of padding a side, the
  label in a box at least 32 wide, so every segment is at least 44 wide); a
  label that the row cannot hold on one line wraps to two inside its 44 tall
  segment rather than clipping, as at 320. Size and Priority take it too, so
  "Medium" and "None" never clip at 320. From `md` up, `fit` segments share
  the track in equal widths. Priority's values are mono (the option's
  `mono`), None in sans.
- **Write and Preview are tabs joined to the editor.** The Tabs primitive's
  `joined` option draws its row as the top edge of the control under it:
  the control's `ink-faint` edge on three sides, the panel's `well-850`, no
  hairline of its own. Preview renders the description as the task page
  does, in the editor's place; the editor stays mounted, so its draft and
  label hold (`FormProseEditor`).
- **Tags are a Token Input form field.** The Token Input's `field` size
  draws 32 chips in the control's 14 / 20 and a 32 remove that takes a 44
  tap area on a phone, with a phone's rows at least 44 apart so the tap areas of
  wrapped rows never overlap; help reads "Press Enter or type a comma to add
  a tag." (`FormTokenInput`). The Record picker gains grouped records
  (Initiatives, then Phases) and an error.
- **One Save, several writes.** Save sends only what changed since the
  sheet opened, as separate Engine writes through their mutations: the
  content update, one tag or untag per changed tag (never re-tagging a kept
  one), the move, and the grooming change. They go one after another, so
  no two race at the node, and every write runs whether or not the last
  saved, so one's failure never hides another's success. The sheet owns
  their failures, so its writes raise no toast (the mutations' `silent`,
  one owner per flow). On full success the sheet
  closes. When some fail, the sheet stays open: what saved joins the
  snapshot, so a second Save sends only what failed; the field whose write
  failed turns invalid with its error under it ("Not moved: the host didn't
  answer. Save again to move it."; an Engine refusal says why with no "Save
  again", and a content refusal shows under the field it names, as "Not
  saved: summary must be 256 characters or fewer" under Summary); the footer
  note, in the danger ink, names
  what saved and what didn't ("Size and tags saved. The move didn't."); and
  the desktop footer's Cancel reads Close, since what saved stays saved (the
  Form sheet's `cancelLabel` and `noteTone`, FormField's `error`).

One part departs from `packages/host/DESIGN.md` as approved: the common form
fits above the commit at 1280 × 800 (The Form sheet, assembled), and this
sheet's Planning group may start below the fold there, as a long description
pushes it down. The sheet scrolls by the resting rules like any Form sheet.

Considered and not picked: one flat list of every field (variant A); and the
properties folded under one group whose heading reads their values
(variant C). Declined in review: capping the phone Description editor with a
scroll of its own, a scroll inside a scroll on touch.

`packages/host/src/test/task-edit-sheet.test.tsx` checks the sheet through
the task page's More: the writes each field sends, the tag diff, the
grooming rule, the partial failure, and focus; `task-edit.test.ts` checks
the writes a draft plans, the re-baseline, and the footer note.

## Refinement (2026-11-28, MMR-799): the Navigation drawer

Below `lg` (1024) the sidebar folds into a drawer behind the top bar's menu
button (MMR-720; ADR 0013's MMR-729 and MMR-730 refinements). It was built
on Base UI's Dialog. The Surfaces list and the pattern table now name it,
so it moves onto UI SDK's Drawer as a pattern
(`components/patterns/navigation-drawer.tsx`) instead of a feature that
builds its own overlay.

- **Surface.** A Drawer with `side="left"`, modal, over the overlay scrim
  that every modal surface shares (DESIGN.md, Color roles: `well-950` at
  70% with a 2px blur). The panel is 300 wide, up to 88% of the viewport,
  and full height. It keeps the sidebar's own surface: `well-950`, 12
  padding, and the phone's top and bottom safe-area insets. This is
  deliberately not the Sheet's `well-850` panel, because the sidebar's Jump
  to field is `well-850` and reads by its ground on the sidebar.
- **Trigger.** The top bar's menu button opens it, named "Open project menu",
  or "Open settings menu" in Settings. The drawer is named by the sidebar's
  landmark label (_Project_, _All projects_, or _Settings_).
- **Closing.** Escape, a tap on the scrim, and a drag or flick toward the left
  edge close it, and focus returns to the menu button. A drag toward the edge
  is new with UI SDK (its pointer driver), so the drawer closes the way it
  slid in. `preventEdgeSwipe` stays off, so a tap at the screen's edge still
  reaches the row under it.
- **Navigation closes it.** Choosing a row closes it, and so does a move to
  another page or any move through history but a `replace`: a push (the jump
  palette), Back, or Forward, including Back between two tabs of one page and
  Back from an in-page link. A page that rewrites its own URL in place (a
  `replace`, such as a list's debounced search or a record page correcting a
  hidden tab) leaves it open.
- **Jump to.** The drawer's Jump to closes the drawer first, then opens the
  palette once the close has finished (`onOpenChangeComplete`), so the
  palette returns focus to the menu button. A drawer reopened before its
  close finishes drops the pending jump.
- **Motion.** Its slide is §8's sheet slide, no new mover. UI SDK's pointer
  driver moves it, as it moves every side drawer, and every Sheet under
  reduced motion (a bottom sheet on a touch screen otherwise takes the
  scroll-snap driver). Under reduced motion it opens and closes in place.

The pattern owns the menu button, the scrim, and the panel; the feature
(`ProjectDrawer`) passes the label, the sidebar's body, and what closing and
the jump do. No other surface opens from the left.

## Refinement (2026-11-30, MMR-800): the project switcher is a Record picker

The project switcher was the one Record picker that drew its own search box,
listbox, and keys inside the pattern's popup (the MMR-743 refinement's
temporary exception). It now runs on Combobox and Listbox, as the pattern
table gives every Record picker, through a third shape of the pattern,
`RecordSwitcher` (`components/patterns/record-picker.tsx`), which replaces
`RecordPickerPopup`.

- **Shape.** A Combobox opened by a header button that draws its own look,
  with the search box inside the popup. The caller narrows and draws the
  rows (`RecordSwitcherItem`, in `RecordSwitcherGroup`s), and may add a line
  under the list and a foot below a hairline. The popup takes the Record
  picker's menu look and search box (DESIGN.md, Sidebar's switcher popup).
- **The current record is the chosen one.** It carries the shared check, and
  the list opens highlighted on it, unless it is folded away (an archived
  project the page shows), when the list opens on its first row, All
  projects; a typed search highlights the first match. Choosing it again still reaches the caller, so All projects on
  `/doctor` leads home though it is already chosen.
- **A key on the highlighted row.** The pattern takes one shortcut that the
  search box runs on the highlighted row and announces through
  `aria-keyshortcuts`: the switcher's Alt+P pin. The pin icon stays a
  pointer-only part of the row, holding no focusable control.
- **The archive is a group of the one list.** A listbox holds only options
  and groups, so the fold is an option of the list, after Recent ("Show
  archived · N", then "Hide archived · N"): an action row
  (`RecordSwitcherAction`), which runs the caller's action instead of
  picking a record and leaves the popup open on it. Its Archived group opens
  below it, so the row stays where it was pressed when it shows the archive,
  and the group's heading is for a screen reader alone, since the row above
  names it. Hiding the archive with the list scrolled further than the
  folded list can scroll (within the archived rows' height of its end) is a
  known limitation: the list shortens, the browser pulls the scroll back,
  and the row moves. While a search is typed the list has no fold row: the
  archived matches list last under a visible "Archived" heading, whether the
  archive was shown or not, so Enter on a match only the archive holds opens
  that project; clearing the search brings the row back as it was. The arrows and
  Enter reach the fold row and the archived rows as they reach any other;
  the Alt+P pin skips the fold row. Tab from the search box reaches the
  foot's "+ New project", with the popup still open; Shift+Tab from the
  search box, or Tab past it, closes it.
- **Status in words.** A row's dot or snowflake is aria-hidden, so the row
  and the switcher button end their names with the status word, or
  "Archived" for a frozen project (MMR-808), as the sidebar's rows do
  (MMR-807).
- **Escape.** It closes the popup alone, from the search box or from the
  foot's button, and returns focus to the switcher button; UI SDK's
  layer stack keeps the phone drawer that holds it open.

## Refinement (2026-11-30, MMR-816): the delivery page on the record patterns, and the run strip

The delivery page leaves the 1200 grid and its 300 rail for the record header
and the record tabs in the 900 page column, as the task and container pages
did (MMR-726, MMR-728). It keeps one part of its own: the **run strip**, a new
record header part. The operator picked the form, variant B of the MMR-732
delivery mocks, over the scoped Work tab alone with the time as a chip (A)
and the page's earlier sections with decisions confirmed inline (C); three
rounds of design review accepted it. `packages/host/DESIGN.md` holds the
numbers, under Record header (Status line, delivery; Run strip). This revises
the MMR-680 refinement's order, rail, and header.

- **The header.** The trail is the project, the initiative, then the phase.
  The status line leads with the hold when the delivery has one, as a held
  task shows Blocked or Parked: _Paused_ after the parked dot, _Stopped_
  after the attention dot. Otherwise it leads with the lifecycle, _Agreed_,
  _Running_, _Milestone_, _Landed_, or _Abandoned_, its word in bright ink
  and its dot borrowing the hue of the status nearest it (ready, in progress,
  under review, done, abandoned). The words stay a delivery's own; only the
  dot is borrowed, so the MMR-680 rule that keeps the status vocabulary
  closed holds. Then the hairline, "Delivery", and the ID.
- **The run strip is a header part.** It sits between the status line and
  the actions on every tab, with no card surface, so how far the run has
  got never hides behind a tab: the time against the budget over its bar,
  and the members done over the total over their distribution bar, with the
  legend in words under it. A page adds a header part only when it carries
  the record's state on every tab; this is the only one. The pattern is
  `components/patterns/run-strip.tsx`, given to the record header as its
  `strip`.
- **The members line counts done alone.** "6 of 15 done" agrees with the
  sidebar's done over total; staged shows in the legend and the bar, not in
  the count.
- **The time bar under a hold, past its budget, without one, and once the
  run is over.** Under either hold the bar takes the parked hue and the
  line adds the hold ("of 4 h, paused"); the stop's attention stays on the
  status line. Past its budget the bar fills whole in its hue and the line
  says by how much ("4 h 20 min of 4 h, 20 min over"); the overrun is not
  drawn as a second segment, since the words carry it and no hue means
  "late". A run with no budget has no bar and reads "38 min elapsed, no
  time budget", or under a hold "38 min elapsed, paused" (or "stopped").
  The time counts from the run's first start, as ADR 0042 derives elapsed
  time, so a return from its milestone does not restart it, and "Started"
  names that first start. A run that is over keeps the strip, frozen: the
  time it took from its first start to its landing or abandonment, the bar
  in the done or abandoned hue, and "Landed 16:14" where "Started" stood; a
  run abandoned before it started reads "Not started" with "Abandoned 14:31"
  at its right. A run that is
  over has no members left (ADR 0042), so its members line comes from its
  history: a landed run reads every task that stayed to the landing as done
  ("6 of 6 done", the bar all done), and an abandoned run reads the tasks it
  released ("4 tasks released to the board") over the empty track, since
  their status is no longer the run's. A live run with no members reads "No
  tasks in this run yet" over the empty track, with no legend. A run with
  no members has no Tasks tab.
- **One main action, the rest under More.** Stopped: _Clear stop_. Paused:
  _Resume_. Agreed, running, milestone, landed, and abandoned: none. More
  holds _Pause…_ while the run moves with no hold, _Copy link_, then
  _Abandon…_ alone behind the MMR-635 red hairline until the run is over.
  _Pause…_ and _Abandon…_ take a reason through the Reason pattern.
- **The tabs.** Work is Home's sections with the run as their scope: the
  hold's state banner with its reason (Stopped in the attention tone, Paused
  neutral), then Needs you (the deck's cards that hold the delivery's stop
  or its decisions, so the decisions bundle opens the existing walkthrough),
  Now (its members in flight, as cards), and Follow-ups (its seeds and
  tasks as stacked relation rows, each with its checklist items). The
  decision rows with inline answer chips retire from the page. Tasks folds
  the members by status with the Lane fold, the open statuses open and
  staged, done, and abandoned closed. Journal is the Timeline's day folds
  over the run: its creation, lifecycle and hold changes, members joining,
  leaving, and released, each with the task's title, each member's status
  changes while it was a member (MMR-822: its lifecycle and hold rows inside
  its membership spans as ADR 0042's since read bounds them, in the task
  Timeline's words, "Started", "Submitted for review", "Staged",
  "Completed", with the task's ID and title and the dot of the status it
  moved to; a member's abandon, with its reason, stands in for its
  `abandoned` member row), its decisions in every
  status with their reason, so a decision stays once it is confirmed or
  overturned, and its journal notes as note cards, with a frozen journal's
  artifacts linked above the folds. The page read, which the page polls on
  every tab, keeps the journal's five newest entries and adds the Journal's
  size for the tab's count: the history rows it shows, and the members'
  status changes counted in the database; the Journal tab has its own read, the whole
  journal oldest first with the run's decisions, the members' status
  changes, and the titles of the tasks
  its history names, fetched only while the tab is open. Details holds the
  run's facts (Branch, Pull
  request as a link fact, Thread as Open in T3, Started), then Known
  limitations and Declined findings as Details sections.
- `packages/host/src/test/delivery-page.test.tsx` checks the status line
  under each hold, the strip's counts and legend, the main action and More
  in each state, and each tab; `run-strip.test.tsx` the pattern; and
  `delivery-run.test.ts` the words, the time, and the journal's order.

## Refinement (2026-11-30, MMR-819): a Form sheet's second commit

The authoring sheet (New task, and a seed's Promote) moves onto the Form
sheet, as the Forms rule above already required. It creates with two
commits, Create and Create & open, and can file several records in a row
(Create another), which the Form sheet did not provide.

- **A form that creates may offer a second commit** that also opens what it
  made: an outline button before the commit that waits and holds with it, and
  closes the sheet as the commit does (the Form sheet's `secondaryCommit`).
- **A form that files several in a row stays open after its commit** and
  clears the draft for the next (`stayOpenOnCommit`). New task keeps the
  selected Type and Home. Create another is a checkbox row at the end of the
  body. The footer holds the note, Cancel, and the commits.
- The numbers are in `packages/host/DESIGN.md` (The Form sheet, assembled).

## Refinement (2026-11-30, MMR-814): the seed page and its Your call card

> 2026-12-13, MMR-980 — From 1024px the seed page has no trail and no Details tab: Kind, Requested by, Filed and Updated sit in the record margin. See the MMR-980 refinement below.

A seed's page moves onto the record header and the record tabs in the page
column (ADR 0013's v0.23 seed page), leaving the 1200 grid and its rail. The
operator picked variant B of the MMR-732 design pass, "A Your call card
leads Work", over the triage verb in the header with Reject… and Park…
under More (A) and one column with no tabs (C). `packages/host/DESIGN.md`
holds the numbers, under Seed page.

- **The header is the record header.** The trail is the project, then its
  Seeds list. The status line leads with the lane's dot and word, then
  "Seed" and the ID, as every record header reads. The chips are the kind
  and, when another board filed the seed, "From `KEY`". A seed has no
  summary. More holds Edit while the seed is live, then Copy link.
- **The verbs sit in a Work card, not the header.** This is the one record
  page whose actions do: triage is a decision made after reading the
  request, so its verbs sit together with a sentence saying what each does,
  and the header carries More alone, with no main action. The Your call
  card is the state banner (the MMR-728 refinement) with `BannerActions`
  under its prose: the lane's dot, "Your call", and the seed's age, then the
  sentence, then the lane's verbs, the first of them the page's one solid
  button. Untriaged: Promote, Reject…, Park…. Promoted: Promote, Reject…;
  the lifecycle machine takes a promoted seed only to resolved or rejected,
  so it offers no park. Parked: Unpark, Promote. Ready to resolve:
  Resolve…, Promote, and the card takes the attention tone, as Blocked on
  you does, since that lane waits on the operator. Reject…, Park…, and
  Resolve… take their reason through the Reason pattern.
- **A settled seed says why.** Once the seed settles, the outcome banner
  stands in the card's place: the lane's dot and word, the date, the reason
  the seed's history recorded, and a "Became" fact that counts the spawned
  tasks and links each, a 44 target on a phone. A parked seed whose park
  gave a reason shows the same banner, titled Parked, with the parked verbs
  under it; a park with no reason shows the Your call card, as a task's park
  with no reason shows no banner.
- **Work, Details, and Timeline.** Work holds the card, the description,
  then _What came of it_: the spawned tasks and the tasks on any board that
  name the seed upstream, as stacked relation rows; an upstream row ends on
  "waits on it", or "named it upstream" once its task settles, so it never
  reads as a task the seed became. Details holds Facts:
  Kind, Requested by, Project, Filed, and Updated. Timeline folds the
  seed's filing and lane changes by day on the thread, each change with its
  reason and a promotion with the task it became; it has no composer,
  since a seed takes no notes.
- **Edit is the Form sheet.** More › Edit opens Title, Kind as a Segmented
  Control (Idea, Bug, Feature), and Description with Write and Preview. It
  replaces the inline edit form, and Save sends only the fields that
  changed.

`packages/host/src/test/seed-page.test.tsx` checks the header, each lane's
card and verbs, the outcome banner's reason and links, Details, the
Timeline, and the Edit sheet; `seed-page-lib.test.ts` checks the lane words,
the outcome, the timeline rows, and the Became summary.

## Refinement (2026-12-01, MMR-793 and MMR-794): every record edits on one sheet

Edit in an initiative's, phase's, or project's More opens a Form sheet in the
task edit sheet's layout (the MMR-731 refinement), so every record in the
console edits the same way. The operator picked variant A, "Two segments:
Finishes | Open-ended", from three mocks of Completion; a two-member design
review council reviewed it over three rounds. `packages/host/DESIGN.md` holds the
numbers, under Examples (Edit initiative and Edit phase, Edit project).

- **One Save for every sheet.** The task sheet's Save moves into one shared
  place: the shared model (`lib/record-edit.ts`) plans the writes and words
  their failures, and `useRecordEdit` (`lib/use-record-edit.ts`) runs them.
  Each record type brings its draft and the subset of writes it sends: a task
  the content update, tags, move, and grooming; a container the content
  update, tags, and a phase's move; a project the content update, the
  remote's own update (so an Engine refusal of the remote holds back nothing
  else), and tags.
  The rules are MMR-731's, unchanged: only what changed, one write after
  another, the sheet closing on the refetched record, and a partial failure
  keeping it open with the error under each failed field, the footer note,
  Close for Cancel, and what saved joining the snapshot. Title, Summary,
  Description, and Tags are one set of fields the sheets share
  (`components/record-edit-fields.tsx`).
- **When the connection drops mid-Save (MMR-796).** Under ADR 0013 §5's
  rule of no queued writes, a write Save reaches after the browser goes
  offline is not sent: it fails at once, its field's error reads "you're
  offline" (on a project's Remote, "Not saved: you're offline. Save again
  to save it."), and the partial-failure footer names what saved. Save
  closes the sheet only once the record itself has been read back, by a
  read started after the last write that supersedes any read already on
  its way; the other reads a write stales refresh in the background. When
  every write saved but the record's read fails, or pauses offline, the
  sheet stays open with the footer note "Saved, but the page didn't
  refresh. Save again to refresh it.", and Cancel reads Close; when a write
  also failed, the partial-failure note stands instead. The next Save with
  no field changed sends nothing: it reads the record again, or closes at
  once when a read in the background has already landed. Edit in More is
  disabled while the browser is offline and while a sheet's Save to the
  record has not read back; another write's refresh leaves it on. Edit is
  off from a Save's first write until the record reads back, even after the
  sheet and its page have gone; a record whose cached read was dropped and
  read again starts unlocked (MMR-842). The sheet
  takes its snapshot from the newest record the console has read when it
  opens, so it never opens on the values a write replaced.
- **An initiative's or phase's sheet.** Headed "Edit initiative" or "Edit
  phase" with the ID and saved title. Title, Summary, and Description, then
  Planning: Completion, a field Segmented Control (Finishes, Open-ended) for
  `open_ended`, with one help line, "Finishes rolls up to done with its last
  task. Open-ended stays open and keeps taking work."; a phase adds Target
  (optional free text; emptied, it clears) and Parent, a Record picker of
  its project's initiatives only, with no optional marker, since the Engine
  takes a phase under nothing else. Then Links: Tags. The sheet offers no
  size, priority, grooming, or external ref, which the Engine refuses on a
  container. More holds Edit, then _Edit direction…_.
- **A project's sheet.** Headed "Edit project" with "Project key `MMR`".
  Title (the project's name) and Description, then Links: Tags and Remote
  (optional, mono, help "A clone URL, or host/path such as
  github.com/owner/repo. Agents read the project’s code from it." since
  MMR-828, which saves the stored form as shown; emptied, it clears). A project's tags go through the same tag and
  untag calls as a node's, the project key as the id. The project form
  (MMR-743) keeps New project only; Project settings and its edit mode
  retire.
- **Archive project leaves the sheet for More.** The project sheet has no
  Lifecycle group. Archive project is the last row of the project's More,
  after a separator below Edit and _Edit direction…_. It runs at once, with
  no confirm (ADR 0015), raises the Undo Notice for 10 s, and returns to
  Home, as the Lifecycle button did (2026-12-08, MMR-916: Home only from the
  project's own pages; see the MMR-916 refinement below). As a More row it can no longer sit one
  Tab from Save on a phone. This supersedes the MMR-726 refinement's "a
  project's More holds Edit, which opens the project's settings".
- Edit and Archive project are disabled offline, as every More row is.

Considered and not picked for Completion: radio rows with a hint under each
(variant B), about 20 taller in Planning; and one Open-ended checkbox
(variant C), which leaves the unchecked state, a container that finishes,
unsaid on screen.

`packages/host/src/test/container-edit-sheet.test.tsx` and
`project-edit-sheet.test.tsx` check each sheet through its page's More: the
fields per type, the writes each sends, a partial failure, focus, and
Archive; `container-edit.test.ts` and `project-edit.test.ts` check the
writes a draft plans; `src/server/project-tags.test.ts` checks that the
Engine takes a project key as a tag target.

## Refinement (2026-12-02, MMR-846): New task on the Form sheet's Record pickers

New task drew its Home and Depends on with hand-built popups and its tags as
an unlabelled pill. It now uses the Form sheet's own controls, as the pattern
table maps them:

- **Parent is Edit task's Parent picker, and the project is fixed.** A task
  never moves to another project, so New task opened in a project names it in
  its context line and offers no Project field; the field labelled Parent
  (grouped by Initiatives and Phases) chooses where in that project the task
  goes. An initiative's parent is its project, so it shows no Parent. Only an
  opening with no project scope (the jump palette outside any project) adds a
  Project field, File a seed's Project picker, before Parent.
- **Depends on is the Record picker's multi shape.** It picks several records
  as task-ID chips, each with a "Remove MMR-N" button, at the Tags field's
  form size (32 chips, rows 44 apart on a phone and 38 on desktop); it has no
  chevron and no placeholder, and its list opens only while the box holds
  text, a pick clearing the text. The Combobox chips take a `field` size for
  it. Promote seed folds this field under a collapsible "Depends on" heading,
  as the form folds Signals, its field labelled "Tasks".
- **Tags is Edit task's Tags field.**
- **While Create runs, Project, Parent, Depends on, and Tags hold** with the
  rest of the form, and Retry deps writes against the created task, not the
  form's current Home.

Decisions MMR-q4 (overturned: the project is fixed and the field is Parent),
MMR-q5 (the multi shape), and MMR-q6 (Depends on stays visible; with the
project fixed the common form fits above Create) record the choices.
`e2e/authoring-sheet-controls.test.ts` checks the edges, heights, and focus
of these fields in Chromium.

## Refinement (2026-12-03, MMR-875): an option's detail shows whole, and the walkthrough says when it scrolls

The MMR-705 refinement clamped an option's detail to two lines (three from
`md`) and showed it whole only while its option was selected. Reading an
option then meant selecting it, and moving the selection reflowed the rows.
This refinement replaces that rule and the sentences that accepted the
reflow. The rest of the MMR-705 refinement stands. ADR 0043's MMR-705
refinement named the clamp as one of two things that contain a long detail;
it now names the skill's guidance alone.

Three names are used below. The **fixed top** is everything above a screen's
body: the offline notice when it shows, the header, and on a phone the
segmented bar. The **segmented bar** is the phone's progress under the title
row. The **reply bar** is the bar at the foot of a step or of the check
step.

- **Every detail shows whole.** A detail is never clamped, and no control
  opens or closes it. An option reads the same selected or not, apart from
  its radio and its text, which is `ink-bright` when selected. Selecting an
  option changes no row's height.
- **A detail keeps the meta measure.** It wraps at 440px with
  `text-wrap: pretty` at every width, as the console's help and meta prose
  does, so a long detail reads at about 70 characters a line wherever its
  column is wider than that: beside the rail, from a viewport of about 880.
  A narrower column, a phone's or a small desktop's, wraps a detail at its own
  width. Its line breaks still show.
- **The row is unchanged.** The whole row, the detail included, is still one
  label that selects its option, and the radio's name and description are as
  the MMR-705 refinement set them.
- **The Walkthrough shows the scroll cue.** A screen's body scrolls under the
  fixed top and, on a step or the check step, above the reply bar. Once the
  body has scrolled, the fixed top takes the pinned header's shadow. While
  the body runs on below the reply bar, the reply bar's hairline steps from
  `line` to `ink-ghost` in dark and to `line-bright` in light, and its top
  edge takes the upward shadow; both go when the body reaches its end. A
  body that fits shows neither. A screen with no reply bar (the done, empty,
  and loading screens) shows the fixed top's shadow alone, and gains no bar.
  This is the preview panel's cue, of which the Form sheet shows the top
  half. It belongs to the Walkthrough pattern, so every screen of a
  Walkthrough has it.
- **On a phone the segmented bar is part of the fixed top.** It sits on the
  header's `well-950`, 12 below the title row and 12 above the hairline that
  closes the fixed top, so scrolling text meets that hairline and never the
  segmented bar. The segments ahead of the current one draw in `line-bright`,
  which shows on that fill in both themes; `well-800`, their colour on the
  body's surface, is within a shade of `well-950` in light. The MMR-703 refinement placed the segmented bar under the
  header's hairline, on the body's surface; this revises that placement. A
  screen without a segmented bar, and every screen from `md` up, keeps its
  header and the hairline under it as they were. A phone's toast sits 8
  below the fixed top, which is where the MMR-703 refinement's "8 below the
  layer's header" now falls.

`e2e/walkthrough-layer.test.ts` checks in Chromium that an unselected
option's long detail shows whole, that selecting moves no row, and that the
cue shows and clears at both edges.

## Refinement (2026-12-03, MMR-771): the offline page drains hue and keeps light

This supersedes §7's "opacity is reserved for the offline full-page
demotion": the demotion is a filter, it covers a page's scroller and not the
frame around it, and this refinement sets its values.

- **The filter is `saturate(0.35)`, with no darkening.** It was
  `saturate(0.35) brightness(0.82)`. Measured in Chromium, the darkening
  never took `ink-dim` under the 4.5:1 that information text keeps on every
  well (the MMR-718 refinement), but it cost the dark page a third of that
  contrast (6.99:1 online, 4.84:1 offline), and an offline page is where the
  operator reads last-known data. Draining the hue keeps a neutral color's
  lightness, so every ink keeps its online ratio to within 0.1; a hued role
  moves by about 1 at most and none falls under its rule (DESIGN.md, Color
  roles, holds the figures).
- **The page's ground is inside the filter.** The scroller draws `well-900`
  itself. Before, the ground showed through from the body, outside the
  filter, so a card lost its hue and darkened while the ground behind it did
  neither: a light card drew darker than its page, and a dark card level
  with it. With the ground inside, a card and its ground lose their hue
  together, and a card stands off the page as it does online. The
  darkening does not return with it: computed from the tokens, light
  `ink-dim` on a darkened ground would be about 4.2:1.
- **The frame stays outside it.** The top bar, the sidebar, the offline
  banner, the version footer strip, a bar under the scroller (the Needs you
  page's, the MMR-723 refinement), and an open preview panel (the MMR-720
  refinement) keep their hue, as they did. A status can then draw in full
  hue in the sidebar or the panel and drained on the page at once; that is
  the frame reading as live beside a stale page, not a fault.
- **Which pages drain is unchanged.** Home, Needs you, Projects, and every
  record page drain. Doctor, Pair, the Settings pages, and the decisions
  walkthrough show the banner without it, as before.

The banner still carries the loud half of ADR 0013 §5's "visually demoted,
behind a persistent offline banner"; the drained page is the quiet half.
`e2e/offline-demotion.test.ts` checks, in Chromium and in both themes, a
card against the page and `ink-dim` on the page against their online
contrast, that the ground loses its hue, and that the bar under the page
keeps its own.

## Refinement (2026-12-03, MMR-873): the preview is a drawer over the page

> 2026-12-13, MMR-980 — From 1024px a press on a card's ID previews, and a double press or Enter on the card opens its record. See the MMR-980 refinement below.

The MMR-720 preview panel repeated its card: it showed the status line, the
title, a reason the card already gave, and facts. On desktop it also pushed
the page: from 1024 to 1599 the sidebar slid out, and from 1600 the feed
column re-centred, so opening a preview moved the console under the
operator's eye. The preview becomes a **drawer over the page** that shows more
of a task's record, and a card's ID becomes a link to its record. The
operator picked variant C, "Digest: the newest note leads", from three mocks;
a two-member design review scored its third round 9 from both reviewers.
`packages/host/DESIGN.md` holds the numbers, under Feed blocks, Preview
panel. The pattern keeps its name, the preview panel (`PreviewPanel`).

It overturns three MMR-720 rules, each marked where it stands: "A preview
offers no action the card does not", as far as it kept the record's
description out (the preview still adds no action); the non-modal desktop
panel and the three ranges in which the layout made room for it; and §8's
2026-11-22 amendment, under which the sidebar's exit and return and the
column's re-centre travelled with the panel's slide.

### The surface

- **From 768 up the preview is a 520 drawer from the right,** from the top
  bar's measured bottom (`--top-bar-height`) to the viewport's bottom. Its
  fill, left edge, and shadow are the MMR-720 panel's. It is a modal Drawer,
  as every other Sheet is: it holds focus until it closes, Escape closes it,
  and closing returns focus to the card that opened it.
- **It lies over a scrim of its own:** the overlay scrim's colour
  (`well-950`) at 45%, with no blur, over the page below the top bar. The
  top bar is not dimmed. Each theme keeps its one scrim colour. The dimmed
  page is inert, as it is under the standard scrim, so the text contrast
  rules, which bind live surfaces, do not apply under it.
- **Opening moves nothing on the page.** The sidebar stays, the feed column
  keeps its place, and the card grid keeps its columns. The drawer alone
  slides in and out, so the preview takes §8's sheet slide and nothing more.
  Under `prefers-reduced-motion` nothing slides.
- **A press outside the drawer only closes it.** The page under the scrim
  takes no hover. A press anywhere outside the drawer, on the top bar, a
  card, or a card's ID included, closes the drawer and does nothing else.
  There is no switching from card to card while it is open. A press on a
  notice is not an outside press: the notice acts, and the drawer stays
  open.
- **The selected card keeps its wash and ring under the scrim.** The drawer
  may cover it; the drawer's header names the record.
- **Below 768 the preview stays the modal bottom sheet** of the MMR-720
  refinement, with the new content.

What goes with the old panel: the three layout ranges; the preview room
(`preview-room.tsx`) that the shell read to make room; the selected card
scrolling into view after a reflow; the desktop panel's own Tab stepping
(`tab-order.ts`) and its listed limits, since a modal drawer holds focus as
every sheet does; and the click rules of a non-modal panel. The card grid's
container rule (two columns only when two cards of 300 fit) stays. It is a
rule about the grid's width, and the open drawer no longer changes that
width.
(2026-12-12, [ADR 0050](0050-desktop-task-list-width.md): desktop Tasks can have three columns, also unchanged by the drawer.
2026-12-13, MMR-971: desktop Tasks is a table; a row opens this same drawer and holds the selected marker while it is open.
2026-12-13, MMR-972: a desktop Tasks row opens the non-modal Inspector instead, which reuses this panel's content; the drawer stays for every other feed and the phone.)

### What a task's preview shows

A task's preview reads the task's record when it opens: its summary,
description, history, and notes. What the card already shows (the status
line, the title, the reason, the action, and Open) shows at once, before the
read answers.

**A task's preview has a reason only when its card waits on the operator,**
a card in the needs-you set. The Needs you deck and the Needs you page build
that reason today: "Needs an answer before it can start." then the
question, or "Blocked on you." then the hold reason, with no text after it.
It stays. Every other task card's preview has no reason, and `reason`
becomes optional in `Preview`. Today those previews set these, and each
goes:

- **Now** (Home, a scoped page, a delivery's page; `nowPreview` in
  `components/home-sections.tsx`): the status sentence ("In progress.
  Started 9m ago."), with no text after it.
- **Up next** (a scoped page; `upNextPreview` in
  `components/scoped-work.tsx`): the status sentence ("Ready. It can start
  now. Last moved 2h ago."), then the task's lede.
- **The Tasks list** (`taskPreview` in `routes/tasks.tsx`): the status
  sentence ("In progress. Last moved 2h ago."), then the task's lede.

The status sentence goes because the status line already gives the status
and the age, and the updates give the start. The lede goes because it is the
task's summary, or else the start of its description, which the About block
now shows. A seed's, a decision bundle's, and a stopped delivery's previews
keep their reason and the text after it.

The body's blocks, top to bottom, each left out when it is empty:

1. **The reason,** when the card has one, as the MMR-720 refinement sets it.
2. **The newest note in full,** when the card has no reason and the task has
   a note: a label line, "Note" and the note's age ("9m ago"), over the note's
   text. It is never cut.
3. **Earlier updates,** newest first, four at most, one line each: the time,
   the record timeline's own label for that entry, then the detail the
   timeline gives for it, if any, cut with an ellipsis at one line. Nothing
   is added that the timeline does not show. The labels are the ones
   `describeTransition` (`lib/timeline.ts`) gives a transition, such as
   "Started", "Queued", "Submitted for review", "Blocked", "Reparented", and
   "Dependency added", and the ones `components/node-timeline.tsx` gives its
   other entries: "Created" and a note's "Note" (`ThreadNote` in
   `components/patterns/feed/thread.tsx`). The detail is what the timeline
   shows after the label: a transition's detail, its session handles
   (`sessionRoles`, "Main harness/session"), and its reason, or a note's
   text. When a reason leads, every note is a row here, the newest too; when
   the newest note leads, it is not repeated here. When a reason leads, a
   row whose detail repeats the reason's text shows its label alone.
4. **About this task:** the summary when the task has one, then the
   description's first paragraph, whole. When the description has more,
   "Show the full description" opens the rest in place, rendered as the
   Work tab renders it (`TaskDescription` in `components/task-page.tsx`),
   and turns into "Show less".
5. **The facts,** the MMR-720 definition list.

When the card has no reason and the task has no note, the About block leads
without its heading, its opening text set as a lead is, and the updates
follow it. A `line` hairline separates the blocks.

States:

- **Loading:** the header, the footer, and the reason when the card has one
  show at once; a skeleton stands in for the rest.
- **The read failed:** "This task's details did not load.", then "Open still
  leads to its page.", then an outline _Try again_ that reads again. The
  footer stays.

The footer is unchanged: Open, then the card's action as the one solid
button. A seed's preview and a decision bundle's preview, which read nothing,
keep the content they have and take the new surface, as does a stopped
delivery's.

### Rules the design left to the contract

- **The read is the record page's.** A task's preview reads with the record
  page's own queries, `nodeQuery` and `annotationsQuery`
  (`api/node-queries.ts`), so the preview and the page share one cache
  entry and Open lands on a page already loaded. The feature layer makes the
  read and hands the preview its blocks and the read's state, so the pattern
  still reads no data of its own, as the three-layer rule requires.
  Offline (ADR 0013 §5), a record the console has read before shows from the
  persisted cache. A record with nothing cached shows the failed state rather
  than a skeleton that never ends, and the read runs again on reconnect, as
  every read does. _Try again_ is a read, not a write, so it stays live
  offline.
- **The description's first paragraph shows whole.** The first paragraph is
  the description's first top-level block, as the console's Markdown parser
  reads it, that is not a heading or a thematic break, whatever its length;
  a long one scrolls with the body. The headings and breaks before it stay
  in the rest that "Show the full description" opens, and a description of
  headings alone shows whole, with no disclosure. A link-reference or
  footnote definition is never the first paragraph, and each part renders
  with the description's definitions, so its references resolve
  (2026-12-08, MMR-914: a description holding a definition now shows whole;
  see the MMR-914 refinement below). The
  disclosure opens at once, with no height animation, as a day fold does
  (§8).
- **The body keeps the reading position and ends at its padding.** Opening
  the description moves no scroll: the first revealed line appears where the
  button was, and the button moves down with the text's end, so the body
  turns off the browser's scroll anchoring, which held the button still and
  scrolled the revealed text out of view. Closing it leaves the button in
  view with the opening above it. The body adds no bottom room past its
  padding, unlike a Form sheet: with a long first paragraph, the room that
  rested the end on a clean block left hundreds of pixels of empty body.
- **Focus inside the drawer is the modal Drawer's, at every width.** Opening
  moves focus to the title (`tabindex="-1"`), so a screen reader announces
  the record, and the title shows its ring only on `:focus-visible`. Tab
  then follows the drawer's document order: Close; every focusable control
  in the body in reading order, such as the Details region while the body
  overflows, a link in the leading note or in rendered prose, "Show the full
  description" or "Show less", and _Try again_ in the failed state; then
  Open; then the card's action. From the last control Tab wraps to Close,
  and Shift+Tab from the title or Close reaches the last. The phone sheet
  keeps the same order, as it is the same modal Drawer.
- **The page's keys wait while it is open.** The `s` seed capture and ⌘K or
  Ctrl K do nothing while any dialog is open (`lib/use-hotkey.ts`), and the
  drawer is one, as the desktop panel was.
- **A Notice shows above the scrim.** A toast raised while the drawer is
  open, such as a refused write from its footer, sits above the scrim and
  the drawer in the top layer, as UI SDK's Toast does over a modal dialog.
  Its Undo, Retry, and Dismiss take a pointer, and F6 reaches it from the
  keyboard. On desktop it keeps clear of the drawer as it kept clear of the
  panel (`clearOfPanel` in `notice.tsx`), its width ending 20 short of the
  drawer's 520; at its narrowest, 208 at 768 and at 1024 beside the sidebar,
  its text wraps. A press on the toast is not an outside press, so the drawer
  stays open. The shell still learns that a desktop drawer is open, for
  this alone. On a phone the toast keeps its place under the top bar.

### The card's link

From 768 up, on every device, the ID in a card's status line is a link to
the record's page. It reads as the plain ID until the card is under the
pointer or holds keyboard focus; then it shows in `accent-foreground`,
underlined. On a touch screen at that width, a tap on the ID opens the
record. It leads where the preview's Open leads
and takes Open's accessible name ("Open LM-708"), so it exists on every card
kind that shows an ID: a task's, a seed's, a stopped delivery's, and a
decision bundle's, whose ID is the delivery's ("Open FLT-d2") or the
project's key ("Open MMR"). Its 36 target lies inside the card's padding and
above the card's stretched target. The ID comes first in the card, so the
link is first in its tab order: the link, the stretched target, then the
card's own button. Nothing else is added to the card, and the age stays.

Below 768 the ID is plain text, and Open stays in the preview's footer.

### The Needs you deck and page with a modal preview

The MMR-721 and MMR-723 rules about the open preview keep what can still
happen:

- **The preview follows its card.** When the previewed card leaves on a
  refetch, the drawer closes and focus follows the deck's or the list's
  rules for a card that left. On desktop the deck still shows the page that
  holds the previewed card, which anchors it.
- **What can no longer happen.** The pager and the arrow keys sit under the
  scrim or outside the drawer's focus, so no page turn, swipe, or switch
  happens while the preview is open, on desktop as on the phone. Focus cannot
  rest on one card while another card's preview is open, so the open preview
  alone anchors the deck. A write from the footer stays in flight after the
  drawer closes, and the operator turns the page only once it has closed.
- **The grid no longer narrows.** The deck keeps its two columns, and the
  Needs you page's sections keep theirs, while the drawer is open. The
  page's _Work through all_ bar keeps its place under the scrim, and the
  drawer lies over its right end.

### Considered and rejected

- **Removing the preview, so a card's tap navigates:** the operator kept the
  preview and had it show more than the card, so a feed is read without
  leaving it; the card's ID link is the direct way to the record.
- **A 480 drawer with no dimming that switches from card to card** (variant
  A): the summary, the three latest updates cut to three lines, and the
  description folded to seven lines. The operator picked variant C over it.
- **A 640 drawer over the standard blurred scrim, showing the whole record**
  (variant B): the Edit sheet's width, with the full description and every
  recent update in full, in the record page's order. The operator picked
  variant C over it.
- **An Open button in place of the card's age on hover** (variants A and B):
  it hid the age and added a control to the card. The ID already names the
  record, so it becomes the link, and the age stays.
- **A link to the record's page for the full description:** a second route
  to where Open leads. The disclosure opens the rest in place.
- **Cutting the description by a line count:** a line count can end
  mid-sentence. The first paragraph shows whole.
- **Cutting a long first paragraph at a sentence's end within 600
  characters:** finding a sentence's end in Markdown source needs an inline
  parser of its own, and the body scrolls.
- **Lifting the selected card above the dim:** the drawer may cover the
  card, and its header names the record.
- **A second scrim colour for the light theme:** each theme keeps one scrim
  colour; the drawer's scrim is the overlay scrim's colour at a lower
  strength.

## Refinement (2026-12-04, MMR-868): the brief reader, the margin citation list, and the paged reader

> 2026-12-12, MMR-970 — [ADR 0050](0050-desktop-task-list-width.md) puts Brief and its unread dot in project navigation from 1024px.

A project's daily brief ([ADR 0048](0048-the-daily-brief.md)) reads on its
own tab of the project page (ADR 0013's MMR-868 refinement). The operator
picked variant B, "The brief has its own tab, read like a short paper", from
three mocks, after a design review. Two shapes the pattern set did not hold
come with it, the **margin citation list** and the **paged reader**, and the
Walkthrough's segmented bar gains a neutral tone.

### The brief on a desktop

- **The tab reads as one column.** Its header holds the brief's name
  ("Thursday's brief", 21 / 28, 700, `ink-bright`) over a meta line that says
  when and by which model it was written, and from the board as it stood
  when (13 / 20 `ink-dim`). The brief switch sits at the header's right.
- **A piece is a claim and its support.** Its lens leads, the lens's 16 glyph
  in `ink-dim` 8 before its name (13 / 20, 600, `ink-bright`). The claim is
  21 / 28, 700, `ink-bright`, 8 below. Its support is reading type, 16 / 25
  `ink` with `text-wrap: pretty`, 12 below, on a measure of 600 at most.
  Pieces are 28 apart vertically, with a `line` hairline between them and
  under the header.
- **The strip closes the tab,** under a hairline: "Since Wednesday's brief:"
  in 13 / 20 `ink-dim`, naming the previous brief by the day it was
  written, then each count, zero included, as an underlined
  `accent-foreground` link, 500, whose hit area is 36 tall from 768 and 44
  on a phone. A project's first brief has no strip.
- **The brief switch follows the Switch's rule** (the MMR-712 refinement):
  a refused write returns it to the saved position and says why in a polite
  line under it. It is disabled while the page is offline.

### The margin citation list

The records a piece rests on, beside it. It is the brief's own block, and
any later page that shows cited records beside prose uses it.

- **From 768 up it is a 240 margin** 48 right of the piece, behind a `line`
  rule on its left with 16 inside it. "Rests on" heads it (13 / 20
  `ink-dim`). Each record is a row 6 above and below: its ID in mono,
  `accent-foreground` and underlined, over its title in 13 / 20 `ink`,
  clamped to two lines. The row runs to the rule, so its focus ring clears
  the ID.
- **On a phone it follows the support,** 20 below, as rows 44 tall at least
  with a `line` hairline above each: the ID in an 80 column, the title
  beside it, clamped to two lines.
- **It shows four records from 768 and three on a phone;** the rest wait
  behind the feed's disclosure ("3 more records", `ShowMoreButton` with
  `expanded`), which opens them in place.
- **An ID opens its record in the preview drawer** (the MMR-873
  refinement), and the drawer's Open leads to the record's page. A task's,
  phase's, or initiative's preview leads with its status and any other
  record's with its kind ("Artifact"). A task's preview reads its record, as
  a feed card's does, and a seed's is the seed's own preview; a record with
  no preview block of its own shows its head and Open. The row is the target,
  the ID and the title together, with the ring on `:focus-visible` and the
  title's ink stepping to `ink-bright` under the pointer.
- **A record that no longer resolves stays listed.** Its ID is plain mono
  `ink-dim`, not a link, and "No longer on the board" stands in its title's
  place, 13 / 20 `ink-dim`. A record the read has not answered yet shows
  its ID and a skeleton title.

### The paged reader

A phone reads a brief one piece to a screen.

- **Under the tab's header, a meta and position row:** the brief's day and
  time ("Thursday, written 07:02"), and "1 of 4" at the right, its index
  600 `ink-bright` and tabular. The position is a polite live region.
- **The Walkthrough's segmented bar follows, in its neutral tone:** done
  pieces in `ink-bright` at 55%, the current one in `ink-bright`, the ones
  ahead in `line-bright`. It sits 4 under the row and 16 above the piece.
- **A bar pins to the bottom of the scroller** on every piece, a short one
  included, `well-850` with a `line` hairline over it, 12 inside: Previous (44 square) and Next (44 square)
  around the piece's outline action, which wraps its label in the bar. A
  piece with no action keeps its arrows in place, and a one-piece brief
  shows no bar and no arrows. The bar sits after the content, so the last
  piece's records and the strip clear it when the page has scrolled to its
  end, and a control the page scrolls to, such as a citation focused from
  the keyboard, stops above it with its ring. An arrow at an end is `aria-disabled` with the deck's end look, so
  focus never drops.
- **The bar belongs to the reader** (2026-12-09, MMR-906): it pins to the
  scroller's bottom once the reader's top is in view, at every viewport
  height, a phone in landscape included. While the project's header keeps
  the reader below the fold, as on a short landscape load, the bar is below
  the fold with it, so it never covers the header's actions or the tabs,
  and never offers to turn a piece that is not on screen.
- **Turning a piece** shows the next one at the top of the reader, scrolling
  the page toward the meta row: to the top of the scroller, or as near as
  the page's end allows, which still shows the piece from its start
  (2026-12-09, MMR-906: on every turn, not only when it had passed above,
  since in a short view the meta row can be in view while the piece under
  it is under the bar).
- **On a phone the strip follows the last piece.**

### The brief's states

- **No brief yet:** with the switch on, "The first brief is written
  tomorrow morning."; with it off, "Daily briefs are off. Turn the switch
  on to get a brief each morning." Both 14 / 23 `ink`.
- **A brief with no pieces:** its meta line, then "Nothing on the board
  stood out this morning." (or "on Thursday" when it was not written
  today), then the strip. With the switch off, the note below heads it.
- **The switch off with a brief:** "Daily briefs are off. The last brief
  stays below." over the full reader.
- **A failed run:** the state banner (the MMR-728 refinement), its dot
  `status-blocked`, says the morning's brief did not finish and why, over
  the last good brief in the full reader.
- **An earlier brief on its own page** (`/p/KEY/bN`, not the latest):
  "An earlier brief. Read the latest brief" in 13 / 20 `ink-dim` under the
  meta line, 16 under the switch row on a phone, its link
  `accent-foreground`, 500, underlined.
- **A newer brief on the tab:** the tab keeps the brief it first showed
  (ADR 0013's MMR-868 refinement), and "A newer brief was written. Read
  the new brief" (or "A brief was written." when the tab showed none) sits
  where the earlier brief's line does, its link to the newer brief's page.
- **The tab's unread dot** is a 7 `accent` dot 6 after the tab's label,
  while the project's latest brief has pieces and is unread. It carries
  the word "unread" for assistive technology.
- **The read mark** (2026-12-09, MMR-906): the console has shown the
  operator a brief's pieces (ADR 0048) once a piece's claim is wholly in
  view: inside the scroller's visible area and, on a phone, clear of the
  paged reader's pinned bar. A claim taller than that area counts once it
  fills it. Any piece counts: on a phone the piece on screen, from 768 any
  piece in the column. This holds on the tab and on the brief's own page.
  Rendering the pieces below the fold does not mark the brief. The mark is
  sent while a claim is in view and the page is online. While the page is
  offline nothing is sent and nothing waits (ADR 0013 §5); a claim still in
  view when the page is back online is shown online, so the mark is sent
  then. The mark is sent once for the brief's id, and a failed mark is sent
  once more on a later render, never in a loop.

### Considered and rejected

- **Citation chips under a piece** (variants A and C): bare IDs in pills
  said nothing until opened. The margin shows each record's title.
- **The brief as a feed section on Work** (variant A), and **a digest on
  Work with the brief on its own page** (variant C): the operator picked
  the tab.
- **A swipe to turn a piece:** the Needs you deck's swipe track lays its
  slides side by side, so a short piece would take the tallest piece's
  height. Previous and Next turn a piece; a swipe can follow when a track
  pages slides of their own heights.

## Refinement (2026-12-04, MMR-869): the inbox is a framed Row group with a detail line

> 2026-12-12, MMR-970 — [ADR 0050](0050-desktop-task-list-width.md) changes the Inbox position on project pages from 1024px.

The inbox (ADR 0048; ADR 0013, MMR-869 refinement) is built from the design
picked in MMR-866, variant B, and reviewed there. `packages/host/DESIGN.md`
holds its numbers, under Pages and Feed blocks.

- **The page head is Home's:** the title "Inbox" and one sentence, "3
  unread briefs, newest first." ("1 unread brief." at one, which has no
  order to name), over a hairline.
- **The list is one framed Row group,** one door per brief, newest first:
  the project's key in the key column, its name in ink, and under the name
  a **detail line**, 13 / 20 `ink-dim`: "4 pieces, written 07:02". A brief
  written before today names its day: "written yesterday, 07:05",
  "written 28 November, 07:03". The row shows no count; the chevron closes
  it. The group frames because the page has no other block, and a frame
  gives the doors one surface on a phone and a desktop alike.
- **The detail line is a named option of the Row group,** not a new row:
  a row with one is 12 above and 12 below its two lines, and its key and
  chevron sit on the name's first line. A long name wraps to two lines, as
  the Row group's name does, and the detail line follows under it. This
  extends the group the way `lead` (MMR-727) and the columns (MMR-790) did.
- **The empty inbox is one quiet line,** "No unread briefs.", under the
  title alone, with no summary sentence or hairline, as the Needs you
  page's empty state is.
- **The sidebar's Inbox row** is a door 36 tall beside the page and 44 in
  the drawer, 8 radius, 12 sides, set apart from the container list's rows:
  a 16 inbox glyph in `ink-dim`, "Inbox" in `text-label` 600 `ink-bright`,
  and the unread count at its right in 13 / 20 400 `ink-dim`, never the
  attention hue, since an unread brief does not wait on the operator. It
  sits 12 under Jump to and 12 over the switcher. On the inbox it takes the
  container list's selection treatment: the `accent/10` wash and the 1px
  `accent` inset ring.

## Refinement (2026-12-04, MMR-870): a piece's action and the action drawer

A daily brief piece with an action ([ADR 0048](0048-the-daily-brief.md))
shows a button that opens its action prompt in the **action drawer**, from
the design picked in MMR-866 (its shared view) and reviewed there. The
drawer is Launch in T3's Form sheet (the MMR-743 refinement) with a field
before the launch settings, so it is the second use of one form, not a new
pattern. ADR 0040's MMR-870 refinement holds what Start sends;
`packages/host/DESIGN.md` holds the numbers.

### The button

- **It is the piece's outline action, labelled with the action statement.**
  From 768 it sits under the piece's support, at the start of the column. On
  a phone it sits in the paged reader's bar between Previous and Next, as
  wide as the space between them, its label wrapping there; a one-piece
  brief, which shows no bar, sets it under the piece's support, as from 768.
- **A piece with no action shows no button,** and Previous and Next keep
  their places.
- **When T3 cannot start a thread, the button is disabled and a line under
  it says what is missing,** as Start in T3's disabled row says it: T3 not set up
  on this host, a setting that is wrong, the connection ended (with
  _Reconnect T3_), T3 not answering (with _Try again_), no git remote, or no
  T3 system with the project; offline with nothing read, that the browser is
  offline. _Reconnect T3_ and _Try again_ are text buttons, as a strip count
  is. The disabled button names the line with `aria-describedby`.
- **The mock drew no mark on a piece that was started,** so a piece does not
  show one. A started thread is reached from the notice's _Open in T3_.

### The action drawer

- **Title: the action statement. Context line: "From the brief `MMR-b12`,
  Thursday",** the brief's id in mono and the day it was written.
- **Prompt leads the form,** before System, Project, Model, its options,
  Runtime, and Advanced, which read as Launch in T3's do. It is the
  `FormGrowTextArea` with no line cap, so the whole prompt shows and the
  field never scrolls inside itself; its help reads "Sent as the thread's
  first message, as it reads here." It holds the commit while it is blank,
  and past 8,000 characters its error says how long it is.
- **The footer note reads "Starts a new T3 thread. Nothing is filed on the
  board."** The commit is _Start thread_. On a phone the sheet is full
  screen, as every Form sheet is.
- **The sheet opens on the prompt with the caret after its last
  character.** UI SDK's opening focus selects an input's value and gives a
  textarea a plain focus, which leaves its caret before the first
  character; the Form sheet puts the caret after the value in both, so a
  first keystroke adds to the text. This applies to every Form sheet that
  opens on a textarea. A field taller than the body does not scroll to its
  caret on opening: until the first key, press, or wheel, the body rests on
  the field's own rest, its label a field gap below the header, so a long
  prompt never opens with its label hidden.
- **A start that does not start a thread keeps the sheet open,** the text
  as the operator left it, and the footer note says what happened in the
  danger ink ("T3 didn't answer. Start thread again to retry."). A thread
  that starts closes the sheet with a notice, "Thread started on asgard.",
  and _Open in T3_.
- **At 390 × 844 the 1,200-character prompt and every setting can be
  reviewed above the pinned commit** by scrolling the body; System's value
  is mono at both widths.

## Refinement (2026-12-08, MMR-935): a preview's text is the Engine's lede

The MMR-720 refinement says a seed's preview text is cut at the end of a
sentence, never mid-sentence. The console could not keep that rule alone: it
receives the lede already cut, and cannot tell a lede the Engine cut from one
its author ended with an ellipsis.

- **The Engine makes the cut.** The preview shows the stored lede as the
  Engine derives it ([ADR 0021](0021-seed-lede-derived-and-capture-grammar.md),
  MMR-935 refinement), and the console does not cut it again.
- **At a sentence's end, without an ellipsis,** when the last whole sentence
  within the 240-character budget keeps at least 120 characters.
- **At a word, with an ellipsis,** otherwise: when no whole sentence fits, or
  when the sentence cut would leave only a short opening line. The ellipsis
  is the sign that the text runs on, so this case is mid-sentence by design.

`packages/host/DESIGN.md`'s "Text after the reason" row says the same.

## Refinement (2026-12-08, MMR-911): an Action menu sheet's heading and Cancel

This refines the Action menu paragraph and the MMR-726 More rules for the
phone sheet. It applies to every Action menu sheet, not only a record's More.

- **One left edge.** The sheet's heading sits on its rows' inset, 20 from the
  sheet's edge, so the heading and the row labels start together.
- **Cancel is set apart.** A separator falls between the last group and the
  Cancel row, as between any two groups. A sheet with no entries draws none.
- **A project's heading names its key.** A project's More sheet reads
  "Project key KEY" under its title, as the project's edit sheet's context
  line does; every other record's sheet keeps its bare ID.

`packages/host/DESIGN.md`'s More row and its Form sheet side padding row say
the same.

## Refinement (2026-12-08, MMR-914): a description with a definition shows whole

The MMR-873 refinement splits a description into its first paragraph and a
rest that "Show the full description" opens, and renders each part with the
description's definitions so its references resolve. Rendered apart, each
part numbers its footnotes from 1, and a footnote both parts cite renders
twice with the same element ids, so a split cannot render what the whole
description renders when it holds a definition.

- **A description that holds a definition is not split.** When it holds a
  link-reference or footnote definition, at any depth and outside code, the
  preview's About shows it whole, as the Work tab renders it, with no "Show
  the full description".
- **Definitions alone show nothing.** A description of definitions alone,
  or of quotes and lists that hold only definitions, renders nothing, so
  About shows only the summary, or is left out.
- **Every other description splits as before.** Its first paragraph shows
  whole, and the rest opens in place.

`packages/host/DESIGN.md`'s Preview panel rule "The description's opening
shows whole" says the same.

## Refinement (2026-12-08, MMR-916): Archive project returns to Home only from the project's pages

The MMR-794 refinement says Archive project raises the Undo Notice for 10 s
and returns to Home. An archive is a round trip, and the operator can move
before it lands.

- **The Undo Notice always shows.** It appears when the archive lands,
  wherever the operator is then, and its Undo still unarchives the project.
- **Home only from the project's own pages.** The console returns to Home
  when the operator is still on one of that project's pages (`/p/KEY` or
  `/p/KEY/…`) as the archive lands. An operator who has moved to another
  project or a page outside any project stays there.
- **A refused archive shows its refusal only.** No Undo Notice, no move, and
  Archive project is offered again.
- **Archive project stays held while an archive is in flight,** on every page
  of that project, including one opened again before the archive lands.

`packages/host/DESIGN.md`'s Project edit sheet row says the same.

## Refinement (2026-12-09, MMR-958): the question walkthrough

A question, a task whose grooming state is _needs answers_, is in the
needs-you set beside the decisions (MMR-615 refinement), but it was answered
in a Reason dialog (`GroomingAnswerDialog`) while decisions have the
walkthrough. The **question walkthrough** answers one task's question in the
decisions walkthrough's form: one question per screen, then a closing step
that makes the grooming call, then one _Send_. It is a separate walkthrough
from the decisions walkthrough, on the same Walkthrough pattern and parts.
Where this section says nothing, the MMR-703 refinement's rules hold with
"question" for "decision": the surface, Close and the browser's Back, the
offline notice, toasts, focus, the double-click guard, and the phone and
desktop layouts.

### Where it opens

- `?mode=questions` on a task's page (`/p/KEY/SEQ?mode=questions`) opens the
  walkthrough of that task's question. The task page's `mode` takes no other
  value, and the page drops one it does not know.
- **Every _Answer…_ opens it**: a question's card in the Needs you deck on
  Home and on a project's, initiative's, or phase's work page, its card on
  the Needs you page, its preview's footer action, and the focus queue. The
  Reason dialog for answering a question retires.
- _Answer…_ is now navigation, not a write. Like _Review N decisions_, it
  stays live offline and while another write is in flight, and the
  walkthrough's own writes follow ADR 0013 there.
- **The return.** Opening carries the walkthrough mark (MMR-714) with the
  task's ID as its name, so Close returns focus to the _Answer…_ that opened
  it. A question card's _Answer…_ is a return target as a bundle's button
  is, named by its task's ID: the deck resolves it (MMR-721 refinement, _A
  walkthrough's return_) and the Needs you page's button carries
  `data-walkthrough-return` (MMR-723 refinement). The done screen's _Back to
  KEY-SEQ_ is the walkthrough's link back to its own page, the task's page, and
  follows the MMR-704 refinement's link rule: it goes back one history entry
  only when the walkthrough opened from the task's own page, and otherwise
  replaces the walkthrough with the task's page.
- **From the focus queue,** _Answer…_ leaves the queue for the walkthrough.
  Close returns to `/?mode=focus`, where the queue opens a new pass (ADR
  0013, MMR-476 refinement): a question answered there is no longer in it,
  and the pass starts again at its first decision. This replaces ADR 0013's
  "Acting advances to the next decision" for a question.
- A tap on a question's card still opens its preview (MMR-720); only the
  button opens the walkthrough. Decision cards are unchanged.

### The steps

- The task's question is its latest note while it needs answers, as the
  needs-you reads give it. The walkthrough splits it into steps when it
  opens:
  - Each top-level item of a Markdown list in the note, numbered (`1.` or
    `1)`) or bulleted (`-`, `*`, or `+`), and not inside a block quote, is
    one step, in order. A line that continues an item, and a list nested
    under it, belong to that item.
  - The note's text outside the list items is its **context**. It shows on
    each step under "From the question note", unless it is only one line
    ending in a colon, which is a lead-in such as "Open:" and shows nothing.
  - A note with no list item is one step: the whole note is the question,
    with no context block.
- The split is fixed when the walkthrough opens. With two or more questions
  the steps are the questions, then the closing step. With one question
  there is one screen, which carries the grooming call and commits directly
  (_One question_, below).
- The header shows the task's title and ID, then the progress as "N of M",
  counting questions only, or "Check and send" on the closing step; a
  one-question screen shows no progress. On a
  phone the segmented bar has one segment for each step, the closing step
  included when there is one.

### A question step

Top to bottom:

- A meta line: an attention dot and "Question", the question's age, and the
  task's ID.
- The question, as the step's heading.
- **About this task**, a disclosure, closed when the step shows. Open, it
  shows the task's summary and its description's opening with _Show the
  full description_, in the preview's About roles (MMR-873 refinement). It
  is absent when the task has neither.
- The context block, when the note has context.
- The choices, a radio group named "Your answer to KEY-SEQ", nothing
  selected on arrival unless a draft holds a choice. Two rows, and the row
  that opens a box is last:
  - **Leave it open**: "It waits on the last step, where it can stay on the
    task as an open question." On a one-question screen: "Skip the answer.
    Your grooming call decides whether the question stays open."
  - **Answer it**, which opens a "Your answer" box below the row. It starts
    three lines tall and grows with its text. A blank answer counts as no
    answer.
- The choice is **complete** when Leave it open is selected, or Answer it
  with an answer that is not blank.

With two or more questions, the reply bar of a question step:

- Its effect line follows the choice: with none, "Leave it open or answer it
  to continue."; with a blank answer, "Write your answer, or leave it open,
  to continue."; with Leave it open, "Nothing is saved for this question.";
  with an answer, "Kept as a draft until you send."
- The step's button, the surface's one solid action, writes nothing and
  moves on. It is disabled until the choice is complete. It reads "Leave
  open and continue" or "Answer and continue", and on the last question
  "… and review".

### The closing step

- **Check your answers** lists each question with its outcome word and a
  _Change_ link that returns to its step. "Answered" (600, `done` green)
  leads the answer; "Left open" (600, attention violet) stands alone. While
  _Groomed_ or _Not groomed_ is chosen, a left-open question's word reads
  "Dropped" in `ink-dim`, since Send drops it.
- **Your grooming call**, a radio group, nothing selected on arrival unless
  a draft holds a call. Three rows, the row that opens a box last:
  - **Groomed**: "Understood well enough to run. The questions left open are
    dropped."
  - **Not groomed**: "Return the task to grooming. The questions left open
    are dropped."
  - **Still needs answers**: "The questions still open become the task's
    next question." It opens a "Questions still open" box. While it is
    empty, it fills with the questions left open as a numbered list as soon
    as it is open and a question is left open, whichever comes first. Each
    question reads in the list as it did in the note: a question indented
    with tabs has its number padded so each tab keeps its width (MMR-1028). The
    operator may edit it, and text in it is never replaced. Its help reads "Filled from the N questions you left
    open." when it was filled.
- The call is **complete** when Groomed or Not groomed is selected, or Still
  needs answers with a box that is not blank.
- Under the call, a `well-850` box says what _Send_ does, the same in every
  state: "Sending sets the grooming of KEY-SEQ and saves your N answers with
  it as one note.", or "Sending sets the grooming of KEY-SEQ." when no
  question is answered.
- The reply bar's line, 8 above _Send_, follows the call. With an answer:
  "Saves N answers and sets Groomed." or "Saves N answers and sets Not
  groomed.", then "Drops M open questions." when any is left open; or "Saves
  N answers and sets Needs answers. The open questions become its next
  question." With no answer each starts "Sets" in place of "Saves N answers
  and sets". With no call: "Make the grooming call to send."
- **Send N answers** ("Send 1 answer") commits. With no question answered it
  reads **Set grooming**. It is disabled until the call is complete.

### One question

A task whose question splits into one step has one screen: the question
step's parts, then _Your grooming call_ as the closing step has it, with no
_Check your answers_ list, no closing step, and no closing entry in the rail
or the segmented bar.

- The reply bar's line reads the question step's line while the choice is
  not complete, then "Make the grooming call to send." while the call is not
  complete, then the closing step's line for the call.
- Its commit, the screen's one solid action, reads "Send answer" when the
  question is answered and "Set grooming" when it is left open. It is
  disabled until both the choice and the call are complete.

### The write

_Send_ (or the one-question commit) makes one `groom` write. Nothing is
written before it. The write sets the chosen grooming state and carries a
note, recorded as one of the task's notes with the state, so the answers and
the call land together or not at all.

- **The answers record** holds each question in the split's order: the
  question as a bold paragraph, then its answer as a block quote, or for a
  question left open the line "Left open." It starts with "Answers:". No
  part of it is a top-level list item, so it never splits into steps.
- **Groomed** and **Not groomed** carry the answers record as the note, or
  no note when no question is answered.
- **Still needs answers** carries the "Questions still open" box's text,
  then a blank line and the answers record when any question is answered.
  With the record after it, a box that holds no list item goes as one list
  item. The task's next question is that note: its list items are the open
  questions, and the answers record is their context.
- A refused or failed write changes nothing: its toast shows, the screen
  stays with every answer and the call, and focus returns to _Send_ or the
  one-question commit as the MMR-703 refinement returns it.
- A write in flight disables _Send_ or the one-question commit, Back,
  _Change_, and Close, and the commit reads "Sending…" until it settles.
  Offline disables the commit, with the line "You're offline. Send works when
  the connection is back."; moving between steps still works.

### A question that changes while open

The walkthrough keeps the question it opened with. When the live read shows
the task no longer needs answers, or its latest question is different
(answered or groomed elsewhere), every step shows "This question no longer
waits on you" in place of its choices, and _Send_ (or the one-question
commit) reads "Nothing to send" and is disabled. The steps stay readable.
The draft is kept until the next opening drops it. A question this
walkthrough's own _Send_ is writing counts as unchanged until the write's
result shows, as the MMR-703 refinement counts decisions in flight.

### After Send

The done screen replaces the steps. Its heading is "Answers recorded", or
"Grooming set" when no question was answered. Under it:

- Each question with its outcome, and the grooming call that was set.
- The next question waiting: the first question in the review read's
  `queue`, the needs-you order the focus queue uses, on another task. It
  reads `KEY-SEQ has N questions for you` ("1 question"), with _Answer it_,
  which opens that task's walkthrough. Without one, this part is absent.
- _Back to KEY-SEQ_, the link back to the task's page, by the rule in _The
  return_.

### Drafts

- The choices, the answers, the call, and the open-questions box are kept in
  the browser's local storage under the task's ID with the question's text,
  as they change, and restored when the walkthrough opens again on the same
  question.
- A draft whose question text differs from the task's latest question when
  the walkthrough opens is removed. A recorded _Send_ removes its draft; a
  refused or failed one keeps it.
- Storage that is missing or refuses a write is ignored, as for decisions.

### Phone and desktop

- The rail lists the questions, then the closing step when there is one. An
  answered question shows a check, "Answered", and its answer, clamped to
  two lines; a left-open one shows a dash and "Left open", or "Dropped" in
  `ink-dim` while _Groomed_ or _Not groomed_ is chosen. The current step
  takes the attention wash.
- Controls take the 44px phone touch target, including _Change_, _About
  this task_, _Show the full description_, _Answer it_ on the done screen,
  and _Back to KEY-SEQ_.

### What this revises

- The MMR-721 refinement's "_Answer…_, which opens the existing answer
  dialog unchanged", its _Previews, writes, and the answer dialog_ rule for
  the answer dialog, its _Offline_ rule for _Answer…_ on a card, and its _A
  walkthrough's return_ rule that the name matches bundle cards only: a
  question's card is now an entry to this walkthrough, live offline, and a
  return target by its task's ID.
- The MMR-723 refinement's "The answer dialog's return" and its
  return-target attribute on a bundle's button only: the walkthrough mark's
  return applies, and a question's button carries the attribute too.
- The MMR-736 refinement's pattern row "Grooming dialog, answer mode":
  answering a question is the Walkthrough.
- ADR 0013's focus queue "Acting advances to the next decision" and its
  work-page rows that "act in place with _Answer…_ on a question": _Answer…_
  opens this walkthrough.
- `packages/host/DESIGN.md`'s Card button row no longer lists _Answer…_ as a
  write button.

## Refinement (2026-12-13, MMR-979): desktop Artifacts, the wide Artifact row and the reading page

From 1024 px, where the sidebar sits beside the page
([ADR 0050](0050-desktop-task-list-width.md)'s `SIDEBAR_BESIDE`), the
Artifacts list and an opened artifact spend the desktop's width on what
they used to truncate or hide behind tabs, and keep the reading text at its
measure. The operator picked variant B3, "Wide day folds, and a reading page
with a margin", from three mocks, after three rounds of design review.
Below 1024, the phone and 768–1023 keep the MMR-725 list and the MMR-815
page. `packages/host/DESIGN.md` holds the numbers, under Feed blocks (Day
fold), List page, and Artifact page.

### The list

- **The Artifacts list is a working list.** From 1024 it takes the page's
  width between the sidebar and the 20 gutters, as desktop Tasks does, and
  the 900 column no longer caps it. Its search, Filter and the chips a link
  carries share the compact toolbar row of the MMR-971 refinement, 8 under
  the count line, and the day folds start 16 under it. New task is the
  page outline beside More: the view has no action of its own, so it keeps
  no solid button.
- **The Artifact row has a wide option.** The day folds stay, since an
  artifact is an archive entry scanned by day. Each row is four tracks: the
  empty 16 column, so the title stays on the day label's edge; the title,
  which wraps, over the kind as a word in `ink` and the other tags as sans
  `Badge` chips; the _On_ column; and the time. The _On_ column leads with
  "On" and names the records by ID and title, one a line, each truncated:
  two, then "and N more", or all three when three are attached, since "and
  1 more" would take the line the record fits on. A record the project tree
  cannot place (a seed, or a record of another project) shows its ID alone.
  Below 47.5rem of row, at 1024, the _On_ column and the time narrow and
  the tags step aside; the kind stays.

### The reading page

- **An opened artifact reads as one page, with no tabs.** It replaces the
  MMR-815 page's Content, Attached to and Details tabs from 1024: under the
  record header a `line` hairline, then 24 below it the body beside a
  margin. Nothing about the artifact waits behind a tab, and a `?tab=` in
  its URL shows the same page.
- **The body is Reading prose.** The markdown body sets at 16 / 25 with
  `text-wrap: pretty`, at most 600 wide (440 at 1024), in `MarkdownBody`'s
  own treatments: inline code in plain mono `code` ink and fenced blocks on
  the machine ground. A wide table takes its content's width, each cell
  wrapping past 320, and scrolls sideways inside the measure rather than
  crush its columns, as a fenced block's long line does. A body with
  nothing in it reads "No content." in the same place.
- **The record margin is the Brief tab's.** The prose-and-margin grid of the
  MMR-868 refinement becomes a pattern for a record page: a 240 margin 48
  right of the prose, behind a `line` rule, 16 inside it, its groups one
  under another, each headed in the margin's voice (13 / 20, 600,
  `ink-dim`, a count 8 after it at 400) and 20 above and below a hairline
  between groups. An artifact's groups are _Attached to_, hidden when it is
  attached to nothing, and _Details_.
- **Attached to takes the relation row's margin option.** Each record is the
  stacked relation row with its title at 14 / 20, 500, `ink-bright`, two
  lines at most, and its ID in 13 mono `ink-dim` and the status word under
  it; the whole row is the link, so the ID is not underlined. The first row
  takes no hairline, since the group's head sets the list apart. Four show,
  then the rest behind "N more records", the feed's disclosure, its words on
  the rows' titles 24 in.
- **Details takes the Facts margin option:** an 88 label column, 16 apart,
  14 between rows, holding the kind, when it froze, and the other tags.
  The project is not repeated, since the sidebar names it beside the page.
- **Download .md is a visible outline beside More,** the page outline with
  the download glyph, and leaves More, which keeps Copy link. An artifact
  with no stored body shows no Download .md.

The Facts margin option, the relation row's margin option and the record
margin are shared shapes: a later record page that reads as prose beside
its details takes them as they are.

Considered and rejected:

- **Cards for artifacts on desktop.** A grid of cards reads as live work,
  which an artifact is not (the MMR-725 refinement's reason still holds).
- **Keeping the tabs beside a wider body.** Stretching the reader past 600
  breaks the measure; the room that measure leaves inside the record column
  is where the margin goes.

`packages/host/src/test/artifacts-desktop.test.tsx` checks the wide row's
parts and the toolbar, the return to the same filtered list, the reading
page's margin, its disclosure, Download .md and the states without
attachments, kind or body; `e2e/artifact-reader.test.ts` measures the
reading column, the margin, the scrolling table and code, the disclosure's
indent and focus, and the row's tracks at 1024 and 1440.

## Refinement (2026-12-13, MMR-980): the record margin on every tab, and one way to open a task

From 1024 px, where the sidebar sits beside the page
([ADR 0050](0050-desktop-task-list-width.md)'s `SIDEBAR_BESIDE`), a record
page repeated what the sidebar and its own header already showed. The trail
named the project and the container the sidebar rings. The Details tab held
the status the status line shows, and the review banner repeated the
summary. The operator picked variant C3, "Header as identity, details in a
margin", from three mocks, after three rounds of design review. Below 1024,
the phone and 768–1023 keep the MMR-726, MMR-728, MMR-814 and MMR-815
pages. `packages/host/DESIGN.md` holds the numbers, under Record header,
Task page, Seed page and Artifact page.

### The record pages

- **The header is the record's identity.** Its title, status line, summary,
  chips and actions stay. The trail goes on a task, a seed and an artifact:
  the sidebar names the project and rings the container that held it. The
  summary stops at the reading column's edge, `min(70ch, 100% − 288)`, so
  it never runs over the margin below it.
- **The tabs span the record column, and the record margin sits under
  them on every tab.** The MMR-979 record margin takes a tab's panel as its
  prose: the panel at most 600 (440 at 1024) and the 240 margin 48 right of
  it, 24 under the tabs' hairline. The margin is the same whichever tab is
  selected, so Work, Timeline and Artifacts all read beside it. The margin
  is a sibling of the panel, not inside it, and a window that crosses 1024
  keeps the panel mounted, so a draft note survives the change.
- **Details is no tab.** What it held is the margin's, in the margin's
  groups and the Facts margin option. A task's groups are Status, Record and
  Run. Status leaves out the status and grooming, which the status line and
  the chip show, and is left out when nothing else is set. Record holds the
  parent as a link fact, the dates, the target and the external ref. Run,
  which a task that never ran has none of, holds the run's handles and Open
  in T3 20 under them. A seed's one group, Details, holds Kind, Requested
  by, Filed and Updated; the project goes, since the sidebar names it. A
  `?tab=details` link opens Work, whose margin holds the same facts. The
  phone and 768–1023 keep the Details tab as written.
- **A banner holds only what the header and the margin do not.** Submitted
  for review leaves out a summary that only repeats the header's, as read
  with its white space folded, and keeps its head and the pull request; the
  margin's Record then leaves out the external ref. Agent at work keeps its
  head and the latest note: the run's Harness, Worker and Branch, and Open
  in T3, are the margin's Run group's alone, so the page has one Open in
  T3. A hold's banner, the Groom with agent card, and a seed's Your call
  card and outcome banner are unchanged beside the margin.
- **The artifact page keeps its MMR-979 reading page** and loses its trail;
  the container it reads under keeps the sidebar's ring.

### One way to open a task

A table row inspects on a press and opens on a double press, Enter or Open
task (ADR 0050, MMR-972 and MMR-973). A feed card previewed on a press, but
its ID opened the record on a press, Enter on the card previewed, and a
double press only previewed twice. **From 1024 a feed card takes the
table's gestures, its modal preview standing where the table's
inspector would:**

- A press on the card or on its ID previews it.
- A double press on the card or its ID opens the record once, where its
  preview's Open leads. The first press opens the modal preview, so the
  second lands on its backdrop, or on one of its controls once the preview
  has come to rest under the pointer; the card listens on the document for
  that double press, for half a second after its own press, and opens the
  record from there. A second press on a preview control is still the
  double press and never works the control, such as Start (MMR-1028).
- Enter on the card opens the record; Space still previews. Enter on the ID
  follows its link, and Ctrl or Cmd on the card passes the press to the
  ID's link, which opens one new tab.
- A card's own button (Start, Answer…, Stop) and a link out of the console
  act on their own, as before.

Each card opens where its own preview's Open leads, so a task's card opens
the task and a seed's card the seed; no card opens another kind's page. A
link that leads to one record and
offers no preview (a relation row, the margin's parent, Attached to, a
Shipped row, the Parts and Unlocks rows, the sidebar) keeps opening on a
press, since there is nothing to inspect first. Below 1024 a card previews
on any press and its ID is a link from 768, as the MMR-873 refinement
gives them.

Considered and rejected:

- **Keeping Details as a tab beside the margin.** Every fact would show
  twice, once in the margin and once behind the tab.
- **Keeping the run's facts and Open in T3 in the Agent at work banner and
  leaving them out of the margin.** The margin would then change its groups
  with the task's state, and the run's facts would sit in the margin on
  every state but the one where the run is live.
- **A row inspector on Work.** Work curates cards, not a table; the modal
  preview is its inspection, and a second surface would compete with it.

`packages/host/src/test/record-margin-desktop.test.tsx` checks the tabs,
the margin's groups for a task, a run, a task that never ran, the banners
and a seed, the `?tab=details` link, and the 768–1023 layout;
`packages/host/src/test/work-card-open.test.tsx` checks a card's press,
Space, Enter, double press and ID press on both sides of 1024;
`e2e/record-margin.test.ts` measures the tabs, the margin, its 24 offset,
the reading column and long run values wrapping in it at 1024 and 1440 in
both themes, the change at 1023 and 1024, and a real double press through
the preview.

## Refinement (2026-12-14, MMR-986) — Ink and water

Meridian keeps the color roles in §1. The original blue-black wells give
way to the deep indigo ink in the illustration. In light mode, white cards sit on warm paper.
The water supplies the teal for focus, selection and links. The top bar
and browser chrome share one ground per theme. The installed app starts
with the dark bar and page colors until the console resolves its theme.

The Home link pairs the cream book and eye tile with the Fraunces lettering
from the Mimir banner. Both are fixed artwork. The tile's violet and gold
carry no state, and the lettering takes the surrounding title ink. Only the
mark uses these letterforms. The two UI typefaces in §6 and violet's
attention role remain unchanged.

The contrast table in the host design guidelines supersedes measurements
of the previous palette. Page outlines, selected card buttons and sidebar
controls keep their stronger edges even where the new field edge clears
3:1. This preserves their emphasis across the page and its raised surfaces.

## Refinement (2026-12-14, MMR-919, MMR-938, MMR-942, MMR-943, and MMR-944) — chip marks, the scrolled header's hairline, a bundle's count, preview headings, and the queue order

This refines the MMR-620 refinement's stale chip, the MMR-875 refinement's
Walkthrough scroll cue, the MMR-721 refinement's project bundle, the
MMR-873 and MMR-914 refinements' rendering of a preview's description, and
the MMR-724 refinement's Sort.

- **Chips read in sentence case, with drawn marks.** The stale chip reads
  "Stale" with a drawn clock icon, and Groomed keeps its check as a drawn
  icon, both at 12px in the chip's ink. The `⧗` and `✓` text glyphs go:
  the bundled faces lack them, so `⧗` drew as an empty box. The MMR-620
  rule otherwise holds: a neutral chip, a mark plus the word, no hue.
- **A scrolled header's hairline steps brighter.** Once a body has
  scrolled, the pinned header's closing hairline steps from `line` to
  `ink-ghost` in dark and `line-bright` in light, beside its shadow, as the
  foot's already does. Every surface `useScrollCue` drives shows it, so a
  Walkthrough screen with no reply bar shows the fixed top's cue alone, its
  shadow and its stepped hairline.
- **A project's bundle is titled by its count.** Its title reads "2 open
  decisions" ("1 open decision") in place of "Mimir decisions without a
  delivery". The status line already names the project, and the sidebar's
  Needs you slot cut the old title to "Decisions  Mimir decisions with…".
  The missing delivery moves to the detail, which leads with it: "No
  delivery yet. Across 2 tasks." ("Across 1 task."), or "No delivery yet.
  No tasks linked." when its decisions link no task that is not abandoned.
  The button, its accessible name, the preview's reason, and the entries
  keep their words. Home's deck, the Needs you page, and the Work tab show
  the title and the detail. ADR 0013's MMR-804 refinement still holds: the
  slot shows the card's lead word and title, never its detail.
- **A preview's description headings take their prose's size.** In the
  preview panel and the desktop Tasks and Seeds inspectors, a description
  renders as the Work tab renders it except for its type after the first
  paragraph: everything after that paragraph is 14 / 23 `ink`, and every
  heading level there is 14 / 23, 600, `ink`, with 20 above. This holds
  whether the rest is opened or the description shows whole, so no heading
  reaches the 17 / 600 title. Record pages keep the Work tab's heading
  ladder.
- **Sort adds Up next, queue order.** The Tasks list's sorts are Up next,
  Recent, Priority, and Oldest. Up next lists ranked tasks by rank, the
  order the Up next section shows, then the tasks with no rank in Recent's
  order. Ready to start opens on Up next and every other view on Recent, so
  Up next's See all and Home's Ready to start door keep the order Up next
  showed. The label is "Up next", not "Queue", which reads as the Queued
  status. Sort stays a Segmented Control in the Filter sheet, though "Up
  next" runs past a word; `packages/host/DESIGN.md` records it as a fit
  exception under A form. ADR 0013's MMR-944 refinement holds the URL
  values.

`packages/host/DESIGN.md`'s Chip row, Sheets scroll cue, Walkthrough,
Needs you deck, Sidebar's Needs you, Preview panel, A form, and List page
rows say the same.

## Refinement (2026-12-14, MMR-940) — state marks: shape for where a state stands, hue for what it means

Every state the console draws takes a state mark: a task's status, a
seed's lane, a delivery's lifecycle and hold, a decision's and a question's
outcome, and the error, warning, and success signals. A mark's shape says
where the state stands, and its hue says what the state means and who holds
the work. `packages/host/DESIGN.md`'s State marks section holds the grammar
table that places every state, the marks' geometry, the tokens with their
contrast, the pair check, and the steps for placing a new state.

### The decision

- **Shapes.** On the path, one circle fills as the work advances: a ring
  is not started, a ring with a centre is lined up (to start, or for a
  verdict), a half is moving, and a solid circle has arrived (settled, or
  reached the operator). Off the path, two bars are held, a dash is
  dropped, and a diamond is trouble: solid when the work stops, outline
  when it only warns. Each shape means the same in every family.
- **Six families, one meaning each.** Grey is not in play or set aside.
  Blue is work ahead. Amber is work being done. Green is acceptance: lined
  up for review, accepted and on its way, or accepted. Red is something
  wrong. Violet, the `attention` token unchanged, is what waits on the
  operator. Five tokens, `state-grey`, `state-blue`, `state-amber`,
  `state-green`, and `state-red`, replace the eleven `status-*` tokens and
  their `-foreground` pairs.
- **Every state mark is 10px,** with 1.5px strokes. The attention pill's
  6px dot is the one exception. A delivery's member bar is 10px tall and
  draws each shape as its own pattern.
- **Accent teal marks no state.** It stays with focus, selection, and
  links (§1).
- **Violet marks a state whose meaning is that it waits on the operator**:
  Needs you, Ready to resolve, a pairing request, Provisional, Stopped, and
  Left open. A lifecycle state keeps its lifecycle hue even when the record
  asks for the operator: a Blocked task owned by `you` stays red, and the
  Needs you list and the attention pill carry the ask. Under review is work
  in flight (MMR-615 refinement), so it takes green, the ring with a centre.
- **A chip that describes the record rather than where it stands takes no
  mark and stays ink**: priority, grooming, and staleness. Frozen is a
  status word with its ink snowflake.
- **Red is the one state hue that draws text.** An error that is a state
  takes the solid red diamond. Error text, an invalid field's edge, and a
  destructive button's hairline and label (MMR-635 refinement) take
  `state-red` without a mark. Success and warning words are ink, after the
  solid green circle and the red outline diamond.
- **One map from state to mark** feeds every place a state's hue draws:
  status words, lane and lifecycle words, timeline, seed-history, and
  journal dots, card borders, bar segments, and run strips. DESIGN.md
  settles each of those places.

### What it overturns

- **§1's Status role and §3's count.** "Status (×9)" with one hue per
  status, and the counts of ten (MMR-617 refinement) and eleven (MMR-675
  refinement) hues, give way to six families shared by shape. ADR 0008's
  task status vocabulary is unchanged at eleven words; the closed list of
  marks is DESIGN.md's grammar table. §3's one mapping for dots, borders,
  and bars holds, and is now the one map above.
- **Record damage is red, not amber.** The Consequences line that
  record-damage surfacing is amber, never red, is reversed: record health
  and Doctor findings take the red outline diamond, Warning. They still
  never join the violet needs-you set.
- **Needs answers draws in ink** (MMR-466 refinement). It took the amber of
  record damage; it now draws in `ink-bright` with no wash, as a chip that
  describes the record.
- **The untriaged seed lane leaves accent.** A seed To triage, and a seed's
  move there in its history, took `accent` against §1's "never marks
  state"; it is now the grey ring. Its other lanes follow the grammar:
  Parked grey bars, Promoted the green half, Ready to resolve violet solid,
  and a settled seed its outcome's mark, Resolved green solid or Rejected
  the grey dash.
- **`under_review` leaves chartreuse** (MMR-617 refinement) and `staged`
  its separate green (MMR-675 refinement). Amber, then chartreuse, green,
  and jade no longer read as the path to done; one green family does, by
  shape: ring with a centre, half, solid.
- **A delivery's lifecycle and hold take their own marks** (MMR-816
  refinement). The lifecycle no longer borrows the dot of the nearest
  status: Agreed is the blue ring, Running the amber half, Milestone the
  green ring with a centre, Landed green solid, and Abandoned the grey dash.
  Paused is grey bars and Stopped violet bars. The run strip's time bar
  takes the family of the state the status line leads with, so it is grey
  under Paused and violet under Stopped, where it took the parked hue under
  either hold. A stopped delivery's card leads with the violet bars, where
  the MMR-719 and MMR-721 refinements set an attention dot.
- **Decision and question outcomes are marks, not hued words** (MMR-703
  refinement and the MMR-958 refinement's outcome words). Confirmed and
  Answered are green solid, Overturned and Dropped the grey dash,
  Provisional violet solid, and Left open violet bars; every outcome word
  is `ink-bright`.
- **A blocked task's State banner** (MMR-728 refinement) takes Blocked's
  red diamond for a block on `you`, where it took the attention dot. Its
  card edge in `attention` at 35% stays and carries the ask.
- **§7's amber-text rule loses its consumers.** No state draws amber text.
- **The MMR-718 refinement's status word** keeps its rule with "dot" read
  as "mark": only the mark carries the hue, at 10px where the dot was 7px.

### Why

The inventory taken for this refinement measured the set MMR-986 left
behind. That refinement retinted the wells, the ink, and the accent, and
left every status hue at its value for the old blue-black wells.

- **Pairs had collapsed.** OKLab ΔE ×100 under normal vision: `done` and
  the accent teal 8.4 in dark and 5.3 in light; `ready` and `queued` 5.2 in
  dark; `under_review` and `staged` 5.3 in dark and 4.7 in light; `new` and
  `ink-dim` 3.5 in light. Six meanings sat on one blue-grey axis between
  hue 228 and 255.
- **Marks failed 3:1.** On a card, dark `parked` measured 2.2:1 and
  `abandoned` 1.6:1, and light `awaiting` 2.9:1 and `abandoned` 2.5:1. The
  word carries no hue since the MMR-718 refinement, so the dot was the only
  signal and it nearly vanished.
- **Hues carried several meanings.** Amber marked in progress, warnings,
  record damage, Needs answers, Overturned, and a running delivery. Red
  marked both the `blocked` status and every error. Accent marked the
  untriaged lane and a seed's new move.
- **The new set holds.** Every mark keeps at least 3:1 on the card, the
  page, a selected sidebar row, and a checked Filter pill in both themes;
  the lowest is the dark grey on a checked pill, 3.08:1. Amber is the
  lightest family and green the deepest chromatic family, 0.22 apart in
  OKLCH lightness in
  dark and 0.21 in light. Every pair of marks that share a shape and can
  appear together stays at least 10 apart after each full-severity Machado
  2009 simulation (protanopia, deuteranopia, tritanopia) in both themes;
  the lowest is New and Ready at 10.4 under protanopia in light. Hue pairs
  that merge never share a shape: red and green fall to 4.1 under
  protanopia in light, and Blocked is a diamond while Done is a circle.

### A test guards the rules

A focused test replaces `role-hues.test.ts`, which held the old rules
until the test-suite cut of 2026-12-11 removed it. It fails if a state
mark uses the accent, if violet marks a state that does not wait on the
operator, or if a surface maps a state to a mark outside the one map.

Considered and rejected:

- **Families with fills** (mock round 2, A): five families and three fills,
  but amber and green merged under protanopia.
- **One hue per state, rebuilt on the new wells** (B): nine solid dots
  relied on hue alone, and several pairs merged under deuteranopia and
  protanopia.
- **Shape first** (C): seven shapes on four hues of a blue-orange axis held
  under every simulation, but Done was blue.
- **A's colours with C's shapes** (mock round 3, D): Under review as a
  solid amber dot sat 1.5 from Done under protanopia, and amber and green
  differed in lightness by 0.04 in dark and 0.02 in light.
- **A crimson light red** (`#a31b41`): it moved red and green from 4.1 to
  8.2 under protanopia, but dropped them from 9.9 to 7.1 under
  deuteranopia and brought red 3.2 closer to violet. The diamond separates
  Blocked from Done instead.
