# Console design guidelines

Use this guide for interaction patterns, visual roles and measurements.
Tokens live in [`src/styles.css`](src/styles.css) and primitives in
[`src/components/ui`](src/components/ui).

Every value is marked:

- **existing**: in the code today; the source is cited.
- **adopted (MMR-…)**: proposed with that task's mock, approved with it,
  and now carried by the primitives and patterns (MMR-743 the Form sheet,
  MMR-718 readable type, MMR-719 the feed blocks, MMR-720 the preview
  panel, MMR-721 the Needs you deck, MMR-722 Home, MMR-723 the Needs you
  page, MMR-726 the record header, MMR-724 the list page, MMR-725 the Seeds
  and Artifacts lists, MMR-790 the Projects list, MMR-728 the task page,
  MMR-731 the task edit sheet, MMR-869 the inbox, MMR-868 the brief on a
  project page, MMR-870 a brief piece's action and its drawer, MMR-871
  Refresh on the Brief tab, MMR-1124 the inbox entry's card and row,
  MMR-1125 the inbox page, MMR-959 the reply to a block, MMR-1127 Home's Inbox, the alert, and the sidebar's
  counts, MMR-1131 Settings › Access grants, MMR-1106 guidance, MMR-1108 the
  Content sheet to read, the pressable door, and how a task stands against the
  rules, MMR-1110 what a changed rule holds after the start and an exception.
  A clause of those two that names its source was approved on the built
  screens). The reason given beside one
  says what the code did before.
- **approved (MMR-…)**: ruled with that task's mock but not built yet. The
  reason beside it says what the code does until that task lands.
- **proposed**: missing from or different in the code. Each carries a one-line
  reason and needs the operator's ruling before a primitive adopts it.

A screen that meets these numbers breathes. When in doubt, add space between
groups, not inside them: the label, control, and help of one field sit close;
fields and groups sit well apart.

## Interaction patterns

Choose the pattern by the job. Features compose the parts in
[`components/patterns`](src/components/patterns) and use the plain parts
listed in [the host instructions](AGENTS.md#three-layers).

| Job | Pattern |
| --- | --- |
| Pick fixed values or search records | Choice or Record picker |
| Type an exact ID with optional suggestions | [Suggest input](src/components/patterns/suggest-input.tsx) |
| Open a step in a framed list | [Fold row](src/components/patterns/fold-row.tsx) |
| Resolve two edits to the same field | [Version choice](src/components/patterns/version-choice.tsx) |
| Create or edit several fields | Form sheet |
| Add text in place or ask for a reason | Composer or Reason |
| Answer a task that is blocked on you | Reply |
| Read details or change settings that apply immediately | Content sheet |
| Inspect a feed card or a desktop table row | Modal Preview panel or non-modal Inspector |
| Offer actions or guide a series of answers | Action menu or Walkthrough |
| Offer a one-time prompt or report a result | Suggestion or Notice |
| Give the operator text to take somewhere else | Copy value |
| Navigate below the sidebar breakpoint | Navigation drawer |

### Workflow controls

- **Suggest input.** The text in the field is the value. Show an exact ID in
  mono. Typing filters the suggestions and the chevron opens the full list.
  Keep a typed ID even when no provider lists it. With no suggestions, use
  the plain text field. If the list arrives while the field has focus, wait
  for blur before switching controls.
- **Fold row.** A framed group has 16 on each side and a hairline between
  rows. The whole heading opens the row. Show the step name and result on
  the left, the status and chevron on the right. When the row opens, show
  the result once with the step’s other facts. Closing it keeps the draft.
- **Version choice.** Name the field that changed in both versions. Give
  each value a radio row with its source underneath. The whole row takes
  the press and shows focus. Leave both choices clear until the operator
  picks one. Keep Save disabled while any choice is outstanding.

### When to ask for confirmation

Use the first rule that fits.

1. A reversible setting applies immediately through its Choice.
2. An answer button that spells out the commitment confirms it in one tap.
3. An action that asks for words uses Reason as its confirmation.
4. Run a reversible action immediately. Offer Undo in a Notice or the
   reverse action in the same place.
5. Use Destructive confirm when an irreversible action ends or removes
   something, such as stopping a run or unpairing a device.
6. Run other actions immediately.

### Focus and motion

Respect focus the operator has moved. When a control disappears and
focus would be lost, use the caller’s designated target first. In a
list, prefer the next eligible row and then the list heading. Outside a
list, use the next control in tab order, never one inside a Notice, and then
the main landmark.
[The shared focus hook](src/components/patterns/leave-focus.ts) handles
ordinary rows. For decisions, feed cards and desktop tables, land on a
safe target such as a title so a held key cannot commit a second action.
In the focus queue that target is the card itself, for every kind of card:
its actions can sit out of view under a long description, and from the card
Space scrolls it and Tab reaches them.

When a commit's write is refused, focus returns to the commit, unless the
operator has moved it to another control since.

An inbox entry follows the same rule when it leaves, whether its Dismiss
ran, another device dismissed it, or its record settled:

- **A row** hands focus to the next row's name, never to that row's Dismiss.
  The last row of a group hands it to the group's heading. When the group
  goes with its only row, focus goes to the next control, which is the next
  group's first name, and then to the main landmark.
- **A card** hands focus to the title of the card that takes its place, and
  the last card to the deck's quiet line, a Tab before the line's door.
- **A second press** within 500 ms and one target of the press on Dismiss does
  nothing: it neither dismisses nor opens the entry that has moved under it.
  A key still held opens nothing either.
- **A refused Dismiss** leaves the entry and focus where they are. The entry
  stays on the list, its Dismiss held, until the write lands, so nothing
  leaves and comes back.
- **A row or card that leaves under its open preview** closes the preview, and
  focus goes where the entry would have sent it.

The Row group and the Needs you deck carry this rule. A page puts each group
of entries in a `FeedSection`, which marks the heading the rule lands on.

Limit motion to the live status halo, a panel or sheet sliding, a note
expanding or collapsing, and the phone deck turning a card. A wait says so
in words: _Checking for updates_ stands beside a still icon (**adopted
(MMR-1167)**; the icon spun). Respect reduced motion and keep the page still
underneath a moving drawer.

## Type

Two voices, never mixed within a role. **Instrument Sans** for all
UI text and prose; **JetBrains Mono** only for machine vocabulary: IDs, keys,
branch names, timestamps-as-data. Both are self-hosted through Fontsource
(existing, `styles.css` imports). Sizes are rem against a 16px root (existing,
`html { font-size: 100% }`).

| Role | Size / line height | Weight | Ink | Token or class | Mark |
| --- | --- | --- | --- | --- | --- |
| Page title | 28 / 36 | 700 | ink-bright | `text-page` | existing |
| Section header on a page | 21 / 28, tracking -0.01em | 700 | ink-bright | `text-header` | existing |
| Sheet or Dialog title (a form) | 21 / 28, tracking -0.01em | 600 | ink-bright | `text-header` | **adopted (MMR-743)** in the Form sheet, and **adopted (MMR-1108)** in a Content sheet to read; a Dialog's question title keeps `OVERLAY_TITLE_CLASS` (14px) |
| Record title | 17 / 24 on a phone; 21 / 28, tracking -0.01em, from 768 | 700 | ink-bright | `text-dossier`, `md:text-header` | existing; corrected with MMR-726, as this row read 17 / 600 at every width while the record pages set 700 and step to 21 from 768 |
| Preview panel title | 17 / 24 | 600 | ink-bright | `text-dossier` | **adopted (MMR-720)**: the Content sheet's title is 14 / 600 (`text-body`), unless it is a sheet to read |
| Preview block heading ("About this task", the leading note's "Note") | 13 / 20 | 600 | ink-dim | `text-meta`, `font-semibold` | **adopted (MMR-873)** |
| Section head in a feed (Inbox, Now) | 15 / 22 | 600 | ink-bright; its count 13 / 20 ink-dim inside the heading | `text-section` | **adopted (MMR-719)**: feed sections were headed by the 12px all-caps microlabel in ink-dim, the faintest text in the section |
| Row or card title in a feed | 16 / 22 | 500 | ink-bright | `text-title` | **adopted (MMR-718)**: rows were `text-body` (14, regular) and phone cards `text-card-mobile` (15); a title must lead its meta |
| Day label of a day fold | 14 / 20 | 500 | ink, one step above the ink-dim rows it heads; its count 13 / 20 ink-dim | `text-label` | **adopted (MMR-719)**: was 12px mono, a date is not machine vocabulary |
| Group heading inside a form (Advanced, Planning, Links) | 16 / 24 | 600 | ink-bright | `text-base` | **adopted (MMR-743)**: groups today use the 10.5px microlabel, under the floor |
| Control text (input value, select value, and a Select's option label, which is ink until highlighted or selected; a segment's or a filter pill's label takes `text-label`, 14 / 20, 500) | 15 / 22 | 400 | ink-bright | `text-[0.9375rem] leading-[1.375rem]` (`CONTROL_EDGE_CLASS`) | existing; in rem since MMR-1041, so it follows the browser's text size |
| Field label | 14 / 20 | 500 | ink | `text-label` | **adopted (MMR-743)**: `FIELD_LABEL_CLASS` is 12px ink-dim; a label must read before its control |
| Body, prose | 14 / 23 (1.65) | 400 | ink | `text-body` | existing |
| Reading prose (a brief piece's support text) | 16 / 25, `text-wrap: pretty`, measure about 70 characters (the piece's 600 column) | 400 | ink | `text-base leading-[1.5625rem] text-pretty` | **adopted (MMR-868)**: a reading column one step above body prose. An artifact's body takes it from 1024, beside its margin (MMR-979, Artifact page). All other prose stays Body prose. The preview panel's lead (Reason, Leading note, About this task's leading text) is this role in ink-bright, at the panel's width (`LEAD_TEXT`, `preview-panel.tsx`) |
| Button label | 14 / 20 | 600 | per variant | `text-label` | size and weight existing (ActionButton `default`); the token **adopted (MMR-743)** |
| Help, context line, meta, a footer note, a group's explanation | 13 / 20, measure 440, `text-wrap: pretty` | 400 | ink-dim | `text-meta` | **adopted (MMR-743)** for help: `FieldDescription` is 12px ink-faint (2.6:1 on light) |
| Group heading inside a menu (a provider over its models; a Choice's name in the Action menu, such as Theme, anchored and in the phone sheet) | 13 / 20 | 500 | ink-dim | `text-meta` (`MENU_GROUP_LABEL_CLASS`) | **adopted (MMR-743)**; the Action menu's **adopted (MMR-933)**: it drew the uppercase microlabel, smaller and louder than the 15 / 22 rows under it |
| Row label in the anchored Action menu (from 768) | 15 / 22 | 400 | ink; ink-bright highlighted | `md:text-[0.9375rem] md:leading-[1.375rem]` (`MENU_ITEM_CLASS`) | **adopted (MMR-933)**: was 12 / 16 (`text-xs`), the floor for tags and captions, on the record's verbs |
| Status word | 13 / 20 | 600 | ink-bright; the hue only on its 10 state mark (State marks) | `text-meta` | **adopted (MMR-718)**: the word drew in its status hue on a 12% wash, uppercase at 10.5 on headers; the 10 mark **adopted (MMR-940)**: a 7 dot |
| Record ID or project key alone in a row's ID or key column | 12.5, on the row's line, mono | 400 | ink-dim | `text-mono-id` | **adopted (MMR-718)**: was 11.5 in ink-faint; an ID that shares a line with sans text (a meta line, a header's status line) takes the line's 13 |
| Microlabel (the one all-caps idiom) | 12, on its context's line; tracking 0.1em, uppercase | 600 | ink-dim or brighter | `.microlabel` (`text-micro`) | **adopted (MMR-718)**: was 10.5, tracked 0.13em, often ink-faint |
| Floor: tags, captions | 12 / 16 | 400–600 | ink-dim or brighter | `text-xs`, `text-tag` | **adopted (MMR-718)**: `text-tag` (11) and `text-micro` (10.5) rose to 12 |

`text-body` is one size with one line height: 14 / 23, for prose. A label is
not prose, so it gets its own token: `--text-label` (14px) with a paired 20px
line height, for a field label, a button label, a segment's text, a day
fold's label, and a text button such as _Show N more_ (**adopted
(MMR-743)**, `styles.css`; the last two MMR-719), and a row's name that
labels a control: the project picker's name, a notification switch, a
Settings › Notifications row, and the phone alert's count (MMR-749).
`text-body` keeps 14 / 23 for body copy, and the token carries that line
height, so a body paragraph sets no `leading-*` of its own (MMR-749).

Rules:

- **Nothing that carries information is under 12px.** Decoration (a grip, a
  glyph) is exempt.
- **One step of difference at least** between neighboring roles: a label (14)
  never sits beside a help line (13) in the same ink and weight; the label
  is ink at 500, the help ink-dim at 400.
- **Sentence case everywhere.** The uppercase microlabel is the one all-caps
  idiom and is for column and lane captions: on dense feeds,
  and in the caption row of the Row group's Columns option (Feed blocks),
  over the key, the name, and each figure (Key, Project, Need you, and the
  rest on the Projects list, MMR-790). It is never in a form and never a
  label. Two exceptions: the size chip's letter (S, M, L; MMR-778), and a
  value passed through from a provider, which keeps the provider's
  spelling. Reasoning effort reads `low`, `medium`, `high`, lowercase, in
  sans; a value is not recased to look like a label.
- **Measure.** Prose aims for about 70 characters a line; 70 is a target,
  not a hard limit. A form has one measure for all its prose: help text and
  a group's explanation both wrap at 440px (about 70 characters
  at 13px), set `text-wrap: pretty`, so one paragraph never wraps at a
  different width from the help above it. Under a narrow control, help still
  runs past the control's edge to that cap. A parenthetical list of examples
  stays on one line (`white-space: nowrap` from the word before it), so
  "every ID (`KEY-1`, `KEY-2`, …)" never splits; when the space runs out
  first, as on a phone, the run wraps whole onto the next line, and that
  line may pass 70.
- **No line of a paragraph is a single word.** Tune the measure until the
  last line holds a phrase, and check both widths.
- **Mono sizes match their neighbors on a shared line.** An ID inside a 13px meta line is 13px
  mono, not a smaller step. A mono value that stands apart on a title row
  never takes the title's size. A finished row's time is 13px, the meta
  size. An ID or project key alone in its column is 12.5px (`text-mono-id`).
- **A mono value beside sans matches its x-height.** JetBrains Mono's x-height
  is 0.55 of its size and Instrument Sans's 0.51, so at one size the mono
  reads larger. A mono value in a menu row or a control's value (a system,
  a model's identifier, a key) sets `font-size-adjust: var(--mono-adjust)`
  (0.51), and its x-height lands on the sans text around it.
- **A context line names what a mono value is.** A bare key reads as stray:
  write "Project key `MMR`", or put the record's title after its ID
  ("`MMR-743` Form sheet pattern"). The mono value takes the line's ink
  (`color: inherit`), in help text too.
- **Identifiers are mono wherever they appear,** a Select's value and a
  menu row included: a system (`asgard`), a key, a model shown by its
  identifier (`gpt-6.1-sol`). A name is sans: a model shown by its product
  name ("Sonnet 5.5"), a project's title. A Select shows what its source
  displays, so Launch in T3's Project reads "Mimir", the title, not the
  slug. A value that pairs a key with a title keeps the source's format, the
  key in mono and the title in sans: "`MMR` — Mimir".
  The rule covers the identifiers the console sets: a status line, a
  relation, a context line, a transition's detail and session handles, and
  the IDs in the walkthrough's copy ("Redoes `MMR-3`"). A session's role is a
  name: "Main" or "Worker" in sans `ink-dim`, then its handle in mono
  ("Main `claude-code/7f3a`", MMR-926).
  A transition's reason is free text, as a note and a description are. A
  record ID that an author types into free text is part of that text and
  draws as the author wrote it; the console does not look for IDs in free
  text. Backticks around the ID set it in mono in rendered Markdown.
- **Rendered prose closes with its footnotes as their own section.** A
  `line` hairline 24 below the last block, the label "Footnotes" 16 under it
  in the Preview block heading's voice (13 / 20, 600, `ink-dim`), and the
  notes 8 below the label, so the notes never read as part of the list or
  paragraph above. A note's back-reference is "↑", which Instrument Sans
  draws; the default "↩" has an emoji form, and a system draws it in colour
  (**adopted (MMR-914)**, `FOOTNOTE_PROSE` in `markdown-body.tsx`).
  A link within the document (a footnote reference, its "↑", any `#` link)
  scrolls its target into view in the nearest scroller and moves focus to
  it, with no history move, so following one inside the preview panel or a
  drawer leaves it open (**adopted (MMR-914)**, `followInPage`).
  Each Markdown body anchors its own footnotes, so two bodies on one page,
  such as a preview's leading note and its description, each numbering from
  1, never share an id: a reference, its "↑", and its "Footnotes" label stay
  inside their body (**adopted (MMR-1008)**, `lib/footnote-ids.ts`).
- **Prose over the Markdown budget shows as plain text.** A description,
  note, or draft nested more than 32 deep or holding more than 1,000
  definitions skips Markdown parsing. The Engine refuses over-limit
  descriptions on save. The console shows the source in the body’s type with
  its line breaks kept, under one line in 13 / 20 `ink-dim` that names what
  is over and where: "Shown as plain text: it nests quotes, lists, or
  footnotes more than 32 levels deep on line 3." A refused save shows the
  Engine's reason as any refused field does, and the sheet keeps the draft
  (**adopted (MMR-993)**, `MarkdownBody`).
- **Help that quotes the value being typed follows it.** The Key help shows
  `KEY-1, KEY-2, …` while the key is empty and the real key (`CRD-1`) once
  one exists.

## Color roles

Use roles, never raw hex. Dark is the default theme; light overrides the same
tokens under `[data-theme='light']` (existing, `styles.css`).

**Ink and water (MMR-986)** uses deep indigo surfaces in dark and warm
paper under white cards in light. Browser chrome follows the top bar.
The manifest pairs the default dark bar with the dark page. Light shadows
take their tint from light `ink-bright`. Contrast figures in the table
follow `well-850` / `well-900` / `well-950` unless a row names its surface.
Earlier measurements in adoption notes describe the previous palette.

The root's `color-scheme` follows the theme: `dark` by default and `light`
under `[data-theme='light']` (**adopted (MMR-948)**, `styles.css`). The parts
the browser draws itself read it, not the tokens: a native control at rest (a
date field and its picker button), autofill and spell-check surfaces, and a
scrollbar where `scrollbar-color` is not honored. A native popup may still
follow the system: Chromium's date calendar takes the OS scheme when it
disagrees with the page's. The canvas behind an overscroll takes the body's `well-900` ground,
not the scheme. No element sets its own `color-scheme`.

| Role | Token | Dark | Light | Use |
| --- | --- | --- | --- | --- |
| Primary text | `ink-bright` | 14.3 / 16.0 / 16.9 | 15.8 / 13.9 / 15.1 | titles, control values, headings |
| Body text | `ink` | 9.6 / 10.7 / 11.3 | 9.6 / 8.5 / 9.2 | prose, field labels |
| Secondary text | `ink-dim` | 7.1 / 7.9 / 8.3 | 6.2 / 5.5 / 5.9 | help, meta, context line, optional marker |
| Faint | `ink-faint` | 3.4 / 3.8 / 4.0 | 4.1 / 3.6 / 3.9 | non-text only: a control's edge, an off switch, a grip, a separator line that marks a value (the Shipped chart's baseline), disabled glyphs |
| Ghost | `ink-ghost` | 2.6 / 2.9 / 3.1 | 2.4 / 2.1 / 2.3 | decoration only, never placeholder ink; see the placeholder rule below. **Adopted (MMR-743)** in the text field and the search boxes of the Record picker and the jump palette; and, with MMR-744, the Composer and the Walkthrough's text boxes; the authoring sheet's and pairing's `ink-ghost` placeholders moved to `ink-dim` with MMR-718 |
| Accent | `accent`, `accent-foreground` | 8.9, 10.5 on 850 | 4.4, 6.3 on 850 | focus, selection washes and rings, links (`-foreground` as text) |
| Action | `action` / `action-foreground` | 9.2:1 | 9.5:1 | the one solid button per surface |
| Attention | `attention`, `attention-foreground` | 5.9, 8.2 on 850; 6.6, 9.2 on 900 | 6.3, 8.4 on 850; 5.5, 7.4 on 900 | what waits on the operator: the attention pill, the top bar's alert and the sidebar's Inbox count, and the violet state marks (`-foreground` as text) |
| State | `state-grey`, `state-blue`, `state-amber`, `state-green`, `state-red`, and `attention` for violet | 3.08 at the lowest, on a checked Filter pill | 3.21 at the lowest, on a selected sidebar row | state marks and the hue-only carriers listed under Every place a state's hue draws: shape for where a state stands, hue for what it means; the table, tokens, and figures are under State marks |
| Success | `state-green` | 4.7 on 850 | 8.5 on 850 | the solid green mark before ink words; never text |
| Warning | `state-red` | 5.6 on 850 | 6.9 on 850 | the red outline diamond before ink words (record health, Doctor findings, a notice to read before acting); never amber |
| Danger | `state-red` | 5.6 on 850, 6.2 on 900 | 6.9 on 850, 6.1 on 900 | error text, the destructive outline's label, an invalid field's edge, and the solid red diamond where an error is a state |
| Sheet seam | `sheet-seam` | `ink-dim`: at least 3:1 against the rendered scrim | `ink`: at least 3:1 against the rendered scrim | the top edge of a phone bottom sheet over the scrim: the preview panel's bottom sheet, a Select's bottom list, the Action menu's bottom sheet (MMR-726), and a Content sheet to read (MMR-1108). Its value was chosen by measurement against the rendered scrim (see Preview panel) |

All existing (`styles.css`), except `sheet-seam`, **adopted (MMR-720)**,
and the State, Success, Warning, and Danger rows, **adopted (MMR-940)**:
Danger was `status-blocked-foreground` at 7.8 and 6.3 on 850, success drew
in `status-done` green text, and warning in `status-in-progress` amber
text and washes. Rules:

- **Text that carries information is `ink-dim` or brighter**: 4.5:1 or better
  on every well in both themes. `ink-faint` and `ink-ghost` never carry it
  (MMR-718).
- **A status word is `ink-bright`; only its mark carries the hue**. The word is 13/20 semibold,
  sentence case, with no wash or ring, so the grey statuses read as well as the bright ones (`abandoned` as text
  measured 1.8:1 on a dark card). On a record header the status leads the
  line, then a `line-bright` hairline, then the type in words and the ID,
  both in `ink-dim` (MMR-726).
- **Demotion stops at `ink-dim`.** A demoted row's title (done, abandoned,
  going cold) draws in `ink-dim`, never fainter; a status word never drops
  an ink tier.
- **A form field has no placeholder, and help text is only for a surprising
  input.** A field gets a help line only when it behaves in a way its label
  doesn't say, or needs a specific format: the seed's "First line is the
  title. Shift+Enter for a body line.", or the Key's "It can't change
  later". A prompt for what to write ("What is this project for?") gets
  neither a placeholder nor a help line; the label carries the field. Help
  is 13/20 `ink-dim` (7.1:1 dark, 6.2:1 light on `well-850`). Outside a
  form, where a placeholder remains (a search box), it is `ink-dim`: 8.3:1
  dark, 5.9:1 light on `well-950`.
- **A disabled commit is a quiet button, not a faded one.** Fill `well-800`,
  label `ink-dim` (6.4:1 dark, 5.7:1 light on `well-800`), and a 1px
  `ink-ghost` inset edge so the shape holds on a `well-850` footer (the
  fill alone differs by 1.11:1 dark, 1.08:1 light; a `line-bright` edge, 1.4:1,
  faded out on a phone's bottom bar, so the edge steps up to `ink-ghost`,
  about 2.6:1 dark and 2.4:1 light). Disabled controls are
  exempt from the 3:1 edge rule, but their label still meets 4.5:1
  (**adopted (MMR-743)**, `QUIET_DISABLED` in `action-button.tsx`).
- **A disabled outline button fades its edge, not its label.** An outline
  (`outline`, `formOutline`, `pageOutline`, `attentionOutline`,
  `destructiveOutline`), a hairline already, takes no fill: its own edge
  drops to 40% of its strength and its label draws in `ink-dim` at full
  opacity (7.1:1 dark, 6.2:1 light on a `well-850` card), hover included. The
  faint edge and the dimmer label mark it disabled beside an enabled
  outline's own label colour; on the selected card its edge stays faded
  rather than stepping to `ink-dim`. On a tinted Notice banner, a disabled action keeps the
  outline's `ink` label and only its edge fades. The 40% fade of the whole button it
  replaced took a card's offline _Clear stop_ to 2.4:1 in light and 3.4:1 in
  dark (**adopted (MMR-936)**, `DISABLED_OUTLINE_LABEL` in
  `action-button.tsx`). An outline held for a write that cannot run now,
  whose label is the content, takes the quiet disabled look instead
  (`HELD_OUTLINE`; Refresh on the Brief tab).
- **A disabled field is quiet too, so its value still reads.** A disabled
  Input, Textarea, Token Input, Select trigger, or Combobox keeps its
  `well-950` ground and draws its value in `ink-dim` at full opacity (8.3:1
  dark, 5.9:1 light on `well-950`). Its edge drops to `ink-ghost`, hover
  included (2.6:1 dark, 2.4:1 light on `well-850`), its chevron to
  `ink-faint`, and the cursor is not-allowed. An invalid one keeps its
  `state-red` edge. The 40% and 50% fades it
  replaced took a Select's value to about 2.4:1 on light (**adopted
  (MMR-777)**, `QUIET_DISABLED_FIELD_CLASS` in `input.tsx`). A checkbox,
  radio, or switch shows no value text and still fades.
- **Brand mark** (**adopted (MMR-983, MMR-986)**, `brand-mark.tsx`).
  The Home link in `shell.tsx` has the accessible name “Mimir” and a
  minimum height of 44px on phones and 36px from 768px.
  Pair the 20px cream book and eye tile with the banner’s Fraunces vector
  wordmark in a 62 × 19px box, vertically centered with an 8px gap. In a
  phone’s top bar at large text the tile can stand alone (Pages, Top bar on a
  phone, large text).
  The lettering uses `ink-bright`. The artwork carries no UI state.
  In light mode a 1px inset `line-bright` outline follows the tile’s 4px corners.
- **Surfaces, from deepest to most raised**: `well-950` (top bar, input
  ground), `well-900` (page), `well-850` (card, panel, menu), `well-800`
  (nested block). Depth is tone, not shadow, in dark; light adds the
  `shadow-card` / `shadow-menu` / `shadow-overlay` ramp (existing).
- **Every overlay follows the ramp, and none casts a shadow in dark.** In
  light a Drawer or Dialog panel takes `shadow-overlay`, and a Popover, a
  Combobox's list, and an anchored Menu take `shadow-menu`. A sheet with an
  elevation of its own keeps it in light: the preview panel's, the Filter
  sheet's, a Select's bottom list's, and the Action menu sheet's upward
  shadow, and the desktop preview drawer's `shadow-panel`. A Toast is not
  an overlay: it keeps its own light elevation (Toast). In dark no
  overlay casts a shadow; its tone, its edge, and the scrim carry it, so
  a floating menu's edge is `ink-faint` (Radii, borders, hairlines). No
  overlay uses Tailwind's stock `shadow-xl` or `shadow-2xl` (**adopted
  (MMR-939)**: Drawer, Dialog, Popover, Combobox, and Menu cast them in both
  themes, a neutral shadow about 45 past the edge in light, greyer and
  heavier than the ramp, and none that showed in dark).
- **Form surfaces: the panel is `well-850` and a control's ground is
  `well-950`.** The Drawer's panel is `well-850` (**adopted (MMR-743)**),
  except the Navigation drawer's, which keeps the sidebar's `well-950`
  (**adopted (MMR-799)**; Layout widths).
  **Proposed**: the Dialog panel is `well-900` today, and a `well-950` input
  on `well-900` has less than 1.1:1 contrast, so a control in a Dialog reads
  only by its edge.
- **The overlay scrim** is `well-950` at 70% with a 2px blur (existing,
  `OVERLAY_BACKDROP_CLASS`). The preview drawer's scrim, from 768 up, is the
  same `well-950` at 45% with no blur, below the top bar, which stays
  undimmed (**adopted (MMR-873)**, Feed blocks, Preview panel). Each theme
  keeps its one scrim colour. The page under a scrim is inert, so the text
  contrast rules, which bind live surfaces, do not apply under it.
- **An offline page drains its hue and keeps its light.** While their reads
  fail, Home, Needs you, Projects, and every record page give their scroller
  (`main`) `saturate(0.35)`, with no darkening, and the scroller draws the
  page's `well-900` itself, so the ground is inside the filter with the
  cards on it. The page and cards keep their contrast
  when desaturated together. Text must still meet 4.5:1 offline.
  In Chromium, `ink-dim` on the page goes from 7.89:1 to 7.84:1 in dark
  and from 5.47:1 to 5.51:1 in light. The page's `accent` goes from
  9.90:1 to 9.16:1 in dark and from 3.87:1 to 4.47:1 in light.
  On a card, the field edge holds at 3.43:1 in dark and goes from
  3.68:1 to 3.69:1 in light.
  The top bar, the sidebar, the offline banner, the version footer strip,
  a bar under the scroller (the Needs you page's), and an open preview panel
  sit outside the filter and keep their hue, so a state mark can draw in
  full hue in the sidebar or the panel and drained on the page (**adopted (MMR-771)**, `.offline-demoted` in
  `styles.css`; the `saturate(0.35) brightness(0.82)` it replaced left the
  ground outside the filter, so a light card drew darker than its page and
  a dark card level with it, and its darkening took dark `ink-dim` on the
  page from 6.99:1 to 4.84:1). Doctor, Pair, the Settings pages, and the
  decisions walkthrough show the banner and are not drained (existing).
- **Control edges meet 3:1 against the surface they sit on.** Where the edge
  is what identifies the control (Input, Textarea, Select trigger, Segmented
  track, Combobox, a floating menu, an outline button), the
  edge is `ink-faint`: 3.4:1 on `well-850` in dark, 4.1:1 in light. Hover
  raises it to `ink-dim` (**adopted (MMR-743)**, `CONTROL_EDGE_CLASS`; the
  `line-bright` edge it replaced measured 1.4:1 dark and 1.5:1 light).
  An outline button on the page surface (`well-900`), such as a record
  header's More and _Send back…_, every record page's phone chips, and
  Settings › Access grants' _New grant_, and Settings › Devices' _Enter a
  code_ (MMR-912; its `line-bright` edge
  measured 1.4:1 dark and 1.5:1 light), takes a
  stronger `ink-dim` edge instead (**adopted (MMR-726)**).
  Checkbox and radio boxes already use `ink-dim` (existing).
  The violet outline (`attentionOutline`) draws its edge at 75% `attention`:
  3.4:1 or better on a card and on the page in both themes, and at least 3.1:1
  against its own fill when hovered, where 70% fell to 2.8:1 on the light page
  (**adopted (MMR-1047)**; the 45% it replaced measured 2.0 to 2.4:1).
  A floating menu's edge is measured where it is hardest to see, beside its own
  light shadow: on a card or the page it holds 3.1:1 under the menu, where the
  shadow is deepest, and 3.2:1 or better on the other sides (**adopted
  (MMR-1047)**: light `ink-faint` was `#878395`, 2.8:1 there). In light, a
  menu's edge falls under 3:1 where it crosses a tinted Notice banner: the
  side edges of the top bar's More menu measure 2.6:1 against the Offline
  banner, and 3.8:1 against the menu's own fill.
  `line` and `line-bright` stay for structure: rules, panel edges, a toast's
  edge, never the edge that tells you where to type.
- **Accent is a wash, never a surface fill.** A selected segment is
  `accent/12` with a 1px `accent` inset ring, inset 2px clear of the track's
  1px edge on every side, so the first and last segments never double the
  track border (wash existing,
  `segmented-control.tsx`; full-strength ring **adopted (MMR-743)**, because the
  `accent/24` ring is under 3:1 and the state must read without color hue
  alone). Two fills are sanctioned, and only these:
  - **`action`**, the one solid button per surface. In dark it is the same hex
    as `accent` on purpose: teal is the console's single voice, and the commit
    is the one place it is solid. In light, `action` is slate (`#31485e`)
    while `accent` stays teal. A second solid on a surface is never accent.
  - **A checked control under 20px**: a checked Checkbox box and a radio dot fill
    with `accent` (existing, `checkbox.tsx`).
- **A loading placeholder takes the Skeleton for its ground.** On the page
  (`well-900`), a loading card is the `card` Skeleton: `well-850` with a 1px
  `line` inset ring, the placeholder-card idiom. On a `well-850` card, panel,
  or drawer that fill vanishes and only the ring shows, so a line of text
  loading there is the `line` Skeleton: fully rounded and filled `ink-ghost`,
  2.62:1 on `well-850` in dark and 2.37:1 in light. A placeholder on
  a `well-850` card, panel, or drawer is built from line Skeletons shaped like
  the text it stands in for, at that text's line height and padding (Settings ›
  Devices' loading row: a 10px dot, then 12px bars in the row's 20px lines, and
  for Unpair a 12px bar its label's width, set in the button's 28 slot). No
  caller sets a Skeleton's fill (**adopted (MMR-912)**, `skeleton.tsx`;
  `e2e/skeleton-line.test.ts`).
- **Danger is a hairline, never a fill**: `DESTRUCTIVE_OUTLINE`
  (`action-button.tsx`), its edge at 75% `state-red`: 3.4:1 or better on a
  card, the page, and a menu in both themes, and at least 3:1 against its own
  fill when hovered (**adopted (MMR-1167)**; the 35% it replaced measured 1.7
  to 1.9:1). An action that removes nothing, such as Archive, is a neutral
  outline. Highlighted in the Action menu, the red row's edge
  doubles to 2px of full `state-red` in both themes, since the other rows'
  wash would take its label under 4.5:1. Light adds a fainter wash,
  `line` at 50%, which keeps the label at 5.5:1; in dark that wash took it to
  4.31:1, so the row keeps the menu's fill.
  Unavailable, it is an ordinary unavailable row whose red edge drops to 40%
  of its strength, as a disabled outline's does.

## State marks

A state mark is the small shape before a state's word: a task's status, a
seed's lane, a delivery's lifecycle or hold, a decision's or a question's
outcome, and a signal such as an error. Its **shape says where the state
stands**: not started, lined up, moving, arrived, held, dropped, or in
trouble. Its **hue says what the state means and who holds the work**: one
of six families. Each shape means the same in every family, so a mark reads
in greyscale and under colour blindness, and a new state joins by finding
its cell in the grammar (**adopted (MMR-940)**: eleven solid dots, one hue
per status, set one at a time).

The word beside a mark stays `ink-bright` (Color roles). Only the mark
carries the hue.

### The grammar

Shapes run across and families run down. Each cell names the states that
take that mark. A cell that reads "unused" is a combination no state takes
yet, not a missing state. The last row gives each shape's pattern in a
delivery's member bar.

| Family | Ring: not started | Ring with centre: lined up, to start (blue) or for a verdict (green) | Half: moving | Solid: arrived, settled (green) or reached you (violet) | Bars: held, waiting | Dash: dropped | Diamond: trouble, solid stops, outline warns |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Grey**: not in play, set aside | New (task), Untriaged (seed), Proposed (rule) | unused | unused | unused | Parked (task, seed), Paused (delivery) | Abandoned (task, delivery), Rejected (seed), Dropped (question), Overturned (decision), Expired (access grant), Declined and Withdrawn (change), Retired (rule), Replaced (a rule's past version) | unused |
| **Blue**: work ahead | Ready (task), Agreed (delivery), Needs a check (change) | Queued (task) | unused | unused | unused | unused | unused |
| **Amber**: being done | unused | unused | In progress (task), Running (delivery), Being checked (change); the amber half pulses | unused | Awaiting (task), Waiting on others (delivery) | unused | unused |
| **Green**: acceptance | unused | Under review (task), Milestone (delivery), Checked (a change's check) | Staged (task), Promoted (seed) | Done (task), Landed (delivery), Resolved (seed), Confirmed (decision), Answered (question), Approved (change), In force (rule, version), As intended (a check's case), Success | unused | unused | unused |
| **Red**: wrong | unused | unused | unused | unused | unused | unused | solid: Blocked (task), Error. Outline: Warning, Changed after its check and gaps to answer (change), Not as intended (a check's case) |
| **Violet**: needs you | unused | unused | unused | Needs you, Ready to resolve (seed), Provisional (decision), Your call (change), a pairing request | Stopped (delivery), Left open (question) | unused | unused |
| **Bar segment** in a delivery's member bar | edge only | edge, dashed centre line | diagonal hatch | solid fill | upright stripes | low strip, no edge | cross-hatch |

The amber half is the one state mark that moves: it pulses
on a live record only (a history row's mark stands still). Only its
halo pulses; the mark keeps its full colour, so light amber holds 3:1 at
every point of the pulse. A settled seed shows its outcome's mark, Resolved
or Rejected.

### The marks' geometry

- **Every state mark is 10px wherever it appears**: the sidebar, status
  words, tables, cards, relation rows, banners, legends, and the thread.
  The attention pill's 6px dot is the one exception; it is the pill's, not a
  state's.
- **Where a mark sits.** On rows that share a leading mark column, the mark
  is centred in that 16 column: a Row group's lead mark, a finished row, a
  stacked relation row, and the thread. In
  the sidebar switcher's popup it is centred in the project row's 12
  column. Everywhere else it sits inline before its words, with the gap
  each row states: a status word, a banner's head, a legend, and a run
  strip's counts.
- **Ring**: a 10px circle drawn as a 1.5px inset stroke, open inside.
- **Ring with centre**: the ring, plus a 2.5px centre dot, with at least 2px
  clear between the dot and the ring's inner edge.
- **Half**: the ring, with its left half filled.
- **Solid**: a filled 10px circle.
- **Bars**: two upright bars in the 10px box, each 34% of its width, the gap
  between them 32%, corners 1px.
- **Dash**: 10px wide and 3px tall, centred, corners 2px.
- **Diamond**: a sharp 9px diamond (0.5px corners) centred in the 10px box,
  an SVG shape rather than a rotated rounded square. The outline diamond
  draws a 1.5px stroke.

**A delivery's member bar** is 10px tall: 2 between segments, 2px corners,
and a 1.5px edge in the family hue around a 7px interior. Each segment
draws its shape's pattern in its family's hue:

- Ring: the edge only, no fill.
- Ring with centre: the edge, and a dashed line through the middle, 2px
  tall, dashes 3px with 2px gaps, ending 3px short of each end, so 2.5px
  stays clear above and below it. A segment one member wide still shows it.
- Half: the edge, and a diagonal hatch at 135°, 2px lines 2px apart.
- Solid: a solid fill.
- Bars: the edge, and upright stripes, 2px lines 3px apart.
- Dash: a 3px strip along the bottom, with no edge.
- Diamond: the edge, and a cross-hatch, 1.5px lines at 45° and −45°, 2.5px
  apart.

### The tokens

Each family is one token in each theme. Violet is the `attention` token,
unchanged. The five state tokens replace the eleven `status-*` tokens and
their `-foreground` pairs (**adopted (MMR-940)**). Contrast is WCAG 2.x for
the mark against the card (`well-850`) and the page (`well-900`). The last
column is the lowest of the two tinted selected surfaces: a selected
sidebar row (`accent/10` over `well-950`, rendered `#17242e` dark,
`#e4eee7` light) and a checked Filter pill (`accent/12` over `well-850`,
rendered `#263644` dark, `#e2f0f0` light).

| Family | Token | Dark | Card | Page | Selected, lowest | Light | Card | Page | Selected, lowest |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Grey | `state-grey` | `#807c91` | 3.97 | 4.43 | 3.08 | `#827f8f` | 3.90 | 3.45 | 3.29 |
| Blue | `state-blue` | `#7fbef3` | 8.05 | 8.98 | 6.24 | `#1d6fb6` | 5.25 | 4.64 | 4.42 |
| Amber | `state-amber` | `#fcbf4d` | 9.67 | 10.80 | 7.50 | `#b57500` | 3.81 | 3.37 | 3.21 |
| Green | `state-green` | `#4a9c42` | 4.67 | 5.21 | 3.62 | `#265721` | 8.51 | 7.53 | 7.17 |
| Red | `state-red` | `#f66c6d` | 5.55 | 6.20 | 4.30 | `#b01d28` | 6.88 | 6.09 | 5.79 |
| Violet | `attention` | `#af8de6` | 5.92 | 6.61 | 4.59 | `#6d4bb8` | 6.27 | 5.55 | 5.28 |

- **Amber is the lightest family and green the deepest chromatic family, in
  both themes.** (In dark, the grey sits deeper than green.)
  Their OKLCH lightness differs by 0.22 in dark and 0.21 in light, so the
  two part by lightness as well as hue.
- **The grey is the ink's own violet-cast grey,** never fainter than
  `ink-faint`: 3.97 against 3.43:1 on a dark card, 3.90 against 3.68:1 on a
  light one.
- **Red is the one state hue that draws text**: error text and the
  destructive outline's label, at 5.55:1 on a dark card and 6.88:1 on a
  light one. Every other state's words are ink.

### The pair check, as it stands

Two marks that can appear together share a shape only while their hues stay
at least 10 apart, measured as OKLab ΔE ×100 after each full-severity
Machado 2009 simulation (protanopia, deuteranopia, tritanopia), in both
themes. Every same-shape pair in the set today, with its lowest figure:

| Shape | Pair | Where they meet | Lowest |
| --- | --- | --- | --- |
| Ring | New and Ready, Proposed and Needs a check (grey, blue) | Tasks table, sidebar, a change's rules | 10.4, protanopia, light |
| Ring with centre | Queued and Under review (blue, green) | Tasks table, a delivery's bar | 14.6, tritanopia, light |
| Half | In progress and Staged (amber, green) | Tasks table, a delivery's bar | 15.7, protanopia, light |
| Bars | Awaiting and Parked, Waiting on others and Paused (amber, grey) | Tasks table, a delivery's hold | 12.8, tritanopia, light |
| Bars | Paused and Stopped (grey, violet) | a delivery's hold | 10.9, tritanopia, light |
| Bars | Waiting on others and Stopped (amber, violet) | a delivery's hold | 15.3, tritanopia, dark |
| Solid | Done and Needs you, Resolved and Ready to resolve, Confirmed and Provisional, In force and Your call (green, violet) | Home, seed lanes, decision rows, a rule and its change | 11.4, tritanopia, light |
| Diamond | Blocked or Error and Warning (red, red) | signals | one hue; the fill separates them |

Two states of one record may share a mark whole, shape and hue, when both ask
the same of the reader and never show together, and the word beside the mark
tells them apart: Changed after its check and gaps to answer, Declined and
Withdrawn (**adopted (MMR-1106)**).

Hue pairs that merge under a simulation never share a shape. Red and green
fall to 4.1 under protanopia in light, but Blocked is a diamond and Done a
circle. Blue and violet fall to 3.3 under deuteranopia in light, but Ready
is a ring and Needs you a solid circle or bars.

### Placing a new state

1. **Choose the hue by what the state means and who holds the work.** Use
   the family whose one-line meaning fits: grey, blue, amber, green, red, or
   violet.
2. **Choose the shape by where the state stands**: not started, lined up,
   moving, arrived, held, dropped, or in trouble.
3. **Run the pair check.** Two marks that can appear together (in one
   lifecycle, one bar, or one lane set) may share a shape only if their hues
   stay at least 10 OKLab ΔE ×100 apart after each full-severity Machado
   2009 simulation (protanopia, deuteranopia, tritanopia), in both themes.
   If a pair falls short, choose another shape that keeps the meaning, or
   adjust the family's colour and run the check again for every pair.
4. **Check contrast.** The mark keeps at least 3:1 on the card, the page,
   and the tinted selected surfaces (a selected sidebar row, a checked
   Filter pill), in both themes.
5. **Give it a bar segment.** If the state can sit in a delivery's member
   bar, it takes its shape's pattern from the grammar's last row.

Exceptions:

- **Never use the accent teal.** Accent is for focus, selection, and links
  (Color roles), and it marks no state.
- **Violet marks a state whose meaning is that it waits on the operator**:
  for example Needs you, Ready to resolve, a pairing request, Provisional,
  a guidance change's Your call, Stopped, and Left open. A delivery's stop is violet unless its
  owner is `others`: that one reads _Waiting on others_ after amber bars, the
  mark of an Awaiting task, and a stop with no recorded owner reads _Stopped_ (**adopted (MMR-1129)**: every stop was violet). A
  lifecycle state keeps its lifecycle hue even
  when the record asks for the operator: a Blocked task you own stays red,
  and the inbox, the Needs you list, and the alert carry the ask. Under review
  is work in flight, so it is green.
- **A chip that describes the record, not where it stands, takes no mark
  and stays ink**: priority, grooming (Not groomed, Needs answers,
  Groomed), and staleness (Feed blocks, Chip row).
- **Frozen is a status word with its ink snowflake** (Artifact page), not a
  state mark.
- **An error takes the solid red diamond where the error is a state** (a
  brief run that did not finish, the offline banner). Error text and a
  destructive button's hairline and label take the red hue without a mark.

### Every place a state's hue draws

One map from each state to its family and shape feeds every place below.
No surface keeps a map of its own (**adopted (MMR-940)**: `STATUS_META`,
`TRANSITION_DOT`, `SEED_LANE_DOT`, `MOVE_DOT`, and `eventDot` each held
one).

- **A 2px card left border** takes its state's family hue. It carries no
  shape, so it only repeats the card's own status line.
- **The timeline's transition dots, the seed history's move dots, and a
  delivery journal's event dots** draw the state's mark, 10px, in the
  thread's 16 dot column. A seed's move to Untriaged takes the grey ring.
  A journal event that moves no state keeps its `ink-dim` dot, which
  is not a state mark.
- **A run strip's time bar** fills in the family hue of the state the
  status line leads with, as a plain fill with no pattern: the words above
  it carry the shape. Running is amber, Milestone and Landed green,
  Abandoned grey. Under a hold the bar matches the line's mark: Paused grey,
  Stopped violet, since it waits on the operator, and Waiting on others
  amber.
- **A delivery's member bar** draws each member's segment pattern
  (The marks' geometry): Ready and New the edge only, Awaiting and Parked
  upright stripes, Blocked the cross-hatch.
- **The Shipped summary's bars** fill in `state-green` (Done), today's bar
  45% `state-green` in `well-850` with a 1px `state-green` edge (Feed
  blocks).
- **The agent card's token bar** keeps `accent/55` for the share used while
  within budget: it is a measure, not a state. The hatch of tokens reserved
  by runs in flight is amber, being done. Over budget, the used share takes
  `state-red`, trouble.
- **Doctor and Record health findings, and the pairing page's notice that
  approving replaces a device's token,** lead with the red outline diamond,
  Warning. Their words are ink, and a banner keeps a 1px `state-red` edge
  at 40% with no wash. A State banner takes the same edge with its `warning`
  tone (**adopted (MMR-1106)**). A findings count chip is ink.
- **Settings › Notifications' old-key line** leads with the red outline
  diamond, and its words stay `ink-dim`.
- **A Settings summary's ok value, and a device or an access grant in use,**
  take the solid green mark (Success) before ink words. One never used takes
  the grey ring. A grant past its expiry takes the grey dash, its name draws
  in `ink-dim`, and its last line leads with the word Expired
  (**adopted (MMR-1131)**).
- **The offline banner** leads with the solid red diamond (Error).
- **An invalid field's edge** is `state-red`, with no mark. Its error line
  under the control carries the words, and its label stays `ink` (**adopted
  (MMR-1167)**; it turned red with them).
- **A device pairing request** takes the solid violet mark.
- **The Brief tab's unread dot** stays a 7px `accent` dot. It is not a
  state: it marks a navigation target with something new to read, as a
  link would (Pages).

## Changed words

Where the console shows how a text changed, such as a guidance rule's proposed
wording against the wording in force, it marks the words. A mark has no hue,
because teal, green, and violet each say something else here: it differs by
wash, line, and weight (**adopted (MMR-1106)**). `MarkedWording` draws the text
and `MarkKey` the key. The key names late edits for the comparison in view.
In a task agreement, **Just added** marks words added since the version
on screen (**adopted (MMR-1211)**).

| Mark | Look | Mark |
| --- | --- | --- |
| Added (`ins`) | an `ink-bright` wash, 12% dark and 8% light, 2 radius and 1 at each side; the words `ink-bright` over a 1px `ink-dim` underline, 3 below them | **adopted (MMR-1106)** |
| Removed (`del`) | the words `ink-dim`, struck through in `ink-dim`; no wash | **adopted (MMR-1106)** |
| Edited after the check (`ins`) | an `ink-bright` wash, 22% dark and 18% light, 2 radius and 3 at each side; the words `ink-bright`, 600, over a 1px wavy `ink-bright` underline, 2 below them. It marks the late words alone and stands over Added | **adopted (MMR-1106)** |
| The key | above the text wherever marks show: each mark's name in its own look, 13 / 20, 16 apart and wrapping, with only the marks the text can hold | **adopted (MMR-1106)** |
| A quotation | what changed, to the ends of its sentence, or 8 words of a long one. "…" stands for 6 or more unchanged words, and a shorter stretch is quoted. A table or a code block shows whole, and a list item keeps its number | **adopted (MMR-1106)** |

- **A passage reads as one change.** Fewer unchanged words between two changes
  than either change holds join them. A whole unchanged sentence never does.
- **The words are compared as they render.** A word whose emphasis, heading
  level, or link address changed counts as changed, as does a reference to
  another footnote, and a mark sits inside the formatting, never across it.
- **Both texts in one** strikes the removed words before the ones that took
  their place. A paragraph or list item that went stays a struck block of its own.
  A removed link is plain words, followed by its old address when the text no
  longer leads there. Words removed at either end of a link stand outside it,
  so its underline never runs under them.
- **Fenced code is dark in both themes**, so a mark inside it takes the dark
  theme's `ink-bright` and `ink-dim` (`machine-ink-bright`, `machine-ink-dim`).
- **A new layout for the same words** (nesting, a list's kind, a quote, a
  paragraph break) has no mark. The screen shows both texts and says only the
  layout changed. It says the wording stays the same only when the stored texts
  are equal.
- **Each run is named for a screen reader** at its start and end, in every
  paragraph it crosses: "added" and "end of added", "removed" and "end of
  removed", "edited after the check" and "end of edit".
- **A very long text is not compared word by word.** Past the comparison's
  budget, a stretch with no sentence in common reads as replaced.

## Spacing

A 4px grid. The scale, in px: **4, 8, 12, 16, 20, 24, 32, 40**. 6 survives
only inside compact chips and menus (existing, `gap-1.5`); forms do not use it.

### A form

| Between | Value | Mark |
| --- | --- | --- |
| Label and its control | 8 | **adopted (MMR-743)**: `Field` is `gap-1.5` (6); a 14px label needs more air |
| Control and its help or error | 8 | **adopted (MMR-743)**: same reason |
| Label and the optional marker on its line | 8, baseline-aligned | **adopted (MMR-743)** |
| One field and the next | 24 | **adopted (MMR-743)**: today's sheets use 12–16, the measured cause of cramming |
| A lone checkbox row after a field | 24 from the control above to the row's text; the row's extra height is pulled back with a negative margin | **adopted (MMR-743)** |
| One group and the next | 32, a `line` hairline, then 24 | **adopted (MMR-743)** |
| Group heading (ink-bright 16/600) and its first label (ink 14/500) | 20, line box to line box. A collapsible heading is a 44 (phone) or 36 (desktop) button; its extra height is pulled back so the visible 20 holds | **adopted (MMR-743)** |
| Group heading and its explanation paragraph | 12, line box to line box: the paragraph belongs to the heading more tightly than a field does | **adopted (MMR-743)** |
| Help line and the button it explains | 16 | **adopted (MMR-743)** |

Help is not bound by a narrow control: it starts 8 below the control and
wraps at the 440 help measure, not the control's edge.

For a Choice, a few one-word options that fit on one row are a Segmented Control, options whose labels run
past a word are a Radio, and a longer fixed list is a Select. One recorded
exception: Launch in T3's Workspace stays a Segmented Control, as in the source
mock, though "Project checkout" and "New worktree" run past a word; its two
options fit one row at every width. A second: a T3 model option's values come
from the provider, unknown in advance, so it takes a Segmented Control only when
every label is one short word (at most 8 characters for one or two choices, 6
for three, 4 for four, counting Unset) and a Select otherwise, never a Radio.
A third: the Seeds list's Filter sheet takes Show as five segments (All, To
triage, To resolve, Parked, Settled), though two labels run past a word, as
the picked mock drew it (**adopted (MMR-725)**). Each segment is sized to its
label with 6 of padding a side on a phone and is 44 wide at least, its label
in a box at least 32 wide (the Segmented Control's `fit`): the row fits on one
line at 390, where equal shares cut "To resolve". Where the labels still do not
fit (a 320 phone), a `fit` label wraps to two 20 lines inside its 44 segment,
balanced, and no segment shrinks below its longest word or 44, so no label
clips (**adopted (MMR-731)**: Show's labels clipped by about 10 at 320).
Where even that row cannot fit (200% text on a phone, or Show's five
segments at 320, 2 over), a `fit` track wraps onto more rows, each segment
still 44 tall (38 from `md` up), rather than run past the sheet, and a field
track grows to hold a label that wraps to two lines (Completion's "Open-ended"
at 200%, and Show's "To triage" and "To resolve" in their equal desktop shares,
which make that track 46 rather than 44) rather than clip it; the 32 label floor is in px, as the tap target is, so it does
not grow with the text (**adopted (MMR-795)**: at 200% text Priority's `p2`
ran 23 past the sheet on a phone and `p3` 10 on desktop).
A fourth: a task's Grooming in the edit sheet takes three segments (Not
groomed, Needs answers, Groomed), though two labels run past a word, as the
picked mock drew it (**adopted (MMR-731)**). Its segments are sized to their
labels on a phone by `fit`, as Show's are: the row fits at 390, and at 320
"Not groomed" and "Needs answers" wrap to two lines. The sheet's Size and Priority
take `fit` too, so "Medium" and "None" fit at 320, where equal shares cut
them. From `md` up, `fit` segments share the track in equal widths, as every
field track's do (`px-3`). Priority's
values are mono with `--mono-adjust` (the option's `mono`); None stays sans.
A fifth: the Tasks list's Filter sheet takes Sort as four segments (Up next,
Recent, Priority, Oldest), though "Up next" runs past a word, as the picked
mock drew it (**adopted (MMR-944)**). Its segments are sized to their labels
on a phone by `fit`, as Show's are, so all four labels show whole at 320, and
at 200% text the track wraps rather than clip a label.
A sixth: the New grant sheet's token step takes the client as three segments
(Claude Code, Codex, Other), though "Claude Code" runs past a word, as the
picked mock drew it (**adopted (MMR-1131)**). Its segments are sized to their
labels on a phone by `fit`, as Show's are.
A form should not need a stacked choice
list; where a Radio stacks, it follows these numbers:

| Stacked choice list | Phone | Desktop |
| --- | --- | --- |
| Label to the first row's text | 8 visible | 8 visible |
| Row height | 44 | 36 |
| Text to text between rows | 22 (44 − 22) | 14 (36 − 22) |

On desktop the row-to-row text gap (14) is larger than the label gap (8), so
the label still binds to the first row. On a phone the 44 tap row forces 22;
there, prefer a Select.

A filter sheet's fields take a pill choice instead (**adopted (MMR-724)**;
List page, The Filter sheet), since a filter's many short values fill rows
of pills better than a stacked Radio or a Select. A single choice is a radio
group (the Tasks list's Show) and a multiple choice a group of checkboxes
(Status, Priority, Size, Tag), both native inputs. Each option is a 36 pill
in a 44 tap area on a phone. Unchecked, its label is 14 / 20 500
`ink-bright` with a 1px `ink-faint` edge, `ink-dim` on hover. Checked, it
takes the selected segment's look, the `accent/12` wash with a 1px `accent`
ring, and its label turns 600 `accent-foreground`. Weight, wash, and ring
carry the state without hue, so neither a single nor a multiple choice adds
a check glyph. Keyboard focus draws on the pill for both: a 2px `accent`
outline at 2px offset, outside the pill as a button's is, not a segment's
inset outline. Every other form keeps the Segmented Control, the Radio, and
the Select, and so does a filter sheet's choice of a few short options on
one row (Sort). The Seeds list's Show is the third recorded exception above:
five segments, though two labels run past a word; the Tasks list's Sort is the
fifth, four segments with "Up next" among them.

### Sheets, panels, dialogs

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Side padding of a Form sheet or a Content sheet: header, body, footer | 20 | 32 | **adopted (MMR-743)** in `FormSheet` and `ContentSheet`: Drawer is `p-4` (16) at every width. An Action menu's sheet keeps its own rule: 44 rows across its width, its heading on the rows' 20 inset, ending in a Cancel row that a separator sets apart from the last group (MMR-911) |
| Header | 20 top and bottom after `env(safe-area-inset-top)`: 68 tall with a title alone, 92 with a context line. The close's 44 hit area centers on the title line | 28 top, 20 bottom; the close's 36 hit area centers on the title line | **adopted (MMR-743)** |
| Body | 24 top, 32 bottom. In the Form and Filter sheets the bottom padding is in px, as the 24 a rest keeps under the header is, so at a large text size the end of the scroll rests cleanly wherever the last field fits the body with both; where it fits without them, both shorten (A last field that fits only without its gaps, below); the gap drawn between fields is in rem and grows | 32 top, 40 bottom, the bottom likewise in px | **adopted (MMR-743)** |
| Footer | 12 top, 12 + `env(safe-area-inset-bottom)` bottom | 16 top, 16 + `env(safe-area-inset-bottom)` bottom, which is 16 but on a phone held sideways; the buttons wrap, rows 8 apart, where large text leaves one row too short. At every width a button too long for a row of its own wraps its label, centred, and grows past 44 | **adopted (MMR-743)**; the desktop inset **adopted (MMR-947)**; the wrapping label **adopted (MMR-1164)**: at 320 wide and 200% text "Show 12 artifacts" ran off the screen |
| Large text, Form and Filter sheets | the header and footer stay put while they leave the body its least view: the 24 a rest keeps, one field of one line (its label, 8, and its control: 72, in rem), and the end padding, 128 at the default text size and 200 at 200%. When the content overflows and they would leave less, the whole sheet scrolls, header and footer included, so the footer follows the last field and every control can be reached. The room leaves out what the choice changes, so the sheet does not flip back and forth; where a scrollbar takes width, a window near the threshold can keep the state it was in. A change of state keeps the first field in view as far below the top of what scrolls as it was. A bottom sheet's grip, and the inset under a status bar, stay put above what scrolls: while text is scrolled under the grip, 12 of its ground stays under it, closed by a 1px hairline (`ink-ghost` in dark, `line-bright` in light) | the same rule, its least view 136 and 208 | **adopted (MMR-1165)**: at 200% text in a window 450 tall, or on a 320 × 568 phone, Save sat at or past the screen's edge |
| Sides under a notch | the side padding above plus `env(safe-area-inset-left)` and `env(safe-area-inset-right)`, in the header, body, and footer; the ground and hairlines still run to both edges | the right inset only, since the panel's left edge stands away from the screen's (The frame's side insets) | **adopted (MMR-947)** |
| Footer note | one line, 13/20 `ink-dim`, directly above the full-width commit inside the bottom bar, 8 above it | left of the footer, vertically centred on Cancel and the commit, at least 16 clear of Cancel; at least 160 wide, so where large text leaves the buttons too little room they take the row under it together | **adopted (MMR-743)**: today in the body; the source keeps it in the footer row |
| Title and context line | 4 | 4 | **adopted (MMR-743)** |
| Buttons in a row | 12 | 12 | **adopted (MMR-743)**: `DialogFooter` is `gap-2` (8) |
| A Reason with `roomy` (Send back, Decline a guidance change) | 20 all round, its buttons 12 apart and 44 tall | the same, its buttons 36 tall | **adopted (MMR-1106)**: its buttons are 28 in 12px without it |
| Dialog (a question) | 20 all round, 16 between blocks | 24 all round, 16 between blocks | **proposed**: today `p-4 gap-3` |
| A Destructive confirm with `roomy` (Revoke an access grant) | 20 all round, 16 between blocks, its text 13 / 20, its buttons 12 apart and 44 tall | the same, its buttons 36 tall | **adopted (MMR-1131)**: an answer of three sentences, and a button that names the grant. Its title and commit label take formatted text, so a grant's name stays in mono; the title wraps a long name and the button shortens it |

A Content sheet scrolls whole: its title and its Done move with what it shows.
A named option, `reading`, is for a long text, such as the changed wording of a
task's rules:

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Surface | the content-sized bottom sheet: its grip 12 from the top, its top edge the `sheet-seam`, and in light the upward shadow of a Select's bottom list. A Content sheet without the option keeps its `line` edge and `shadow-overlay` | the 440 panel | **adopted (MMR-1108)** |
| Header | pinned: the title 21 / 28, 600, wrapping, an optional context line 4 under it, 13 / 20 `ink-dim`, and Close, a 44 target centred on the title's first line. The title sits 12 under the grip, and the header closes 20 under its last line | the same, 28 over the title; Close is 36 | **adopted (MMR-1108)** |
| Body | the Body row's padding above, and it alone scrolls. While it overflows it is a named tab stop between Close and Done, so the keyboard can scroll it | same | **adopted (MMR-1108)** |
| Footer | pinned: one Done, 44 tall and full width, in the Footer row's padding | 44 tall, content width, 20 side padding, at the right | **adopted (MMR-1108)** |
| Scroll cue | at both bars: the header's as below, and while text runs on under the footer, the footer's mirrored (Preview panel) | same | **adopted (MMR-1108)** |
| An item (`ContentSheetItem`) | its title 16 / 24, 600, `ink-bright`, wrapping; its detail's parts right under it (Feed blocks, Detail parts); its text 12 below; 32 between items, and 16 from a key above the first | same | **adopted (MMR-1108)** |
| Opening at an item | the item named by `openAt` is in view and its title takes focus. An item whole in view at the top of the text stays there, as the first does, under the key; any other rests 24 below the header. The last ones rest where the scroll ends. The text may still load: the item keeps its place until the first key, press, or wheel | same | **adopted (MMR-1108)** |
| Large text | the body keeps 80 of height at least. Where the bars would leave it less, as at 200% text on a phone held sideways, the whole sheet scrolls, so Done stays in reach | same | **adopted (MMR-1108)** |

Header and footer are separated from the body by a `line` hairline, and both
stay put while the body scrolls, until large text or a short window leaves the
body too little room (the Large text rows above). Nothing sits below a form's
commit row.

The preview panel keeps these sides and the body's padding, all of it in rem,
so it grows with the text, but has its own
width, scrim, header, footer, edges, and phone height: see Feed blocks,
Preview panel.

- **A footer note says what the commit leads to,** so it lives in the footer.
  Each commit button references it with `aria-describedby`.
- **When content is scrolled above the fold,** the pinned header gains a
  hairline shadow (`0 1px 0` plus a 4px soft drop: black 35% and 45% in
  dark, `#222039` at 6% and 10% in light), and its hairline steps from
  `line` to `ink-ghost` in dark and to `line-bright` in light, the footer's
  overflow cue mirrored (Preview panel). Both disappear at the top, and at
  rest nothing changes. The hairline carries the cue in dark, where a black
  shadow does not show on `well-800` or `well-850`. Every surface that
  `useScrollCue` drives shows it alike: the Form sheet, a Content sheet to
  read, the preview panel, the desktop inspector, the Walkthrough's fixed top,
  and the list of the Record picker and the sidebar's switcher, whose search box has no hairline
  at rest; there the stepped rule shows only while the list is scrolled, at
  the foot of the head, 8 below the search box, so it never doubles the
  search box's own edge (**adopted (MMR-938)**: the header took the shadow
  alone, and in dark nothing showed that rows sat above).
- **A resting scroll keeps a field gap at both bars.** At any resting
  position after the body has scrolled (the end of a scroll, a restored
  scroll, a still), the first visible label sits at least 24 below the
  header hairline at every width, which is the field gap, and nothing above
  that label shows: no control without its label, no sliver of a field. The
  body's own top padding (24 on a phone, 32 on desktop) applies only before
  it scrolls. The last visible block clears the footer hairline by at least
  the body's bottom padding (32 on a phone, 40 on desktop), measured from a
  choice row's whole tap row (44 or 36), not its text. Both clearances give
  way only at the end of a scroll whose last field fits without them (A last
  field that fits only without its gaps, below). Neither bar ever cuts
  a field, a group heading, or a choice row. A rest measures a checkbox row
  or a collapsible heading by its text, not its pulled-back tap row, and when
  the field gap would leave a sliver of the block above showing (a group
  heading sits 20 above its first label), the rest hides that block whole and
  the label sits 20 below the header. The body clips its top pixel row
  (`clip-path: inset(1px 0 0 0)`), so a focused control's 1px outline at a
  rest never paints on the header line; before any scroll that row is
  padding.
- **Focus moves to a rest.** When a control takes focus out of view, the
  body scrolls to the nearest rest that shows its field whole, the control
  clear of the footer by the body's bottom padding, or by what is left of it
  where the last field's gaps shortened, whose rest is the end of the scroll;
  when no rest holds it, it scrolls the least that shows the control whole. A focused control is never
  under a bar (WCAG 2.4.11). The body does not use scroll snap: a mandatory
  snap re-rested a focused field under the header in Chromium, so a scroll
  the operator leaves mid-way stays where it is.
- **When whole fields cannot fit between the bars, add bottom scroll room;
  never cut a field.** If the natural end of the scroll would leave a field
  part-hidden under the header, the body grows its bottom padding until the
  end lands on a clean rest. Because the resting clearance equals the field
  gap, the end can rest between any two fields at every width, so the added
  room stays small. When content that is not a field follows the last block
  (a group's explanation, or a button under it), the end may also rest where that
  block is hidden whole. Example: Launch in T3 with Advanced open rests with
  Reasoning effort 24 below the header. A 32 desktop clearance was tried in
  MMR-743's mocks: the end could rest only where a group started, which left
  a stranded group hairline and about 300 of empty room. A scroll so short
  that the first label still has its 24 under the header at the natural end
  leaves no field part-hidden, so it adds no room (**adopted (MMR-1164)**: the
  Seeds Filter ended on Kind alone over 374 of empty body at 200% text).
- **A last field that fits only without its gaps takes them.** When the last
  field fits the body, but not with the 24 over it and the end padding under
  it, the end of the scroll shows the whole field: the end padding shortens
  first, down to the 4 a focus outline takes, then the 24 over the label, and
  last those 4. A field taller than the body keeps the end padding and scrolls
  (**adopted (MMR-1165)**: at 175% text, Filter artifacts ended with its only
  label cut under the header).
- **A sheet that scrolls whole rests by the same rules** (Large text). It
  has no bars, so its rests are measured from the top of what scrolls, or
  from under the grip's ground where that lies over it, its end is a rest,
  it adds no room, and a focused field already whole in view stays where
  it is, so a form opens with its title in view when the field focus
  starts on fits. The header casts no scroll shadow, since it scrolls away
  itself. A control the keyboard focuses in the header scrolls the least
  that shows it whole, and one in the footer moves to the nearest rest,
  the end among them, that does.
- **Initial focus goes to the first field,** not to a later control. A form
  whose first field is a Choice already set (a seed's Kind) opens on the
  field the operator fills next.

### The Walkthrough

The Walkthrough covers the whole console, so it has no sheet edges. Its fixed
top (the offline notice when it shows, the header, and a phone's segmented
bar) stays put while a screen's body scrolls, and so does the reply bar at
the foot of a step or of the check step.

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Fixed top | the header on `well-950`: 12 top and bottom, 20 sides, the close's 44 target. On a screen with steps the segmented bar follows on the same fill: 4 tall, 12 below the title row, 12 above the `line` hairline that closes the fixed top; the current segment `attention`, those done `attention` at 55%, those ahead `line-bright` | the header, 24 sides, the close's 36 target, the `line` hairline under it; no segmented bar, and the progress reads as text, "2 of 5" | **adopted (MMR-875)**: the segmented bar sat under the header's hairline, on the body's surface |
| Body | 24 top, 32 bottom, 20 sides | 32 top, 40 bottom, 48 sides, one 600 column | existing |
| Sides under a notch | the fixed top, the body, and the reply bar add each side's safe-area inset to their side padding | the same, except that beside a rail the body and reply bar take the right inset only, and the rail takes the left | **adopted (MMR-947)** |
| Reply bar | 12 top, 12 + `env(safe-area-inset-bottom)` bottom; the effect line, 8 to the note on its own row, 8 to Back with the button filling the row beside it | 16 top, 16 + `env(safe-area-inset-bottom)` bottom; the effect line, 8 to one row: Back, the note, and the button, at least 220 wide, 8 apart. The note keeps its one 44 line: where its column there would be narrower than its placeholder on one line (beside the rail on a narrow desktop, about 127 at 844 and 171 at 768, or a phone held sideways), it takes the phone's own row above Back and the button, which stays content width at the right. The bar is then 52 taller, and its placeholder never wraps | **adopted (MMR-947)**: the note squeezed to 121 beside a rail held sideways, its placeholder wrapped to three lines, and the bar grew to 149, 38% of the screen |
| Reply bar with no Back | on a screen with nothing to go back to, such as a refused approval: no note, and the button fills the row | the button keeps its width and its place at the right of the 600 column | **adopted (MMR-1106)** |
| A guidance change's steps | one screen a rule: its kind, ID, and Applies to, 12 to its title; the whole proposed wording at the reading size (16 / 25), then what it says now, cut to what changed, behind a 2px `line-bright` rule, then the reason; each label 13 / 20 600 `ink-dim`, 24 above and 8 below. Then what the check found, and the call, whose two ways out sit in the body away from the commit | same | **adopted (MMR-1106)** |
| A ruling refused because the change moved | the steps, the rail, and Back go; a warning banner says what moved and that nothing was approved, over each rule that moved with its late words marked, and the bar holds the one thing to do next. Words typed and not sent stay on the screen, with a button that copies them | same | **adopted (MMR-1106)** |
| The rail's closing step | (no rail) | the last entry, named and marked by the walkthrough: "Check and send" with the send glyph for decisions and questions, "Your call" for a guidance change | **adopted (MMR-1106)**: the rail named it "Check and send" everywhere |
| An option's detail | 4 under its option's text: 13 / 20 `ink-dim`, whole, never clamped, with no control to open it; measure 440, `text-wrap: pretty`; its line breaks show | same; the measure takes effect once the column is wider than 440, from a viewport of about 880 beside the rail | **adopted (MMR-875)**: it clamped to 2 lines (3 on desktop) until its option was selected |
| Scroll cue | once the body has scrolled, the fixed top takes the pinned header's shadow, and its closing hairline steps from `line` to `ink-ghost` in dark and `line-bright` in light (MMR-938). While the body runs on below the reply bar, the reply bar's hairline steps from `line` to `ink-ghost` in dark and `line-bright` in light, and its top edge takes the upward shadow. A body that fits shows neither, and a screen with no reply bar (done, empty, loading) shows the fixed top's cue alone, its shadow and its stepped hairline | same | **adopted (MMR-875)**: `useScrollCue`, as the preview panel |

Selecting an option changes no row's height: only its radio and its text's
ink change in the answers, so no row moves under a thumb. The question
walkthrough's rows that open a box (_Answer it_, _Still needs answers_) are
last in their group, so the box opens below every row and none moves.

### Copy value

Text the operator takes somewhere else: an access grant's token, or the command
that connects an agent (**adopted (MMR-1131)**, `patterns/copy-value.tsx`).

- The text stands whole, never cut, in a box of 8 radius and 12 padding with a
  1px `line-bright` edge, 13 / 20 mono with `--mono-adjust`. A value sits on
  `well-800` and breaks anywhere; a command sits on the machine ground of a
  fenced code block (`machine`, `machine-ink`), dark in both themes.
- Its label, or a line to read first, stands 8 above the box, and help 8 below.
  The button follows 16 below: 44 tall, full width on a phone and content width
  from `md`.
- **The answer shows in place, not in a Notice,** which on a phone would cover
  the sheet's Close. The button reads Copied for 2 seconds, at the width it had.
  When the browser refuses its clipboard, as it does on a page served over plain
  HTTP, the text is selected and a line in the danger ink says to copy it from
  there.

### Toast (the Notice)

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Place | top, 8 below the app bar's bottom hairline, 14 from the sides, the phone page's gutter, so its edges line up with the cards below it; it never covers the bar or sits on its hairline. While a Walkthrough covers the console, 8 below the layer's fixed top instead | bottom left on the content column's 20 gutter: 20 from the content area's left edge (past the sidebar when it shows) and 20 above the content area's bottom edge, past the version footer's strip, 356 wide | **adopted (MMR-743)**: `NoticeHost` places it from the bar and footer heights the shell measures, `--top-bar-height` and `--version-footer-height`; an open Walkthrough sets `--layer-top-bar-height` from its fixed top (MMR-744), which holds a phone's segmented bar (MMR-875) |
| Surface | `well-850`, 8 radius, and an edge brighter than a card's `line`: in dark a 1px `ink-ghost` edge (about 2.6:1), since tone and edge alone carry it; in light a 1px `line-bright` edge with the menu's drop (`0 8px 24px`, `#222039` at 12%) plus a 2px contact shadow (`0 2px 6px`, at 10%). The overlay ramp's 48px drop washed out the card under it, so the light shadow is the menu's | same | **adopted (MMR-743)**: today `well-900` (the page's own fill) with `shadow-2xl` |
| Padding | 4 around the action, 16 before the text | same | **adopted (MMR-743)** |
| Text | 14 / 20 ink; the record's name ink-bright 600 | same | **adopted (MMR-743)** |
| Action | `accent-foreground` 600 text button, named for its effect ("Undo"); a Dismiss (×) follows it, so a keyboard can clear the Notice | same | existing |

A Toast floats; it is never mistaken for a card in the list below it. It
takes a menu's surface but a deeper shadow than a menu, with a `line-bright`
edge where a card has `line`, so it reads above the page without a scrim.
The page it appears on is the page the console lands on: after Archive
project, Home, where the archived project's name appears only in the Toast.

**Large text** (**adopted (MMR-1212)**). When the sidebar is visible, a
Notice starts inside the content column even if large text moves it to the
top. Dismiss has the same 44px upper bound as a sheet's Close button.

**Content under a Notice.** A Notice floats over whatever is beneath it, and
the page does not move or pad for it. On a phone it covers the top of the
first card for its few seconds; the card is still there when the Notice
times out, is dismissed (×), or is swiped away, and a list never jumps to
make room and jumps back. A route's banner under the top bar, such as
Offline, is covered the same way: the banner is a standing state that is
still showing when the Notice goes, while the Notice is the outcome of an
ask that just closed, so the newer message takes the place for its moment.
A Notice that needs to stay longer than a banner would be a banner itself.

### Pages

| Where | Value | Mark |
| --- | --- | --- |
| Page gutter | 20 (`p-5`); 14 on a phone where cards run edge to edge (`max-md:px-3.5`) | existing (`RecordColumn` in `work-page.tsx`, `focus-queue.tsx`) |
| The shell under a notch | the top bar adds each side's safe-area inset to its side padding, its ground running to both edges; the routed page under it takes the two insets as its own padding, so every page's gutter starts past them; the version footer and a Notice banner add them inside their own grounds, and the Offline banner and a list group's band reach past the page's insets to the edges (The frame's side insets) | **adopted (MMR-947)** |
| Home's page head | the page title (`text-page`, the day: "Monday, 23 November"), 4 to the one summary sentence (`text-body` ink, at most 62ch), then 20 to a `line` hairline and 32 from it to the first section; the column 900 at most, 16 top on a phone and 24 on desktop. The sentence counts the inbox entries on the badge, then the work: "5 entries in your inbox want attention. 6 tasks are running, and 4 have shipped this week." ("1 entry in your inbox wants attention."). With none, and until the inbox read lands, it opens with the work | **adopted (MMR-722)**; the entries **adopted (MMR-1127)**: it counted the cards that need you and the items they hold |
| Home's Inbox | the first section: the entries whose kinds have their badge on, in the inbox's order, as a deck (Needs you deck) headed "Inbox" and "5 on your badge", with Dismiss on each card and See all to `/inbox`. A card is its record's needs-you card, with that card's status line, title, detail, button, and preview. A heavy one's detail leads with its weight (Feed blocks, Detail lead): "Holding up 3 tasks." before the reason ("Holding up work." with no task to name), or "At milestone." before "3 open decisions across 4 tasks.", and a question whose task still waits leads with "Still waits on BCN-3." before the question, as the same cards do elsewhere (Needs you deck, What an answer does). A guidance change's card, whose status line says _Your call_, leads its detail with "Guidance change." before "2 rules." A brief is a page card: the word _Brief_ with no mark, the project's key, its name as the title, and "4 pieces." Until the review read brings an entry's card, the detail is the inbox row's own (its reason, its question, or its counts), after the same lead, the card has no button, and its preview shows how that read stands. An entry that opening clears stays in its place until its preview closes. A walkthrough opened from a card returns focus to it, or to the page once reading cleared it. With no entry on the badge, the quiet line takes the section's place: "Nothing on your badge. 10 cards need you." ("1 card needs you.") over the quiet door _Open Needs you_, or "Nothing needs you." alone. Neither shows until both reads have answered: while the inbox read is pending, the head "Inbox" over a Skeleton, or once it failed with nothing cached, over one 12 line in `state-red`, "Couldn’t load your inbox." | **adopted (MMR-1127)**: the first section was the whole needs-you set |
| Home with no active project | once the archive read has landed: one line in 12 `ink-dim`, "No projects yet." when the store holds no project or "Every project is archived." when it holds only archived ones, 12 above _+ New project_ (44 tall on a phone, 36 from `md` up); with every project archived, "See N archived projects" ("See 1 archived project") beside the button, 16 after it, in the See all treatment (13 / 20, 500, `accent-foreground`, underlined on hover), a 44 target on a phone and 36 from `md` up, to `/projects`, where the Archived fold holds them; the shell frames no sidebar in either state. While no archive data is available (the first read in flight, or failed with nothing cached), Home draws its feed; a failed refresh over cached archive data keeps the prompt | **adopted (MMR-791)** |
| Inbox | `/inbox`: Home's page head ("Inbox", "10 entries, heaviest first." or "1 entry.", the hairline), then up to two feed sections 32 apart, "Counts toward your badge" and "Everything else", each hidden when empty, with its count and one framed Row group of entries (Feed blocks, Entry) in the inbox's order. A row's key is its project's, its mark is its card's, and its age counts from the entry's start. Its detail opens with its kind: "Blocked, holding up 3 tasks." ("Blocked, holding up work." with none to name) or "Blocked.", "Stopped.", "Decisions, at milestone." or "Decisions.", "Guidance change.", "Question.", or "Brief.", then the reason or the counts ("Your call on 2 rules." for a guidance change), with record IDs in mono. A row opens the preview its card opens on the Needs you page, with that card's action, and a walkthrough opened from there returns focus to the row; a brief opens its page. Until the review read brings a delivery's or a bundle's card, its preview shows the Preview panel's Loading or The read failed row for its facts, and no action. An entry that opening clears stays in its place until its preview closes, though the head and its group no longer count it. Dismiss is held offline and in flight. One that did not dismiss leaves the row and says so in a Notice: "Couldn’t dismiss Offline export.", or for a bundle that changed, "Event schema v2 wasn’t dismissed. Its decisions have changed." over the refreshed row, or for a record that has begun to wait on something else, "Pick a font wasn’t dismissed. It has changed." over its new entry. An entry whose record changes kind under its open preview stays in the group it was opened from until the preview closes. Empty: the title alone, then 32 below it the quiet line "Nothing in your inbox. 10 cards still need you." over the quiet door _Open Needs you_ (Feed blocks); with nothing in Needs you, "Nothing in your inbox." alone; until the review read lands, that line without the count, over the door | **adopted (MMR-869)**; every kind, in two groups, **adopted (MMR-1125)**: it listed unread briefs alone |
| Groups on the Settings index and Settings › Notifications | the first group 20 under the page title and each next one 32 under the one above; the microlabel, 6 to the card, 6 to its note. A note is 13 / 20 `ink-dim`, 440 at most, 4 inside the card's edge, and so is what a switch answers under it, in a polite live region, a failed save in 500 `ink-bright`. What takes an empty group's place is a quiet line (Feed blocks) at the same 32 | **adopted (MMR-1128)**: groups were 14 apart, and a group read as part of the one above it |
| Settings › Notifications | "Every device": one card holding a table, a 32 caption row of microlabels (Kind, Badge, Notify) over a row per inbox kind, its name `text-label` 500 `ink-bright` over how long its entry stays, 13 / 20 `ink-dim` ("Until settled or dismissed", "Until opened or dismissed"), 9 above and below, both balanced where they wrap. The two switches end their columns, the last on the card's 16 inset, 80 apart from centre to centre and 68 on a phone. Where the page is under 16rem wide (enlarged text on a phone), each name takes a row of its own, the Kind heading goes, and the two switches share the 44 row under the name, one at each 16 inset. Then "This device", then, while this browser is subscribed, "Notify this device about", a Choice row per kind with Notify on. With none on, the quiet line "No kind has Notify on, so this device gets no notifications." takes that group's place, and shows beside Turn on too. While the host does not answer, the switches are held at the disabled look and keep focus; settings never read show "These settings couldn't be loaded." and Retry, which stay through each poll. The sidebar and the Settings index list this page and Appearance under "Preferences" | **adopted (MMR-1128)** |
| A Settings page's head | the title, the subtitle beside it, and the action at the right edge, 12 apart. On a phone a page with an action keeps it beside the title, and the subtitle takes its own line 4 under them | **adopted (MMR-1131)**: on a phone the subtitle followed the title and pushed the action to a line of its own (Settings › Devices) |
| Settings › Access grants | one card, 14 under the head, a row per grant by name, 12 above and below (10 from `md`), 2 between its lines: a 16 mark column with the mark on the name's line, 8 to the name (`text-label` 600 mono, `ink-bright`), then two 13 / 20 `ink-dim` lines: the level (500 `ink-bright`) with its projects' keys in mono or "every project", then its last use and its expiry ("Used 4m ago. Expires 22 March 2027."), a use older than a week by its day, a day in another year with its year, the second sentence never broken. Revoke (`destructiveOutline`) stands 16 after them, centred on the row. An empty list is one line, "No remote agent has access.", 32 under the head; a list that never loaded says so with Retry | **adopted (MMR-1131)** |
| Brief tab, from 768 | one column: the header's brief name (21 / 28, 700, `ink-bright`) over its meta line (13 / 20 `ink-dim`), the brief switch at the header's right with a refused write's reason in a polite 12 / 16, 500, `ink-bright` line under it, right-aligned in at most 240. Each piece is a grid row, the prose at most 600 and a 240 margin 48 right of it, 28 above and below with a `line` hairline over it; the lens leads (a 16 glyph in `ink-dim`, 8 to its name, 13 / 20, 600, `ink-bright`), the claim 8 below (21 / 28, 700), the support 12 below (Reading prose under Type: 16 / 25 `ink`, `text-wrap: pretty`). The strip closes it under a hairline, 16 below: "Since Thursday's brief:" (13 / 20 `ink-dim`, the previous brief named by the day it was written), then every count, zero included, as an underlined `accent-foreground` link, 500, comma separated and ending with a full stop, each mark 4 after its count so a focused count's ring clears it. A brief with no pieces closes with the strip the same way, under the quiet line | **adopted (MMR-868)** |
| Margin citation list | from 768, the 240 margin behind a `line` rule, 16 inside it; "Rests on" (13 / 20 `ink-dim`, 6 above the rows); each row a button 6 above and below its ID (mono, `accent-foreground`, underlined) over its title (13 / 20 `ink`, clamped to two lines, `ink-bright` under the pointer): 52 tall with a one-line title, its title 40 at two lines. The row runs to the rule, so its ring and the selected wash with its 2 `accent` edge clear the ID by 16. Four rows show, the rest behind "N more records" (`ShowMoreButton`, `expanded`), aligned with the rows' IDs and running to the rule as the rows do, so its ring clears its words. On a phone it follows the support 20 below, as rows 44 tall at least with a `line` hairline over each, the ID in an 80 column, the ring 2 outside the row; three rows show. Opening or closing the rest keeps the focused disclosure in view, clear of a phone's pinned bar | **adopted (MMR-868)** |
| Paged reader (a phone's brief) | the meta and position row (13 / 20 `ink-dim`, "1 of 4" with its index 600 `ink-bright`, tabular, a polite live region), the Walkthrough's segmented bar in its neutral tone 4 under it and 16 above the piece; the bottom bar, `well-850` with a `line` hairline over it, 12 inside, bleeds to the 14 gutter and rests on the scroller's bottom edge on every piece, short or long, once the reader's top is in view, at every viewport height (on a short landscape load it is below the fold with the reader, MMR-906): Previous and Next 44 square around the piece's action, which wraps its label in the slot. A control the page scrolls to (a focused citation) stops 7 above the bar's measured height (69 with a one-line action, taller when the action wraps), so it and its ring clear the bar | **adopted (MMR-868)** |
| Brief tab's cues | "An earlier brief. Read the latest brief" on a brief's own page when it is not the latest, and "A newer brief was written. Read the new brief" on the tab when a brief was saved after the tab first showed one (the tab keeps the brief it showed): 13 / 20 `ink-dim` under the meta line, 16 under the switch row on a phone; the link `accent-foreground`, 500, underlined, a 44 target on a phone and 36 from 768, as a strip count is | **adopted (MMR-868)** |
| Brief tab's unread dot | a 7 `accent` dot 6 after the tab's label, while the project's latest brief has pieces and is unread; it carries the word "unread" for assistive technology. The dot clears when the brief is marked read, once a piece's claim is wholly in view (or fills the view, when taller), clear of the phone's pinned bar; pieces rendered below the fold do not mark it | **adopted (MMR-868, MMR-906)** |
| A piece's action | the piece's outline action (`pageOutline`), labelled with the action statement and wrapping it; from 768 it sits 20 under the support at the start of the column; on a phone it fills the paged reader's bar between Previous and Next, and a one-piece brief, which shows no bar, sets it 20 under the support. A piece with no action shows none. When T3 cannot start a thread the button is disabled and names a line under it (13 / 20 `ink-dim`, 8 under it from 768, 4 under it in the bar) that says what is missing, ending with _Reconnect T3_ or _Try again_ where the console can mend it: text buttons in `accent-foreground`, 500, underlined | **adopted (MMR-870)** |
| Refresh on the Brief tab | shown only while agent runs are set up on the host: the page outline (`pageOutline`), the refresh glyph 16 at every width, 6 to "Refresh" (`text-label`, 600); 44 tall on a phone, at the switch row's right edge, and 36 from 768, 12 after the brief switch. Held (a run writing, another run holding the slot, the switch off, the page offline) it stays focusable with `aria-disabled` and takes the quiet disabled look at full opacity, as the Composer's held _Add note_ does (`QUIET_DISABLED`: `well-800`, `ink-dim` label, a 1px `ink-ghost` inset edge), so its 2px `accent` focus ring keeps its strength; no hover fill and the default cursor while held. Its status line sits 12 under the header, 13 / 20 in a polite live region that stays mounted: a brief being written after the pulsing In progress mark, in `ink-dim`; why Refresh waits, in `ink-dim`; a refused start in `state-red`, as an alert. A brief run that did not finish shows the State banner with the Error mark (the solid red diamond), and its _Try again_ is Refresh's start, a `formOutline` on the card, held the same way. With the switch on and no brief yet, the quiet line adds "Refresh writes one now." only while Refresh can act | **adopted (MMR-871)**: a held Refresh faded to 40%, its ring with it (1.56:1 in light) |
| Scale under touch | fixed at 1, as an installed app's: neither a pinch, a double tap, nor a focused field zooms the page, and a pull past the page's top or bottom edge neither reloads it nor drags the frame. An element that takes a gesture for itself narrows what it pans (`touch-pan-y` on a swipe) and never adds `pinch-zoom`. Sizes stay rem (see Type), so text still follows the browser's text size, and a browser's keyboard, mouse, and trackpad zoom are untouched. The lock is on touch input, so a finger pinch on a touchscreen laptop holds too | **adopted (MMR-874)**: a 15px field zoomed the page on focus in iOS and left it zoomed, and a stray second finger zoomed it (the viewport tag in `document.tsx`; `touch-action` on every element and `overscroll-behavior-y` on the root in `styles.css`) |
| Between page sections | 24–40 | existing range (`/kit` uses 40) |
| Between feed sections | 32 | **adopted (MMR-719)** |
| Page column | one centred column, 900 at most by default, including while the page loads. From `md` the project Tasks tab instead fills the available page width, with the usual gutters, from header through list, and from 1024 the Seeds and Artifacts lists do too (MMR-978, Desktop Seeds; MMR-979, List page). The task record keeps the default column. A single-purpose page may be narrower (the focus queue 720, pairing 560). The dev-only `/kit` keeps its own width. The column scrolls inside the page's `<main>`, which fills the shell between the top bar and the version footer, so the frame stays put. The shell is positioned and clips what a page draws past it, so nothing in a page (screen-reader-only text deep in its scroller included) stretches the document past the viewport | **adopted (MMR-729)** across the console, with the task page joining in MMR-728, the seed in MMR-814, the artifact in MMR-815, and the delivery in MMR-816; the focus queue's scroller **adopted (MMR-907)**: its main did not scroll, so a long card's actions sat below the screen; the shell's clip **adopted (MMR-907)**: a Work tab's screen-reader-only status words laid out against the document, which grew to 1667 at 390 × 844, and a wheel over the top bar scrolled the frame; the Tasks exception **adopted (MMR-969)** |
| Sidebar's Jump to | the first thing in the sidebar and the drawer, full width, 12 above the switcher (or Settings' "← Back to work"): `well-850`, a 1px `ink-dim` edge (matching the page outline), `well-800` on hover as a sidebar row is, 8 radius, 12 sides; a 16 search icon and "Jump to…" in `text-label` at 400, `ink-dim`, 8 apart; beside the page, the shortcut (⌘K or Ctrl K) at its right in 12 mono `ink-dim`; the drawer draws no shortcut, since a drawer is opened by touch. Focus takes the button's 2px `accent` outline at 2px offset | **adopted (MMR-729)**: it was the top bar's button, which stays below `lg` and on a page with no sidebar (Top bar's Jump to, below) |
| Top bar on a phone, large text | below `md` the bar's targets, gaps and side padding are in px, the alert's dot, gap and sides among them: 44 targets at every text size, while the Inbox count grows with the text. Every control stays on screen: where the row is too short the wordmark goes and the 20 mark stays, still the link home, and where even that row is too short the controls at the right take a second one, and the wordmark returns to the first | **adopted (MMR-1164)**: the targets grew with the text around icons that did not, and from 150% More was off a 390 screen |
| Top bar's Jump to | below `lg`, and on a page with no sidebar, in the top bar before the alert: on a phone the 44 ghost icon button; from `md` a field 32 tall, `well-850`, a 1px `ink-dim` edge, the sidebar Jump to's (8.3:1 dark, 5.9:1 light on the bar's `well-950`), 6 radius, 10 sides; a 14 search icon, "Jump to…" in `text-meta` `ink-dim` (`ink-bright` on hover), and the shortcut in 12 mono `ink-dim`, 8 apart | **adopted (MMR-908)**: its edge was `line`, about 1.2:1, below the 3:1 a control edge meets |
| Top bar's alert | the entries on the badge, at the right of the top bar before More, on every page: a pill, full radius, `attention/12` with a 1px `attention/24` inset ring, `attention/16` on hover, 11 sides, a 6 `attention` dot, 6 to "Inbox 5" in 12 / 600 `attention-foreground`, 28 tall. On a phone, the dot (8) and the count alone, 8 apart in 14 / 600, 12 sides, 34 tall in a 44 target, taller where large text needs it. It links to `/inbox` and is `aria-current="page"` there; its accessible name is "Inbox, 5 on your badge". Absent at zero and until the inbox read lands. The app icon shows the same number | **adopted (MMR-1127)**: it read "5 need you" and opened `/needs-you`, which holds no brief |
| One badge number | the alert, the app icon, the sidebar's Inbox count, Home's head, and the inbox's first group count the same rows of one read, so they change together. An entry held under its open preview is off the badge already, so its card or row stays and no number counts it. The needs-you counts of the sidebar's Needs you row, the switcher, a project's row, the Projects list, Home's _Everything that needs you_, and the quiet lines count cards, a bundle of decisions as one. The Needs you page gives cards and items | **adopted (MMR-1127)**: some counted records |
| Sidebar's Inbox and Needs you rows | in the sidebar and the drawer, outside Settings, Inbox then Needs you, 2 apart: 12 below Jump to and 12 above the switcher; 8 radius, 12 sides, no edge; a 16 glyph (inbox, bell) in `ink-dim`, 8 to the label in `text-label` 600 `ink-bright`, and the count at the right; `well-800` on hover as a sidebar row is. Inbox carries the sidebar's one attention count, the badge number: 12 / 18, 600, `attention-foreground` in a pill, `attention/12` with a 1px `attention/24` inset ring, 7 sides. Needs you's count, the cards that need you, is plain: 13 / 20 400 `ink-dim`. No count at zero. On its own page a row takes the container list's selection treatment (`accent/10` wash, 1px `accent` inset ring, `aria-current="page"`), which keeps its wash under the pointer as a selected container row does, with Home's row neither washed nor ringed | **adopted (MMR-869)**; Needs you on every page, and the counts' looks, **adopted (MMR-1127)**: Inbox's count was plain and counted every entry, and Needs you showed beside a project page alone, its count in the attention hue |
| Sidebar's switcher | 12 below Jump to: `well-850`, Jump to's 1px `ink-dim` edge, 8 radius, 12 sides; a project's state mark, key (13 mono 700 `ink-bright`), and name (`text-label` 600 `ink-bright`), or All projects with its four-tile glyph; then the cards that need you, 13 / 20 400 `ink-dim`: the count across projects, or on a project "4 elsewhere", the other projects' cards; a 12 chevron in `ink-dim` at its right, turned while open | **adopted (MMR-730)**: was a `line-bright` edge, 10 sides, and an 11 `ink-faint` chevron; the plain count **adopted (MMR-1127)**: it was an attention pill, and "elsewhere" had a violet dot |
| Sidebar's switcher popup | the Record picker's popup: `well-800`, a 1px `ink-faint` edge, `shadow-menu` in light, 8 radius, 4 inset, 360 wide (less the page's 16 margins on a narrow phone), at most 480 tall (less on a short screen), opening at the button's start edge; where less than 480 is left below the button, the button first scrolls to the top of its sidebar or drawer, so on a short screen the popup opens below it rather than squeezed above. Its search box is the Record picker's (44 tall, `ink-dim` placeholder). Rows are the shared picker rows at 13 / 20: the accent-washed highlight, and the shared check at the right of the current project (or All projects outside a project); a project row is its state mark or snowflake (centred in a 12 column, where All projects sets its tiles), its key in a 40 column (13 mono 700), its name, its needs-you count (13 / 20 `ink-dim`), and its pin. Every row is 32 tall from `md` up and 44 on a phone, the pin (a 44 tap target on a phone) included, and keeps the check's slot, so the pins and counts line up. Groups head Pinned and Recent as a menu's group headings. After Recent, a row of the list: "Show archived · N" (or "Hide archived · N") with the icon set's chevron in the leading column, set as a group heading (13 / 20 500 `ink-dim`) at a row's height; the archived rows open below it, so it stays under the pointer that opened it, in a group whose "Archived" heading only a screen reader hears. Hiding them with the list scrolled further than the folded list can scroll (within the archived rows' height of its end) is the known exception: the list shortens, the browser pulls the scroll back, and the row moves. While a search is typed there is no such row: the archived matches list last, under an "Archived" heading everyone sees, whether the archive was shown or not, and clearing the search brings the row back as it was. Nothing in the list sticks; it all scrolls together. Below a `line` hairline, "+ New project" (13 / 20). The list takes the preview panel's scroll cue: once it has scrolled from its top, the search box gains the pinned header's scroll shadow and a 1px rule 8 below it, `ink-ghost` in dark and `line-bright` in light, that shows only while scrolled (MMR-938); while it runs on below its visible end, the foot's hairline steps from `line` to `ink-ghost` in dark and to `line-bright` in light, and its top edge gains the same shadow; all go at the list's ends | **adopted (MMR-800)**: was a `well-850` popover with a search icon in a `well-950` box, a `well-800` highlight, an accent-washed current row, and the archive in a second list under its fold |
| Sidebar's Needs you | On the pages of a project the review report lists (not Home, `/projects`, `/needs-you`, `/doctor`, Settings, or an archived or unavailable project; until the report answers, the container list's archived and tree reads decide), 16 below the switcher. The head "Needs you" in 14 / 20 600 `ink-bright` and its count in 13 / 20 400 `ink-dim`, 8 apart, at the rows' 8 inset, 4 above the first row. The count is the project's cards, as its Work tab's deck counts them, where a bundle of decisions is one card, and as every other needs-you count in the sidebar does. Then up to three rows, one per card the report's Needs you deck holds for the project, in the deck's order: the card's 10 state mark (the violet Needs you mark, Stopped's violet bars, or a blocked task's red diamond), its lead word (_Question_, _Stopped_, _Decisions_, or _Blocked_) in 13 / 20 600 `ink-bright`, then its title in 13 / 20 `ink`, truncated, 8 apart; each row a link to where the card's Open leads. When more cards wait, "See all N" to the project's Work tab, drawn as See all projects is, its words lined up with the lead words. A task's or delivery's row on that record's page, whatever `?tab=`, is plain text as drawn; on the Work tab (the project's page without `?tab=details`), "See all N" is plain text in 500 `ink-bright` and a bundle of the project's decisions with no delivery is plain text as drawn. On the Details tab both stay links. No part of the slot takes `aria-current`, so the container list keeps the one selection. A 1px `line` hairline closes the slot in every state, 12 below its last line and 12 above the container list. With no card, the quiet line "Nothing needs you in Mimir." (`text-body`, `ink`, the project's name, wrapping) takes the slot's place with no head, 16 below the switcher. While the read loads, the head without a count over three row-high skeletons; when it fails with nothing cached, the head over "Couldn't load what needs you." in `text-body` `state-red`; offline, the cached rows stay. Rows 32 tall beside the page, 44 in the drawer, which scrolls the slot with the list | **adopted (MMR-804)**: the head's 14 / 20 and 4 gap depart from the feed section head's 15 / 22 and 12 (Type; Section head), and the quiet line sits 16 below the switcher, not 32 (Quiet line), to keep the sidebar's rhythm. The lead word is the deck card's, so a set of decisions reads _Decisions_ in both places, and a project's bundle then reads its count title, "2 open decisions" (Needs you deck, A project's bundle; MMR-942) |
| Sidebar's container list | 16 below the switcher (12 below the Needs you slot's hairline where the slot shows), the same at every level: "←" and the parent's title in `ink-dim` (no dot or tally); the current container, its title 600; then its child containers, indented 16, 1 apart. A row is a 10 state mark, the title (a project's row its key in the switcher row's 40-wide key column, then its name, so Home's project rows and a project's own row line up) in `text-meta` `ink`, truncated, and the tally at its right in 12.5 mono `ink-dim` ("12/16", "∞", "parked", "Empty"). Home's row has no dot and no tally; its children are the switcher's project rows, each with its needs-you cards as the tally, left out at zero. The finished children close the list in one fold indented 16: a 12 chevron (2.5 stroke) and "3 finished initiatives" in `ink-dim`, closed again when you move to another page, holding their rows unindented under it. The row that is the page takes the selection wash (`accent/10`) with a full-strength 1px `accent` inset ring and `aria-current="page"`; a row that holds the page takes the ring alone, which reads at 3:1 without the wash, and ", contains this page" for a screen reader. Rows, the finished fold's included, 32 tall beside the page with their `text-meta` text, 44 in the drawer (Sizes) | **adopted (MMR-730)**: replaces the sections (Work, Tasks, Seeds, Artifacts), the full outline, and the per-initiative disclosure, whose rows were 25 tall and fold 24 |

#### Project navigation from 1024px

**Adopted (MMR-970)**. On project routes with the sidebar beside the page,
the following rules replace the project tab strip, repeated project heading, sidebar Needs you slot
and single-level container list in the Pages table. They also replace
the Inbox position, Jump to and switcher gaps and the project ring on
seed and artifact pages. The drawer keeps the previous rules.

- Keep the 256 sidebar, 12 padding and its own vertical scroll. Use the
  existing Jump to, Inbox and switcher controls. Group Home, Inbox
  and Needs you between Jump to and the switcher, with 12 above and below the
  group. Each keeps the Inbox row's 36 height and label style. Project links follow
  the switcher, then the Initiatives outline and Settings. Use the sidebar row type,
  selection wash and ring, 32 minimum row height and 16 phase indent.
  Keep the full name accessible when a label truncates. A disclosure has
  its own focus indicator, accessible name and expanded state.
- Mark one current destination when known. Use the ring alone for a
  containing row, with its relationship in accessible text. On a record
  the selected section identifies the current location without claiming
  its list is the current page. A delivery rings its phase alone. Archived and
  unavailable projects have no project links, outline or selection.
  Seeds and Artifacts select their section even without a containing
  outline row. The views are Work, Brief, Tasks, Seeds, Guidance, Artifacts,
  and Details, in that order. Guidance counts the rules in force, a rule and a
  guidance change select it, and below 1024 its tab always shows, since its
  page is where the first rule is proposed (**adopted (MMR-1106)**).
- Use the desktop record title and action sizes for the view heading.
  Keep 24 to the content below the header. Preserve the project summary's
  reading measure on Details. Record-specific tabs keep the rules below.

### Feed blocks

The blocks every feed is built from, in
`src/components/patterns/feed`. All values hold at every width unless a
column says otherwise.

| Block | Part | Value | Mark |
| --- | --- | --- | --- |
| Section head | Row | 44 tall on a phone, 36 on desktop, with or without See all; 12 to the content below. A desktop head whose pager wraps grows by one row (Needs you deck, Pager) | **adopted (MMR-719)** |
| | Name and count | `text-section` ink-bright, then the count 13 / 20 ink-dim, 8 apart, both inside the `h2` | **adopted (MMR-719)** |
| | A worded count | the same 13 / 20 ink-dim count, as words the caller gives: Now capped on Home reads "6 of 9" on desktop and "4 of 9" on a phone when the cap hides cards, else the plain count; Home's Inbox reads "5 on your badge"; a project on the Needs you page reads "3 cards, 5 items", its cards then the records they hold, singular at one ("1 card, 1 item") | **adopted (MMR-722)** |
| | See all | 13 / 20, 500, `accent-foreground`, underlined on hover (hover keeps the ink: `accent` measures 3.9:1 on a light page), right-aligned: its words end on the cards' right edge, and its 4 side padding reaches past it; a 44 hit area on a phone; its accessible name names the section ("See all in Now") | **adopted (MMR-719)**; the words on the cards' edge **adopted (MMR-932)**: the link's padding set them 4 inside it |
| Card | Surface | `well-850`, 1px `line` edge (`line-bright` on hover), 10 radius, `shadow-card` in light; padding 12 top, 16 sides, 16 bottom | **adopted (MMR-719)**; surface existing (`Card`) |
| | Status line | 13 / 20 ink-dim: the status badge, or for a set of decisions the word _Decisions_ after the Needs you mark, or _Stopped_ after its violet bars for a stopped delivery, or in the Needs you deck _Question_ after the Needs you mark for a task that needs answers (MMR-752) or _Your call_ after it for a guidance change (MMR-1104), then the ID in 13px mono, 8 apart; the age right-aligned on line 1; 8 below it to the title | **adopted (MMR-719)** |
| | ID link | from 768 up, on every device, the status line's ID is a link to the record's page, where the preview's Open leads, named as Open is ("Open LM-708", "Open FLT-d2" on a delivery's bundle, "Open MMR" on a project's), on every card kind that shows an ID. It reads as the plain ID until the card is under the pointer or holds keyboard focus; then `accent-foreground`, underlined, 3 offset. On a touch screen from 768 to 1023 a tap on the ID opens the record; from 1024 it previews, as a press does. Its target is 36 tall (8 above and below the 20 line, 4 past each end of the ID), inside the card's padding, stacked above the stretched target. In tab order it comes first in the card: the link, the stretched target, the card's button. On `:focus-visible`, the 2px `accent` outline at 2px offset around the ID, 4 radius, as the preview's title takes. While the preview drawer is open it is under the scrim, and a press on it only closes the drawer. Below 768, plain text; nothing else is added to the card, and the age stays. From 1024 a plain press on it previews, as the card's does; Enter, or a press with Ctrl or Cmd, follows the link | **adopted (MMR-873)**: the ID was plain text at every width; the press from 1024 **adopted (MMR-980)**: it opened the record |
| | Open | below 1024, a press or a key on the card previews it, and the ID link opens the record. From 1024, beside the sidebar, the table row's gestures, with its modal preview standing where the table's inspector would: a press on the card or its ID previews; a double press on either, or Enter on the card, opens the record once, where the preview's Open leads, though the first press's preview lies over the page (the card hears the second press on the document for 500 ms); Space previews; Ctrl or Cmd on the card passes the press to the ID link, one new tab. The card's button and a link out of the console act on their own | **adopted (MMR-980)**: a press, Enter and Space all previewed |
| | Title | `text-title`, wraps; a long word breaks rather than overflow | existing role (MMR-718) |
| | Detail | 13 / 20 ink-dim, 4 below the title, two lines at most | **adopted (MMR-719)** |
| | Detail lead | a named option: the words a detail opens with, 600 `ink-bright`, for what a card's status word does not say ("Holding up 3 tasks.", "At milestone.", "Still waits on BCN-3."), with a record's ID in mono at the same weight and the sans x-height (`font-size-adjust: var(--mono-adjust)`), never split across lines. They count toward the detail's two lines | **adopted (MMR-1124)**; the ID **adopted (MMR-1142)** |
| | Dismiss | a named option, for an inbox entry's card: an icon button (Sizes) with the close glyph, named "Dismiss" and the title, stacked above the stretched target. It is centred on the status line, 2 from the card's right edge on a phone and 6 from 768, so its glyph ends near the 16 side padding. The status line stops 32 short of the padding on a phone and 28 from 768, so the age never meets it. Below 768 the project's name takes a line of its own under the ID, and the title sits 12 below the status line, clear of the 44 target. It comes last in the card's tab order. Held, offline or with its write in flight, it is `aria-disabled` with its glyph in `ink-faint` and no hover; it keeps focus and does nothing. The second click of a double press does nothing, since a dismiss has no undo and the next entry may lie under the pointer | **adopted (MMR-1124)** |
| | Page card | a named option, for an entry with no preview (a brief): the title is a link stretched over the card, to the entry's page; its ID is plain text | **adopted (MMR-1124)** |
| | Chip row | the row chips (size, grooming, stale), 4 apart, wrapping; 8 below the title or detail, staying with the content they describe. The size chip shows one uppercase mono letter, S, M, or L, the same width as a lowercase one and never mistaken for a pipe or a 1; its accessible name is the size in words ("Size large"). The grooming and stale chips read in sentence case: Not groomed, Needs answers, Groomed, and Stale. They describe the record, not where it stands, so none takes a state mark or a hue: Not groomed draws in `ink-dim`, Groomed in `ink`, and Needs answers in `ink-bright` on a 1px `line-bright` edge, with no wash (**adopted (MMR-940)**: Needs answers drew in the amber wash, edge, and text of record damage). Groomed leads with a drawn check and Stale with a drawn clock, each a 12 icon from the icon set (`ui/icons.tsx`, its 24 grid) in the chip's ink, centred on the label's x-height, its stroke heavier than the set's so it stays crisp at 12, and hidden from assistive technology. No text glyph stands in for either. Every surface that draws these chips follows this row (Tasks rows and cards, Work rows, the task page, the record header, the preview, feed cards, the node record), and a filter choice that names one of these states uses the same words. After the grooming chip, an unfinished task says how it stands against the rules: "2 rules changed" or "Edited since its check" in `ink-bright` on `line-bright`, or "Not checked" in `ink-dim` on `line`, which stays quiet since every older task reads it; changed rules speak for a task that was edited too, and one that is current or has nothing to check has no chip (**adopted (MMR-1108)**) | **adopted (MMR-719)**; the uppercase size letter **adopted (MMR-778)**; sentence case and the drawn icons **adopted (MMR-919)**: the chips read lowercase, Groomed led with the text glyph U+2713, and Stale with U+29D7, which is outside the bundled fonts' ranges and drew as a missing-glyph box |
| | Button | one at most; at least 44 tall on a phone and 36 on desktop, which the card holds whatever the caller's button sets; at least 12 below the content above it, held to the card's bottom so buttons line up across a grid row | **adopted (MMR-719)** |
| | Between cards | 8 in a stack; 12 in a desktop grid, where the cards of a row share its height, so a card without a button keeps room at its foot | **adopted (MMR-719)** |
| Card grid | Columns | a stack below `md`. From `md` up, two columns only when the grid itself is at least 612 wide (two cards of 300 and the 12 gap), a container query on the grid, not the viewport's `md` alone. With the column's 20 gutters that is 652 of room. No grid takes a third column: from 768 the project Tasks tab lists its live tasks in a table instead (Desktop Tasks). Tracks are equal across all groups regardless of card count. An open preview drawer changes neither the grid's width nor its columns | **adopted (MMR-720)**: `CardGrid` turned two columns at `md` (`md:grid-cols-2`), whatever the room; the open drawer's no change **adopted (MMR-873)**: beside the open panel a feed was one column from 768 to 1091; the third Tasks column **adopted (MMR-969)**, then retired with the Tasks cards |
| Row group | Row | a link, at least 44 tall on a phone and 36 on desktop, a `line` hairline between rows; its text at the section head's left edge, its hover fill 4 past it | **adopted (MMR-719)** |
| | Key | `text-mono-id` ink-dim, in a column at least 48 wide, for a row that names one project (Shipped by project, the Projects list, a door on Home's When you have a minute); two rows may share a key. In a group where any row shows a key, a row with none (a row that spans projects, Doctor findings) keeps the 48 slot empty, so every name starts on one edge. A group where no row has a key draws no key column, as a group with no doors draws no chevron slot (Plain row) | **adopted (MMR-719)**; the empty slot and Home's doors **adopted (MMR-941)**: a Home door did not say which project it opened |
| | Name | `text-title` in ink, a step under a card title's ink-bright, so a door does not read as a work item; two lines at most | **adopted (MMR-719)** |
| | Count and chevron | 13 / 20 ink-dim, right-aligned; the chevron ink-dim, decoration | **adopted (MMR-719)** |
| | Attention pill | a named option, for a row whose count needs you: in place of the row's count, the attention pill (12 / 20, 600, `attention-foreground` on `attention/12` with a 1px `attention/24` edge, a 6 attention dot 6 before its words, 8 side padding), "1 needs you", "2 need you"; the Projects list's phone rows (List page, Projects) | **adopted (MMR-790)** |
| | Columns | a named option, for a list that compares counts across rows (the Projects list on desktop): from `md` up the rows share one grid, each row its key, its name, then one right-aligned figure per column in place of the one count, under a row of uppercase microlabel captions (Type, Sentence case); below `md` the row keeps its one count. The numbers are under List page, Projects | **adopted (MMR-790)** |
| | The capped group's last row | the same row shape, its name in `accent-foreground` ("5 more projects"), underlined on hover, a link to the list with a filter set. With no rows above it, the door alone, its count left out when its name says it ("All 12 tasks", Scoped Work tab) | **adopted (MMR-719)**; the door alone **adopted (MMR-801)** |
| | Plain row | a row with no destination: the same height, key, name, and count, not a link, with no chevron and no hover fill. In a group that also has doors, it keeps the chevron's 14 slot empty, so its count shares the doors' right edge (MMR-753). Home's spare-minute rows lead with _Everything that needs you_, a door to `/needs-you` with the count of cards and no key (MMR-1127). Plain rows are Home's spare-minute row that has no list yet (Doctor findings), and To groom, Seeds to triage, Ready to start, Going cold, and Waiting on others when their work spans projects (MMR-724: Shipped's rows by project, and Ready to start and Going cold for one project, are doors into the Tasks list, Ready to start on its groomed ready tasks since MMR-792; MMR-725: Seeds to triage for one project is a door into the Seeds list on To triage; MMR-753: To groom and Waiting on others for one project are doors into the Tasks list on those presets) | **adopted (MMR-722)** |
| | Framed group | a named option of the row group, for a group that is a section's whole block on a page that pairs it with a framed section (Home's When you have a minute, paired with Shipped this week; it keeps its frame in a week when nothing shipped and Shipped is hidden; a scoped page's When you have a minute and its Parts, under Scoped Work tab; the inbox's groups, under Pages, whose frames give their entries a surface on a page with no other block): it sits in a card's frame, `well-850`, 1px `line` edge, 10 radius, `shadow-card` in light, 16 sides, no top or bottom padding, so the first and last rows' 44 / 36 hold, matching the Shipped summary's card. Any other row group stays unframed | **adopted (MMR-722)**; named option **adopted (MMR-780)** |
| | Lead mark | a row's optional mark before its name, from the feature, in a 16 column 8 before the name, its top 6 below the row's text top so a 10 state mark centres on the name's first line, as the Day fold's dot column does; a scoped page's Parts row leads with the part's state mark and its status in words for a screen reader | **adopted (MMR-727)** |
| | Detail line | a row's optional line under its name, 13 / 20 `ink-dim`, `text-wrap: pretty` ("4 pieces, written 07:02"). A row with one is 12 above and below its lines (66 with a one-line name), and its key (2 down) and chevron (4 down) sit on the name's first 22 line | **adopted (MMR-869)** |
| | Pressable door | a named option (`onPress` in place of `to`), for a row that opens a dialog over the page, such as a task's changed rule: a button with the door's height, hover fill, focus ring, and chevron. Closing the dialog returns focus to it | **adopted (MMR-1108)** |
| | Detail parts | a named option of the Detail line: a leading word in 500 `ink` where there is one, a record's ID in mono at the sans x-height, then text in `ink-dim` ("Reworded · MMR-g5 · This task relies on it"). Each part wraps whole, and breaks inside itself only when no line can hold it. A "·" stands only between two parts on one line, 8 after the first in the 20 between them; a part that starts a line starts on the name's edge | **adopted (MMR-1108)**; parts with no word **adopted (MMR-1110)** (`src/components/patterns/feed/detail-text.tsx`) |
| | Uncut name | a named option (`uncut`), for a door whose name must read whole, such as a rule that holds a task's start: the name wraps to as many lines as it takes | **adopted (MMR-1108)**: a name stops at two lines without it |
| | Entry | a named option, for a row that is a work item, such as an inbox entry: no count and no chevron. The whole row opens the entry's preview, by a feed card's gestures (Card, Open; Ctrl or Cmd opens the record in a new tab), or its page when it has no preview (a brief). From 768, one line: the key in its 48 column, 12, the state mark centred in a 16 column, 8, the name, then the age (13 / 20 `ink-dim`) and Dismiss. Without a mark, the column stays empty. The name is `text-title` in `ink-bright`, a card title's ink. The detail sits right under the name, led by the entry's kind in 600 `ink-bright` ("Blocked."). Name and detail each stop at two lines. 12 above and below. On a phone, the mark column leads; the key (13 mono) and the age, 8 apart, sit on a meta line above the name; the name stops 44 short of the row's edge, clear of Dismiss; the detail runs the full width. The hover fill reaches 12 past the text, not 4, so it holds Dismiss's target. The focus ring is drawn inside that fill. Under its open preview, the row takes the selected table row's wash and bar (Desktop Tasks, Row states) | **adopted (MMR-1124)** |
| | Entry's Dismiss | the Card's Dismiss, centred on the row's first line, its box 12 past the text's right edge on a phone and 9 from 768, which sets the glyph's box on that edge; 6 after the age from 768 | **adopted (MMR-1124)** |
| | What follows | a block that closes the group under its last row, inside its frame, after a `line` hairline: a scoped page's Parts close with the Lane fold of the finished parts. With every row set apart into it, the group draws no empty list above it | **adopted (MMR-727)** |
| Day fold | Trigger | a row 44 tall on a phone and 36 on desktop, its chevron at the section head's left edge: the Collapsible primitive's 16 chevron (right when closed, down when open), the day label, the count; it opens at once, with none of the Collapsible primitive's height animation or chevron turn | **adopted (MMR-719)** |
| | Finished row | a link, at least 44 tall on a phone and 36 on desktop: the state mark centred in a 16 column (as the chevron above it), the title `text-title` in ink-dim, two lines at most on a phone and one line from `md`, truncated past that, 8 after it so it lines up with the day label, the time 13 mono ink-dim at the right | **adopted (MMR-719)**; two lines on a phone **adopted (MMR-779)** |
| | Artifact row | the Finished row's `artifact` option: the 16 column stays empty, so the title still lines up with the day label; the title `text-title` in ink-bright, wrapping; a second line, 13 / 20 ink-dim and kept to one line, holds the kind as a word in ink, then "On" and the records it is attached to in 13 mono, three at most, the rest as "+N" that stays when the records' list truncates. The records' list gives way first, down to nothing; a kind wider than what is left then truncates, so the line keeps one 8 gap between the kind and the "+N" and stays inside the row; the time 13 mono ink-dim at the right | **adopted (MMR-725)**; the kind truncating **adopted (MMR-910)** |
| | Wide artifact row | the Artifact row's `wide` option, on the Artifacts list from 1024 (List page): four tracks 8 apart, 10 above and below its lines, the hairline between rows. The empty 16 column, so the title stays on the day label's edge; the title `text-title` 500 `ink-bright`, wrapping pretty, a long word breaking; 2 under it the kind as a word in `ink` (wrapping) and the other tags as sans `Badge` chips, 8 apart, 6 between wrapped lines; the On column, 316 wide: "On" in 13 / 22 `ink-dim`, 6 to the records, one a line, each truncated, the ID in 13 mono `ink` and its title in `ink-dim`, two then "and N more", or all three when three are attached; a record the tree cannot place by its ID alone; the time 13 / 22 mono `ink-dim` right-aligned in 64. Below 47.5rem of row the On column is 212 and the time 52, and the tags step aside. The On and time tracks are in rem, so they grow with the text they hold, and so is the first, as the day fold's chevron column is. Below 1024 the list keeps the Artifact row, and so it does where large text puts the window under 48rem (1536 at 200%), so the tracks never crowd out the title | **adopted (MMR-979)**: the row truncated its records to bare IDs and "+N" and showed no tags; the rem tracks **adopted (MMR-1164)**: at 200% text the time ran past the row |
| | Abandoned row | adds a second line, 13 / 20: the status word (ink-bright, 600, as every status word), then the reason in ink-dim | **adopted (MMR-719)** |
| | Show N more | a text button 44 tall on a phone and 36 on desktop, 14 / 20, 500, `accent-foreground`, underlined on hover; indented 28 to line up with the row titles | **adopted (MMR-719)** |
| | Thread | a named option, for a record's timeline: a day's rows hang on one line through the 16 dot column, an event as words that are not a link and wrap when they run long, a note as a card. An event takes the height of its text, not the Finished row's 44 / 36, since only a link needs a target. The numbers are under Task page (Thread, Event row, Note card, Long note) | **adopted (MMR-728)** |
| Shipped summary | Chart | a 1px `ink-faint` baseline under the plot, a separator that carries the zero line (the breakdown's divider stays `line`), so a zero day reads as zero; seven columns, 8 apart, each a 16 count row, an 84 plot, and a 32 two-line label row, its track pinned to the column's share so a wide label overhangs rather than widen it; bars at most 44 wide, 3 top radius, in `state-green`; any day above zero at least 4 tall, so a smaller day never draws taller; the columns share the card's width | **adopted (MMR-719)** |
| | Labels | counts and day names 12 / 16 ink-dim; today's in ink-bright, 600, with "so far" under its name | **adopted (MMR-719)** |
| | Today's bar | a solid fill mixed 45% `state-green` into `well-850` (a mixed color, not opacity), with a 1px `state-green` edge, which the 4 floor keeps around a fill | **adopted (MMR-719)** |
| | Counts over 999 | shortened on screen to four characters (1.2k, 12k, 1.2M, 1B, 1T; a value that would round to 1000 of a unit moves up), so a label stays within its column and the gaps beside it (36 at 320), and neighbours never touch; exact in the chart's accessible name | **adopted (MMR-719)** |
| Quiet line, quiet sentence | Text | `text-body` (14 / 23) in ink, no frame, at the section head's left edge, 32 from the block above. A quiet line takes a section's place; it never sits under a section's own head | **adopted (MMR-719)** |
| | Quiet door | a named option, for a quiet line that names something elsewhere: a link on a line of its own under it, `text-label` 500, `accent-foreground`, always underlined (3 offset), 44 tall on a phone and 36 from 768 | **adopted (MMR-1127)**, from the empty inbox's |

#### Preview panel

The card's preview, in
`src/components/patterns/feed`. The preview panel is a modal Drawer at every
width: a bottom sheet over the overlay scrim below 768, and from 768 a 520
drawer from the right, under the top bar, over a lighter scrim of its own.
Its sides and body padding follow Sheets, panels, dialogs; the rest is its
own. The one exception is a table row: on desktop Tasks from 768 and desktop
Seeds from 1024, a row is read in the inspector beside the list, which is
not modal (Desktop Tasks, Desktop Seeds). The phone, the feed cards and the
other lists keep this panel.

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Surface | a bottom sheet over the scrim, `well-850`, 12 top corners; its top edge a 1px `sheet-seam`; no shadow in dark, and in light the upward shadow of a Select's bottom list (`0 -12px 32px`, `#222039` at 14%) | a 520 drawer from the right, from the top bar's measured bottom (`--top-bar-height`) to the viewport's bottom; `well-850`; its left edge 1px `ink-ghost` in dark and `line-bright` in light; no shadow in dark, and in light `shadow-panel` (`-4px 0 12px`, `#222039` at 12%). It may cover the selected card | **adopted (MMR-873)**: was a 440 panel with no scrim, its light shadow cast short to end clear of the selected card beside it (MMR-720); no dark shadow **adopted (MMR-939)**: it cast `shadow-2xl` in dark (Color roles) |
| Scrim | the overlay scrim (`well-950` at 70% with its 2px blur) over the whole screen | the overlay scrim's colour, `well-950`, at 45% with no blur, from the top bar's bottom to the viewport's bottom; the top bar is not dimmed. Each theme keeps its one scrim colour. The page under it is inert and takes no hover | **adopted (MMR-873)**: the desktop panel drew no scrim |
| Height | fits its content, up to 88% of the visible viewport; the grip, header, and footer stay put and only the body scrolls, until the header would crowd the body: when the content overflows and the pinned header would leave the body less than its own padding and two lines of the lead (the first block's 16 / 25 text: the reason, the note, or the About block's opening text) (24 + 32 + 2 × 25 = 106 at the default text size, 212 at 200%), the header unpins and scrolls with the body, and only the grip and footer stay put | the drawer's full height below the bar; the header and footer stay put and only the body scrolls, until the header would crowd the body by the same rule (32 + 40 + 2 × 25 = 122 at the default text size, 244 at 200%) | **adopted (MMR-720)**; the unpinning **adopted (MMR-762)**; the lead in place of the reason **adopted (MMR-873)** |
| Grip | 40 × 4, full radius, `ink-faint` (decoration), 8 below the sheet's top edge | none | **adopted (MMR-720)**: `DrawerGrip` sits 12 below the edge |
| Header | 12 top (below the grip), 16 bottom, 20 left, 56 right to clear Close; a `line` hairline under it | 28 top, 20 bottom, 32 left, 64 right; a `line` hairline under it | **adopted (MMR-720)** |
| Status line | the card's own status line (13 / 20 `ink-dim`: the status badge (or _Decisions_, _Stopped_, _Question_, or _Your call_ after its mark), the ID in 13 mono, the age at the right), 8 above the title; its ID is plain text, never the card's ID link | same | **adopted (MMR-720)** |
| Title | `text-dossier`, 17 / 24, 600, `ink-bright`; it wraps, a long word breaks, and it is never clamped. It takes focus on open (`tabindex="-1"`); on `:focus-visible` only, the 2px `accent` outline at 2px offset that a button takes, with a 4 radius | same | **adopted (MMR-720)**: a Content sheet's title is 14px |
| Close | a 44 hit area, 20 glyph, `ink-dim`, centred on the status line, 8 from the right edge; named "Close preview" | a 36 hit area, 18 glyph, centred on the status line, 22 from the right edge | **adopted (MMR-720)** |
| Body | 24 top, 32 bottom, 20 sides | 32 top, 40 bottom, 32 sides | **adopted (MMR-720)**, the Form sheet's |
| Blocks | a task's body, top to bottom, each block left out when it is empty: the reason, which only a card in the needs-you set has (every other task card's preview, in Now, Up next, and the Tasks list, has no reason and no text after it, so `reason` is optional in `Preview`; the Tasks inspector on a task blocked on you leads with the block's reason, **adopted (MMR-959)**); the newest note, when no reason leads; Earlier updates; About this task; the facts. When the card has no reason and the task has no note, About leads without its heading, then the updates, then the facts. A `line` hairline between blocks, 20 above and 20 below it; the first block at the body's top padding. A seed's, a bundle's, and a stopped delivery's previews keep the reason, the text after it, and the facts. A preview with no block at all (a brief's cited artifact, phase, or decision) leaves the body out: the header, without its hairline, then the footer | same | **adopted (MMR-873)**: a task's body was the reason and the facts |
| Reason | 16 / 25, 400, `ink-bright`, `text-wrap: pretty`, complete sentences; a task's opening sentence, which names its state ("Needs an answer before it can start."), sets in 600 | same | **adopted (MMR-720)** |
| Text after the reason | `text-body` (14 / 23) `ink`, 12 below the reason, `text-wrap: pretty`; the Engine's lede, shown as given: cut at the end of a sentence with no ellipsis when that keeps at least 120 of its 240 characters, and otherwise at a word with "…" | same | **adopted (MMR-720; the cut MMR-935)** |
| Leading note | when the card has no reason and the task has a note: a label line, "Note" as a Preview block heading (Type) and the note's age ("9m ago", 13 / 20 `ink-dim`), 8 apart; 8 below it the note's text, 16 / 25 `ink-bright`, rendered as the record timeline renders a note, in full and never cut | same | **adopted (MMR-873)** |
| Earlier updates | newest first, four at most, rows 8 apart, each one line: the time in 13 mono `ink-dim` in a 44 column, 12 from the text; the record timeline's own label for the entry ("Started", "Queued", "Submitted for review", "Blocked", "Reparented", "Dependency added" from `describeTransition` in `lib/timeline.ts`; "Created" and "Note" from `components/node-timeline.tsx` and `ThreadNote` in `patterns/feed/thread.tsx`) 14 / 23, 500, `ink-bright`; then the detail the timeline gives after that label, if any, in `ink` (a note's text, a transition's detail), its session handles and reason in `ink-dim`; nothing the timeline does not show; cut with an ellipsis at the line's end. When a reason leads, every note is a row, the newest too; a note that leads is not repeated here. When a reason leads, a row whose detail repeats the reason's text shows its label alone | same | **adopted (MMR-873)** |
| About this task | the heading "About this task", a Preview block heading (Type), 12 above its text; the summary, when the task has one, 14 / 23 `ink-bright`; then the description's opening, 14 / 23 `ink`, 12 below the summary: its first paragraph, or the whole description when it holds a link-reference or footnote definition, whole at any length; a long one scrolls with the body (Rules). Leading (no reason, no note): no heading, and its opening text, the summary or else the description's first paragraph, at 16 / 25 `ink-bright`; when the description shows whole, everything after that first paragraph is 14 / 23 `ink` (Description headings) | same | **adopted (MMR-873)**; a whole description's rest at 14 / 23 **adopted (MMR-943)** |
| Show the full description | when the description has more: the Show more button's underlined option, 14 / 20, 500, `accent-foreground`, always underlined (3 offset), a 14 chevron 6 after its words; a 44 target. It opens the rest of the description in place, at once, rendered as the Work tab renders it (`TaskDescription`) except for its headings (Description headings), and turns into "Show less", its chevron pointing up | a 36 target | **adopted (MMR-873)** |
| Description headings | in the preview, a description's own headings take the size and ink of the text they head, at 600, with 20 above, the first heading included: everything after the opening paragraph is 14 / 23 `ink`, so a heading there is 14 / 23, 600, `ink`. The opening paragraph keeps its own row's type (About this task). The rule holds whether the rest is opened or the description shows whole, and it flattens every heading level, `#` to `######`, to that one step. A `MarkdownBody` option carries it, and the question walkthrough's About this task, which shares the preview's rendering, follows it too. The record pages keep the Work tab's heading ladder. The block heading over them ("About this task", 13 / 20, 600, `ink-dim`) and the Footnotes label keep their voice | the same in the desktop preview drawer and in the desktop Tasks and Seeds inspectors | **adopted (MMR-943)**: a description's heading rendered at the Work tab's 16 / 600 `ink-bright`, its cap height within a pixel of the 17 / 600 title |
| Loading | the header, the footer, and the reason when the card has one show at once; `Skeleton` lines (its `line` variant, Color roles) stand in for the rest of the body: a 10-tall label line, then three 14-tall text lines, filled `ink-ghost`, which measures 2.62:1 on the drawer's `well-850` in dark and 2.37:1 in light: it reads as loading and stays quieter than text | same | **adopted (MMR-873)** |
| The read failed | after the reason when the card has one: "This task's details did not load." in 14 / 23 `state-red`; 8 below it, "Open still leads to its page." in 14 / 23 `ink`; 20 below that, an outline _Try again_ (1px `ink-faint` inset edge, `ink-bright` label), 44 tall, that reads again. The footer stays | _Try again_ 36 tall | **adopted (MMR-873)** |
| Fact list | a definition list 20 below the text above it, then a `line` hairline and 20 to the first fact; a 104 label column and the value column, 16 apart; 14 between facts. Label 13 / 20 `ink-dim`, set 1 down so its baseline meets the value's first line; value 14 / 22 `ink-bright`, a long word breaks | same | **adopted (MMR-720)** |
| Relation (a parent, a dependency, a bundle's task) | plain text, not a link: the ID in mono `ink-dim` at the line's size with `--mono-adjust`, 6 before its title; one relation a line, 4 apart. A title that wraps hangs under its own first character, not under the ID | same | **adopted (MMR-720)**; the hanging indent **adopted (MMR-873)**: a wrapped title ran back under the ID |
| Footer | a `line` hairline above, the overflow cue while the body runs on under it (Rules); 12 top, 12 + `env(safe-area-inset-bottom)` bottom, 20 sides. Two equal tracks 12 apart, Open then the action; each button at least 44 tall with 10 / 12 padding, its label centred and wrapping inside the button, both buttons the row's height. Open alone fills the row | 16 top and bottom, 32 sides; right-aligned, content width, 12 apart, Open then the action; 44 tall, 20 side padding; the action on a row under Open, 12 apart, where large text leaves one row too short for both; the same overflow cue | **adopted (MMR-720)**; the cue on desktop **adopted (MMR-873)** |
| Open | an outline button (1px `ink-faint` inset edge, `ink-bright` label), always; its accessible name adds the ID it leads to: the record's ("Open HUGI-15"), or for a delivery's bundle, the delivery's ("Open FLT-d2"); for a project's bundle, the project's key its header shows ("Open MMR") | same | **adopted (MMR-720)** |
| The card's action | the preview's one solid `action` button, whatever variant the card draws it in; for a task blocked on you, the Reply's button takes its place, since the card's _Reply…_ only opens the preview (Reply) | same | **adopted (MMR-720)** |
| The selected card | the card whose preview is open, under the scrim while the drawer is open: its fill `accent` mixed 7% into `well-850` (a mixed color, not opacity), lighter than a selected segment's `accent/12` wash because it lies under a whole card's body text, which must keep 4.5:1 (the built-UI rating checks it); its 1px edge `accent` in place of `line`, the full-strength ring a selected segment takes; its outline button's edge steps from `ink-faint` to `ink-dim`, keeping 3:1 on the wash; a destructive button (a scoped Now card's Stop, Feed blocks › Now's agent row) keeps its MMR-635 red hairline, and a disabled one its faded edge (Color roles, MMR-936) | same | **adopted (MMR-720, MMR-805)**; kept under the scrim **adopted (MMR-873)** |

Rules:

- **The drawer is modal, and a press outside it only closes it.** Escape,
  Close, or a press anywhere outside the drawer closes it: on the scrim, the
  top bar, a card, or a card's ID. That press does nothing else, so it
  neither navigates nor opens another card's preview; there is no switching
  from card to card. A press on a notice is not an outside press: the notice
  acts, and the drawer stays open. Escape closes the topmost layer first.
- **Opening moves nothing on the page.** The sidebar stays, the feed column
  keeps its place, and the card grid keeps its columns (Card grid). The
  shell makes no room for the drawer.
- **Only the drawer slides,** in on open and out on close. Under `prefers-reduced-motion` nothing slides. The phone sheet then
  uses UI SDK's pointer driver: on a touch screen `driver="auto"` picks the
  scroll-snap driver, which slides even under reduced motion.
- **Focus is the modal Drawer's, at every width.** Opening moves focus to
  the title. Tab then follows the drawer's document order: Close; every
  focusable control in the body in reading order, such as the Details region
  while the body overflows, a link in the leading note or in rendered prose,
  "Show the full description" or "Show less", and _Try again_ in the failed
  state; then the reply box, where it is pinned in the footer (Reply); then
  Open; then the card's action. Tab from the last wraps to
  Close, and Shift+Tab from the title or Close reaches the last. Closing
  returns focus to the card's stretched
  target that opened it. When the card's action leaves the drawer for
  another surface (a bundle's or a question's walkthrough), that
  surface's opener is the card's own button.
- **The page's keys wait.** The `s` seed capture and ⌘K or Ctrl K do nothing
  while the drawer is open, as while any dialog is (`lib/use-hotkey.ts`).
- **A Notice shows above the scrim.** A toast raised while the drawer is
  open sits above the scrim and the drawer, its controls usable, and F6
  reaches it from the keyboard (UI SDK's Toast). On desktop it ends 20 short
  of the drawer's 520 (`clearOfPanel`, `max-width: 100vw − 560`, less the
  sidebar's 256 where it shows), so the drawer never covers it and it never
  covers the drawer; at its narrowest, 208 at 768 and at 1024, its text
  wraps. On a phone it keeps its place under the top bar (Toast).
- **A task's preview reads its record when it opens,** with the record
  page's own queries, `nodeQuery` and `annotationsQuery`
  (`api/node-queries.ts`), so Open lands on a page already loaded. The
  feature makes the read and hands the pattern its blocks and the read's
  state; the pattern reads no data. What the card
  already shows (the status line, the title, the reason, the action, and
  Open) shows at once. Offline, a record read before shows from the persisted
  cache; a record with nothing cached shows the failed state, and reads again
  on reconnect. _Try again_ is a read, so it stays live offline. A seed's, a
  bundle's, and a stopped delivery's previews read nothing.
- **The description's opening shows whole.** The opening is the first
  paragraph: the description's first top-level block that is not a heading
  or a thematic break, as the Markdown parser reads it
  (`lib/preview-text.ts`), whatever its length; a long one scrolls with the
  body. The headings and breaks before it stay in the rest that "Show the
  full description" opens. A description of headings alone shows whole,
  with no disclosure. A description that holds a link-reference or footnote
  definition, at any depth and outside code, is not split: it shows whole,
  with no "Show the full description", so its references resolve and its
  footnotes number and anchor once, as the Work tab renders them. One of
  definitions alone, or of quotes and lists that hold only definitions,
  renders nothing, so About shows only the summary, or is left out
  (MMR-914).
- **A capped sheet scrolls freely, ends at its padding, and rests clean on focus.**
  When the body runs past the 88% cap, it scrolls under the pinned bars by
  the rules of Sheets, panels, dialogs (`patterns/resting-body.ts`, which the
  Form sheet shares). A scroll the operator leaves mid-way stays where it is;
  nothing snaps or settles. Unlike a Form sheet's, the body adds no bottom
  room: the end of its scroll is a rest, the last fact clear of the footer by
  the body's bottom padding (32 on a phone, 40 from `md` up), so the body
  never shows empty room past that padding (MMR-873: a tall About block
  made the end's room 404 at 390 wide). A control the keyboard focuses out
  of view scrolls to the nearest rest that shows it whole. The blocks are
  the reason with the text after it, as one block, since 12 apart neither
  could keep the field gap; the leading note; Earlier updates; About this
  task, its heading with its text; then each fact. A block after a hairline
  rests 20 below the header with the hairline hidden, as the first fact
  does, and a later fact 14, the list's own row gap. A block taller than the
  body (a long note, an opened description, a bundle's long Tasks) simply
  scrolls. The body and the scroller take `overflow-anchor: none`: opening
  the description moves no scroll, so its first revealed line appears where
  the button was and the button moves down with its end, where Chromium's
  scroll anchoring held the button still and scrolled the revealed text out
  of view above it. Closing it leaves the focused button in view, with the
  opening above it. The drawer on desktop scrolls by the same rules.
  Once the body has scrolled, the header
  gains the pinned header's scroll cue: the shadow, and its hairline stepped
  from `line` to `ink-ghost` in dark and to `line-bright` in light
  (MMR-938). While the body continues under the
  footer, on the phone and on desktop alike, the footer shows the overflow cue: its hairline steps from `line` to
  `ink-ghost` in dark and to `line-bright` in light, and its top edge gains
  the same shadow, and all go when the body reaches its end. The hairline
  carries the cue in dark, where the shadow does not show on `well-850` and
  `ink-ghost` measures 2.6:1 against the footer's `well-850`.
- **A header that would crowd the body scrolls with it** (Height). A long
  title at a large text size on a short viewport, such as a landscape phone
  at 200% text, can make the pinned header and the footer fill the cap, so
  the body gets no room and the footer's Open and the card's action are
  clipped. The title stays unclamped. Instead, past the Height row's
  threshold, the header and the body scroll together under the pinned footer,
  and the footer stays whole. The threshold is the body's least useful view:
  its own padding and two lines of the lead, measured in the layout, so it
  grows with the text size. The room it weighs is the same pinned or not, so
  the header does not flip between the two. Unpinned, the header casts no
  scroll shadow, since it scrolls away itself. The footer's overflow cue and
  the resting rules follow the part that scrolls. The Details region keeps
  its place between Close and the footer, and focusing it moves nothing.
  Close scrolls away with the header. Tab or Shift+Tab to it brings it back
  into view, and Escape and the scrim still close the sheet.
- **Swipe-down closes the sheet only from the body's top.** With the body
  scrolled, the gesture scrolls the body back up. A tap on the scrim closes
  the sheet.
- **The seam clears 3:1 against the scrim.** `sheet-seam` is one named token
  for the top edge of a phone bottom sheet. It clears 3:1 against the
  rendered scrim (the scrim over the feed) in both themes, at several
  feed scroll positions, over the page and over a card, and its value is
  chosen by measurement in the build. The original `ink-faint` measured about
  2.7–2.8:1 against the light scrim. A Select's bottom list uses the same
  token, and so does the Action menu's bottom sheet, with the same light
  upward shadow (MMR-726). Measured in Chromium at 390 (MMR-720), the seam's pixels against the
  scrim's pixels just above it, at 12 points across the sheet's width, for four
  cards at five feed scroll positions: `ink-dim` in dark holds 3.92:1 at worst (a second measurement; the first read 3.98:1),
  where the scrim lies over a solid action, and `ink` in light 4.38:1. The
  candidates that failed: `ink-faint` in dark fell to 1.95:1 over that action,
  and the `ink-faint`/`ink-dim` mix in light (`#7a8b98`, about 3.2:1 against the
  flat scrim) measured 2.06–2.75:1, since the sheet's upward shadow darkens the
  scrim at the seam.

#### Needs you deck

Cards that need you as a deck of feed cards: a scoped page's needs-you set, or
in Home's Inbox the entries on the badge (Pages, Home's Inbox),
in `src/components/patterns/feed`. Its cards are the Card block's and its
head the Section head's; the deck adds only what is below. It shows as one
card at a time below 768 and as pages of four from 768, the breakpoint the
preview panel uses.

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Layout | one card at a time, its left edge on the page's 14 gutter; the deck runs past the right gutter to the screen's edge. The card is the width less 14, the 8 gap, and the 38 peek: 330 at 390, 260 at 320 | a page of four cards in the Card grid, 12 apart: two by two at two columns, four stacked at one column; an open preview drawer changes neither | **adopted (MMR-721)**; the open drawer **adopted (MMR-873)**: four stacked beside the open panel from 768 to 1091 |
| Peek | the next card's first 38 at the screen's right edge, 8 after the current card, in full ink; out of the tab order and `aria-hidden`, but not the HTML `inert` attribute, since a tap on it turns the deck. Its tap target takes in the 8 gap, 46 wide, meeting the 44 minimum (Sizes). None at the last card, whose right stays empty | none | **adopted (MMR-721)** |
| Height | every card takes the deck's tallest card's height, so the pager never moves | with more than one page, every page holds two rows of the deck's tallest card (four rows at one column), so a short last page keeps its height and the next section never moves; one page draws its own rows | **adopted (MMR-721)** |
| Pager | centred under the deck, 8 below the cards: Previous, the position, Next, 12 apart | in the section head, right-aligned before See all: the range, then the two arrows 8 apart; 12 between the range, the arrows, and See all. When the head cannot hold it on one line, the range and arrows wrap together to a line under the name, at the right; the head grows by that line, a second row as tall as the arrows (36), and keeps its 12 to the cards | **adopted (MMR-721)** |
| Arrow | 44 square | 36 square | **adopted (MMR-721)** |
| Arrow, live | 8 radius, a 20 chevron in `ink-dim`, a 1px `ink-dim` inset edge: the arrows sit on the page's `well-900`, where an `ink-faint` edge measured 2.63:1 in light (Control edges meet 3:1) | same | **adopted (MMR-721)** |
| Arrow, at an end | the chevron in `ink-faint` (the disabled-glyph ink), the edge `line`; `aria-disabled`, still focusable, does nothing | same | **adopted (MMR-721)** |
| Position | "1 of 10", 13 / 20 `ink-dim`, the index in `ink-bright` 600; tabular numerals; at least 64 wide and wide enough for the total's digits in the index, so the arrows never shift | "1–4 of 10" (an en dash), the same type, the range in `ink-bright` 600; it reserves the width of both numbers at the total's digit count before the head decides whether the pager wraps, so a page turn never makes it wrap | **adopted (MMR-721)** |
| Count in words | a named option: the caller's words in place of the head's count ("5 on your badge"), when the pager's total alone would not say what the deck holds | same | **adopted (MMR-1124)** |
| Dismiss | a named option, for a deck of inbox entries: the Card block's Dismiss on each card, held while the deck is offline. A dismissed card's focus follows Focus and motion | same | **adopted (MMR-1124)** |
| Card button | an outline, the Card block's (1px `ink-faint` edge, `ink-bright` label), for every kind; on the selected card its edge steps to `ink-dim` (Preview panel, The selected card); never solid, never the attention outline; the preview carries the solid (Preview panel, The card's action). A write button (_Clear stop_), offline or with its write in flight, and its preview's footer action are `aria-disabled`, still focusable and doing nothing, never natively disabled; the card's is drawn as a disabled outline (Color roles: its edge at 40%, its label `ink-dim` at full opacity) | same | **adopted (MMR-721)**; the disabled outline **adopted (MMR-936)**; _Answer…_ is navigation to the question walkthrough, live offline **adopted (MMR-958)** |
| A guidance change | the card of a guidance change that awaits a ruling: its status line _Your call_ after the Needs you mark, the change's ID, and the project's name; its title is the change's; its detail "Guidance change. 2 rules." It has no button, because the change is ruled on from its own page. Its preview says "This guidance change waits on your ruling.", with the facts Rules (IDs in mono) and Revision, and its Open leads to the change's page | same | **adopted (MMR-1104)**; its page **adopted (MMR-1106)**: Open led to the project, and the preview sent the operator to the CLI |
| What an answer does | the detail's lead (Feed blocks, Detail lead), on every surface that shows these cards, whether or not the record's inbox entry has been read or dismissed. A blocked task that holds up other work: "Holding up 3 tasks." ("Holding up 1 task."), or "Holding up work." when it holds up work with no task to name (by its delivery or its priority, or when all that waits is a phase or initiative with no unfinished tasks), then its reason. A delivery's decisions once it is at its milestone: "At milestone." then "3 open decisions across 4 tasks." ("3 open decisions. No tasks linked." with none). A question whose task still waits on other work after the answer: "Still waits on BCN-3.", "Still waits on BCN-3 and BCN-4.", or from three "Still waits on BCN-3 and 2 more.", so the question's own words, which follow, keep part of the two lines. No other card has a lead of this kind; a guidance change's card in Home's Inbox keeps its "Guidance change." (Pages, Home's Inbox). On the Needs you page, a Work tab, and a delivery's page the lead comes with the review read, so a card that read has not brought has none; in Home's Inbox it comes with the entry, so it shows at once. A card whose detail line a run's facts take has none (Scoped Work, Each task once). The preview does not repeat the lead | same | **adopted (MMR-1142)**: only the inbox said it (Home's Inbox and the Inbox page), until the entry was dismissed or, for a question, read |
| A project's bundle | the card for a project's decisions with no delivery: its status line _Decisions_, the key, and the project's name as before; its title counts what it holds, "2 open decisions" ("1 open decision"); its detail says the delivery is missing, then counts the tasks: "No delivery yet. Across 2 tasks." ("Across 1 task."), or "No delivery yet. No tasks linked." with none. The same title and detail show in Home's Inbox, the Needs you page, and the Work tab; the sidebar's Needs you slot shows the card's lead word and own title, never its detail (Pages, Sidebar's Needs you); the slot's row, the lead word _Decisions_ then "2 open decisions", repeats the kind word by that rule and stays | same | **adopted (MMR-942)**: the title read "Mimir decisions without a delivery", which the slot cut to "Decisions  Mimir decisions with…" |
| One card | fills the width between the gutters; no peek, no pager | one page: no range or arrows (likewise for four or fewer) | **adopted (MMR-721)** |
| No cards | the quiet line "Nothing needs you." in the section's place, with no head (Quiet line), and under it a quiet door when the caller gives one | same | **adopted (MMR-721)**; the door **adopted (MMR-1127)** |
| Turn | slides to rest with no overshoot, and after a card leaves the successor slides into its place as a turn does; at once under `prefers-reduced-motion`, where a swipe may track the finger but its settle and the reflow after a card leaves happen at once. The deck moves by `SwipeTrack`, a transform over UI SDK's `bindDrag` with its transitions off under reduced motion, since a scroll-snap settle slides even then | at once, no slide: a page turn, and a page refilling after a card leaves | **adopted (MMR-721)** |

#### Reply

**Adopted (MMR-959).** The answer to a task blocked on you, beside the reason
it answers. The same block, in this order, sits in four places: the preview,
the task page's Blocked on you banner, the focus queue and the Tasks
inspector. A Needs you card offers _Reply…_, the Card button outline, which
opens the preview.

| Part | Phone (< 768) | Desktop (≥ 768) |
| --- | --- | --- |
| Label | "Your reply" as a Field label, "optional" 8 after it (A form) | same |
| Box | Textarea `grow`: 44 at one line, 110 at four, then it scrolls. No placeholder | same |
| Help | 8 under the box. Empty: "Clears the block and tells the agent’s T3 thread." With text: "Saves your reply and tells the agent’s T3 thread." With no T3 thread on record, or a host not set up for T3: "Clears the block." and "Saves your reply and clears the block." A connection that has expired or cannot be reached keeps the first pair, and the Notice reports it after the send | same |
| Button | 16 under the help, the surface's one solid: _Unblock_ with an empty box, _Reply and unblock_ with text. 44 tall, or taller when its label wraps inside it. It reserves the longer label's room, wrapped or not, so typing moves no button beside it | the height of its surface's buttons, and the same reserve |
| In the preview | pinned in the footer above Open and the button, which keep their two equal tracks, 16 under the help | the same, the buttons right-aligned at content width |
| In the preview, crowded | while the phone keyboard is open on the box, or when the pinned field would leave the body less than its least view (Preview panel, Height), the field sits in the scrolling body, 16 under the reason and above the blocks that follow it, and the buttons stay pinned | the least-view rule alone; the inspector follows it too |
| In the banner | 16 under the reason; the button fills the card | 16 under the reason; the button at content width |
| In the focus queue | the title, the trail, the reason under "Blocked on you", the field 16 under it, then the button on a row of its own over _Skip_ and _Open task page_ in two equal columns, 12 apart both ways. A `line` hairline, 20 above and below, then the description | the three buttons on one row, 12 apart |

Rules:

- **One write clears the block and saves the reply.** While it runs the box is
  read-only and the button is held. A refusal keeps the text, says why in a
  Notice, and returns focus to the button.
- **A reply belongs to the request it answers.** The write names the reason the
  console showed, and the host refuses to clear a block that now has another:
  "`AUR-15` now waits on something new, so nothing was sent." The next request
  starts with an empty box.
- **An unsent reply stays with its task** when the preview closes, on Skip, and
  when another row is picked. It never shows on another task. It lasts until it
  is sent or discarded, or the page reloads. Clearing the block from More
  without it leaves it unsent.
- **A block cleared without it never takes typed words away.** When the task
  stops waiting with that request while its box holds text, whether a refusal
  or a refresh says so, the surface showing the box stays: the preview does not
  close, the queue keeps its card, with its trail and description, and the
  inspector keeps its panel, even once the row has left the list. The text
  stays selectable, the reason leads with "Was blocked on you", and the label
  drops "optional". The help line reads "This block was cleared without your
  reply." and the button gives way to _Discard reply_, an outline; in the
  inspector it takes a row of its own over the actions the task has now. Where
  the task already waits on something else, a new block or a question, these
  words stand in its place and the help line adds "Discard it to see what the
  task waits on now." Closing the preview, Skip or another row leaves the text
  on the task's page, above its description in a neutral banner titled "Unsent
  reply" with no state mark. An empty box leaves as any settled task does.
- **_Discard reply_ can be undone.** It stands where the send button stood, so
  its Notice, "Discarded your reply to `AUR-15`", offers _Undo_, which leaves words typed since for the same request alone. A double
  press's second press after a send or a discard does nothing, whatever has taken the
  button's place.
- **A reply is being sent until its write answers,** which a slow T3 can hold
  past a refresh that already shows the block cleared. Until then the box and
  the button stay held, and nothing calls it unsent.
- **Offline holds the button,** `aria-disabled` as every held write, and
  leaves the box open to type in.
- **After it lands** the card leaves as a settled card does (Focus and
  motion), and a Notice says "`AUR-15` is unblocked.", or "`AUR-15` is
  unblocked, and its agent was told." once T3 took the message. When T3 did
  not, the Notice says the task is unblocked and the thread was not told, with
  or without a reply, and offers what the failure allows, as a delivery's
  write does.
- **More's _Unblock…_ asks through Reason,** with the reply optional. It is
  the way to clear a block on others, and one on you from a tab without the
  banner. While it is open the inspector keeps the task, as for a write being
  sent, so words typed in it outlive the task's place in the list.

#### Needs you page

The needs-you set as a grouped card list on `/needs-you`: the deck's cards, one feed section per project, and a
bar at the bottom of the page for _Work through all_, under the page's
scroller and above the shell's version footer strip, so nothing scrolls
beneath it. Its cards are the
Card block's, its heads the Section head's, and its preview the Preview
panel's; the page adds only what is below.

| Where | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Page head | Home's page head (Pages): the title "Needs you" (`text-page`), 4 to the sentence "10 cards, 26 items in 3 projects." (`text-body` ink, singular at one), 20 to a `line` hairline, 32 to the first section; 16 top | the same, 24 top; the column 900 at most | **adopted (MMR-723)** |
| Section | one per project: the Section head with the project's name and its worded count "3 cards, 5 items" (the records its cards hold), no See all; 32 between sections (Between feed sections) | same | **adopted (MMR-723)** |
| Cards | the Card block, stacked 8 apart; the status line, and the preview's, leave out the project's name, which the section head carries | in the Card grid by its container rule, 12 apart | **adopted (MMR-723)** |
| Bar | the page's last row, full width, under its scroller and above the version footer strip; `well-850`; padding 12 top and bottom, 14 sides, with no safe-area inset of its own (the footer strip lies below it); the solid _Work through all N_ (_Work through 1 item_ at one) fills it, 44 tall | the page's last row across the main area (from the sidebar's edge, or the screen's left where no sidebar is beside the page, to the right edge; an open preview drawer lies over its right end, under the scrim), above the version footer strip; `well-850`; 16 top and bottom; its content in the page's 900 column with its 20 gutters: the note "One item at a time, in queue order across projects, then back here." (13 / 20 `ink-dim`) at the left, the solid at the right, content width, 44 tall, 20 side padding, at least 16 apart. When they cannot share a line, the note stacks 8 above a full-width button | **adopted (MMR-723)**; the open drawer **adopted (MMR-873)**: the bar ended at the open panel's left edge, and the screen's left while the sidebar yielded |
| Bar edge | a 1px top edge: while the scroller has more below, the overflow cue of the Preview panel's footer (`ink-ghost` in dark, `line-bright` in light, with its upward shadow); once it reaches its end, `line` with no shadow | same | **adopted (MMR-723)** |
| Room under the last section | 40, Home's column bottom padding (`routes/review.tsx`); the scroller ends at the bar's top edge | 48 | **adopted (MMR-723)** |
| Empty | the title alone, then the quiet line "Nothing needs you." 32 below it (Quiet line); no sentence, hairline, sections, or bar | same | **adopted (MMR-723)** |

#### List page

One layout for every kind of record's list, in `src/components/patterns/list-page.tsx`, with the Filter
sheet in `filter-sheet.tsx` beside it. The Tasks tab was the first; Seeds and
Artifacts followed (MMR-725), then Projects (MMR-790). Its cards are the Card block's in the Card grid, its
finished rows the Day fold's, and its preview the Preview panel's. From 768
the Tasks tab replaces the search, chip row, groups and preview with the
table, compact toolbar and inspector under Desktop Tasks; its count line,
finished day folds, Show N more and phone layout stay as below. From 1024,
Seeds also uses the table, compact toolbar and inspector. Artifacts keeps its day folds
and takes only the page width and compact toolbar, with the Wide artifact row where it fits.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Count line | 13 / 20 `ink-dim`, in words ("9 tasks in flight", "42 shipped in the last 7 days"; "50 of 120 …" while a window hides some), 20 below the tabs; its line keeps its height while the read is on its way | 24 below the tabs | **adopted (MMR-724)** |
| Count line, Seeds | leads with the open seeds, the Seeds tab's number, and breaks down every open lane that holds any, so the parts sum: "43 open seeds: 11 to triage, 2 ready to resolve, 15 promoted, 15 parked"; a view counts its lane ("11 seeds to triage", "15 parked seeds"); "No seeds" with none | same | **adopted (MMR-725)** |
| Count-line action | one text action at the line's right (Seeds' _File a seed_): a 16 glyph, then its words, 6 apart, `text-meta`, 500, `accent-foreground`, underlined on hover, as See all; a 44 tap target, pulled back above and below so the line keeps its 20. A list page that has its own page title and no tabs (Projects) sets its one action beside the title instead, as an outline button (Projects) | a 36 target | **adopted (MMR-725)**; beside the title **adopted (MMR-790)** |
| Search | 16 below the count line, on its own row: 44 tall, 6 radius, `well-950`, a 1px `ink-dim` edge on the page ground (accent while focused), a 16 search glyph in `ink-dim`, 15 / 22 text, the placeholder names what the read matches in `ink-dim` ("Search titles and IDs" or, on Artifacts, "Search titles"). Below 14rem of viewport width, the prompts shorten to "Title or ID" and "Title" respectively; full width | the width of the Card grid's first track, even while loading or without results; full width wherever the grid stacks. Desktop Tasks from 768, and Seeds and Artifacts from 1024, set a 36 search in the compact toolbar instead (Desktop Tasks) | **adopted (MMR-724)**: `BrowserSearch`, the list page's one search box; alignment with the third-column grid on Tasks **adopted (MMR-969)**, then replaced by the compact toolbar (MMR-971) |
| Chip row | 8 below the search, measured to the pills; chips 8 apart, wrapping. The preset as one chip, then Filter. The row pulls back the 4 each 44 tap area adds above and below its pill, so the tap areas add no height | 8 below the search; wrapped rows 8 apart | **adopted (MMR-724)** |
| Chip | a 36 pill, 12 side padding, 14 / 20 at 500 `ink-bright` with a 1px `ink-dim` edge, in a 44 tap area that also reaches 4 past each side, half the 8 between chips, so no tap area is under 44 wide (MMR-725) | the 36 pill alone | **adopted (MMR-724)** |
| Preset chip | the accent wash (`accent/12`, a 1px `accent` edge), its label 600 `accent-foreground`, then a 16 close glyph; the whole chip removes it, named "Remove In flight" | same | **adopted (MMR-724)** |
| Filter chip | a 16 filter glyph, then "Filter"; with filters applied beyond the preset it takes the preset chip's wash and counts them ("Filter 2"); open, it says so with `aria-expanded` | same | **adopted (MMR-724)** |
| Carried chip | a filter a link carries that the Filter sheet does not hold (the Artifacts list's plain tag and date bounds, the Tasks list's container, and the Tasks and Seeds lists' date bounds), after Filter, one each: the preset chip's wash and close glyph, its words then its value, a tag in mono with `--mono-adjust` ("Tagged `workspace_unconsolidated`", "Since 20 November", "Until 24 November"; a date outside this year names it, and an instant bound names its calendar day in the browser's zone; "In Console work", an initiative's or phase's title); one line, a long value ending in an ellipsis at 256; named "Remove Since 20 November" | same | **adopted (MMR-725)**; the container **adopted (MMR-801)**; the Tasks and Seeds date bounds **adopted (MMR-867)** |
| First group | 32 from the chip row to the first group's head row, or to the first day fold, the gap between groups | same | **adopted (MMR-724)** |
| Group head | the Section head's name and count (15 / 22 600 `ink-bright`, the count 13 / 20 `ink-dim`) in a 44 row, 12 above its cards; groups 32 apart | a 36 row | **adopted (MMR-724)** |
| Pinned head | sticks to the top of the page's scroller while its group scrolls under it, as a band in the page's own ground (`well-900`) that reaches past the 14 gutters, so nothing shows at its sides; a 1px `line` hairline under it only while pinned. The next group's head pushes it up as it arrives | the same band past the 20 gutters | **adopted (MMR-724)** |
| Finished work | the Day folds, straight under the chips with no status heads when the list holds only finished work; under a "Finished" group head after live groups otherwise. Five rows a day before the fold's Show N more | same | **adopted (MMR-724)** |
| Seed cards | the Card block in the Card grid: the status line holds the seed kind chip, the ID, "from `KEY`" when another project filed it, and the age; the detail line where its spawned work stands ("Became `MMR-456`", "`MMR-699` is done", "Resolved"); a settled seed's title in ink-dim; no button | same | **adopted (MMR-725)** |
| Lane folds | with no view, Parked and Settled follow the live groups as fold rows, 32 below the last group: the Day fold's trigger ("Parked 15"), closed until opened, holding their cards 4 below it and 16 above the next fold's hairline; a view lists its lane's cards straight under the chips, with no head | same | **adopted (MMR-725)** |
| Artifacts | the Day folds straight under the chips, newest first, the Artifact row; only the newest day open on a fresh visit | same | **adopted (MMR-725)** |
| Artifacts from 1024 | the one-line Artifact row and the search, Filter and chips on their own rows | beside the sidebar, the list takes the page's width with its 20 gutters (the 900 column lifts, as on Tasks); the search, Filter and the carried chips share the compact toolbar (Tasks, MMR-971: the 36 search grows from 288 to 576), 8 under the count line, and the day folds start 16 under it; each row the Wide artifact row where it fits (Feed blocks, Day fold); New task the page outline (`pageOutline`) beside More. 768 to 1023 keeps the rows above | **adopted (MMR-979)** |
| Show N more | the list's one text button: the Day fold's (14 / 20, 500, `accent-foreground`, underlined on hover), 12 below the last row, 44 tall; it names how many the next window adds ("Show 50 more") and stays focusable and `aria-disabled` while that window loads | 36 tall | **adopted (MMR-724)**: was a centred outline "Show more" |
| Empty | the quiet line "No tasks match." 32 below the chips | same | **adopted (MMR-724)** |
| Projects | `/projects`, with no search or chips: the page title (`text-page`) with _New project_ beside it, a `pageOutline` button with a 16 plus glyph in `ink-dim`, 44 tall with 16 side padding and pulled back 4 above and below so the title's line box sets the 4 to the count line ("11 projects", "1 project", "No projects" with none active); the rows 24 below the count line. Rows are the Row group's with its Attention pill and Columns options, every project shown even when it counts zero, ordered need you, then live, then name: the key column the Row group's 48, which holds the longest key a project may have (four letters), so the active and archived rows line up; one count a row, the attention pill (12 / 20, 600, `attention-foreground` on `attention/12` with a 1px `attention/24` edge, a 6 dot) reading "1 needs you" or "2 need you" while anything needs you, else "36 live" in `text-meta` `ink-dim`, else "Nothing live" with the name in `ink-dim` (a project that needs you keeps its name in ink) | the same head, the button 36 tall with 14 side padding. Each row carries five right-aligned figures in `text-meta` tabular figures under 12 uppercase microlabel captions in a 36 row with a `line` hairline under it (Key, Project, Need you, To triage, In flight, Live, Going cold), each figure track at least 84 and 12 clear of the one before; a zero is an en dash in `ink-dim`, Live's included; Need you's figure is `ink-bright` 600 after the 10 Needs you mark, Live's ink 500, the rest `ink-dim`. Names wrap balanced, two lines at most. The caption row pins as the Pinned head does, and a screen reader skips it: each figure carries its caption ("0 going cold") | **adopted (MMR-790)**: the Row group's Attention pill and Columns options, and the count-line action beside the title |
| Archived fold, Projects | after the rows, 32 below, the Lane folds' trigger ("Archived 3"), a full-width 44 row, closed until opened, holding the archived projects' rows 4 below it: key and name only, both `ink-dim`, no count, no indent, in the active rows' key and name columns, each opening `/p/KEY`; no fold with nothing archived | a 36 trigger | **adopted (MMR-790)** |
| Empty, Projects | "No projects yet." 24 below the count line when the store holds no project, with _New project_ still beside the title; with every project archived, the count line reads "No projects" and the Archived fold stays | same | **adopted (MMR-790)** |
| Sidebar's See all projects | the last row of Home's level of the sidebar, once the projects read has landed: "See all 11 projects", 13 / 20, 500, `accent-foreground`, underlined on hover (See all), its words lined up with the rows' keys; 44 tall in the drawer; on `/projects` the sidebar's selection treatment, with Home ringed | 32 tall beside the page | **adopted (MMR-790)**; moved under Home's row, indented with the projects, **adopted (MMR-730)** |
| Empty, Seeds and Artifacts | "No seeds yet." or "No artifacts yet." when the project holds none, with the count line's File a seed still above (below 1024; from 1024 Seeds keeps File a seed as its heading's action and the count line holds none, Desktop Seeds); "No seeds match." or "No artifacts match." when a filter or the search leaves none; a Seeds view with nothing in it says so ("Nothing to triage. Every seed has a lane.") | same | **adopted (MMR-725)** |
| Room under the last item | 40, the record column's bottom padding, to the end of the page's scroller | 48, as on Home and the Needs you page | **adopted (MMR-724)** |

The Filter sheet:

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Surface | the Content sheet's: a modal bottom sheet over the scrim, content-sized up to 88% of the visible viewport, with its grip 12 from the top; its top edge a 1px `sheet-seam`, and in light the upward shadow of a Select's bottom list (Sheet seam) | a modal 440 panel from the right over the scrim | **adopted (MMR-724)** |
| Header | the title "Filter tasks" (17 / 24, 600 `ink-bright`) and the close (a 44 target, a 20 glyph, reaching into the padding); 12 below the grip, 12 bottom, 20 left; a `line` hairline under it | 20 top and bottom, 32 left; the close a 36 target, an 18 glyph | **adopted (MMR-724)** |
| Body | 24 top, 32 bottom, 20 sides; fields 24 apart; scrolls between the bars. When the fields run past the sheet's 88%, the first view ends a field gap (24) below the last field that fits whole, so the footer never cuts one (while the bars stay put: Sheets, Large text): after Size at 390 × 844 with nine tags (from about 731 to 880 tall), after Tag on a taller screen (from about 881 to 996), after an earlier field on a shorter screen | 32 top, 40 bottom, 32 sides; the panel is the window's height, so its first view depends on the window | **adopted (MMR-724)** |
| Field | its label (14 / 20, 500 ink), 8 above its pills | same | **adopted (MMR-724)** |
| Pill | a 36 pill in a 44 tap area that reaches 4 past each side (MMR-725), at least 36 wide, 12 side padding, 14 / 20 500 `ink-bright` with a 1px `ink-faint` edge (`ink-dim` on hover); checked, the accent wash with its label 600 `accent-foreground`, a Status pill's word included (its mark keeps its family hue; a checked pill reads as selected first, so the status-word rule under Color roles gives way here); mono for priorities and sizes; 8 apart | the 36 pill alone, 8 apart both ways | **adopted (MMR-724)**: the pill choice (A form) |
| Fields | Show, one choice (a radio group): the presets, then "Every live task". Status, Priority, Size, and Tag, each several (checkboxes). Status offers the Show option's statuses, each with its mark, all checked when Show changes. Tag shows five pills, and those checked, then "N more". Sort, a Segmented Control (Up next, Recent, Priority, Oldest; A form), absent for finished work. Up next is queue order, the rank order Up next shows: ranked tasks first by rank, then the tasks with no rank in Recent's order, so on a view with no ranked task it reads as Recent. Ready to start (`show=ready`) opens on Up next, and every other view on Recent; a default sort leaves `sort` out of the URL, so Up next's See all and Home's Ready to start door both open in queue order | same; the desktop Tasks toolbar's Sort menu offers the same four in that order, and opening it puts the highlight on the checked row | **adopted (MMR-724)**; Up next **adopted (MMR-944)**: no sort reproduced the queue order, so the list Up next's See all opened scattered the tasks Up next had shown |
| Fields, Seeds | Show, five segments sized to their labels (All, To triage, To resolve, Parked, Settled; see A form), then Kind, several (Idea, Bug, Feature, in sentence case as the seed form names them) | same | **adopted (MMR-725)** |
| Fields, Artifacts | Kind, one choice: "Any kind", the fixed kinds as words (Session summary, Spec, Plan, Mock, Investigation, Report, Spike, Audit, Verification), then any `kind:` tag the loaded rows show; one pill per kind, which filters by one tag spelling (the server-side union is seed MMR-s125) | same | **adopted (MMR-725)** |
| Footer | a `line` hairline above; Clear (the form outline) and the commit (the one solid), each at least 44 tall (a label too long for a full row wraps: Sheets, Footer), sharing the row in equal halves, 12 apart, or each on a full row, 8 apart, where large text leaves one row too short for both; 12 top, 12 + the home-indicator inset below | Clear then the commit at the right, content width, 12 apart, the commit on a row under Clear where large text leaves one row too short for both; 16 top and bottom | **adopted (MMR-724)** |
| Commit | names what it will show, "Show 5 tasks" (singular at one), counted with the list's own read ("Show 6 seeds" from the seeds the list holds, counting what its count line leads with; "Show 35 artifacts" from a count read, MMR-725); nothing applies before it. While a changed draft's count loads it reads "Show tasks". With no status checked it reads "Show 0 tasks" and is disabled; a filter no task matches also reads "Show 0 tasks" but applies | same | **adopted (MMR-724)** |

#### Record header

The head of a project, initiative, phase, task, seed, artifact, or delivery
page lives in `src/components/patterns/record-header.tsx`. The tabs under it live beside it
in `record-tabs.tsx`, on the Tabs primitive. Once a delivery loads, its phase
takes the sidebar ring (MMR-817).

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Trail | 13 / 20 `ink-dim`, one line, no type labels, `ink-faint` "/" between steps, 8 apart, 8 above the title; each step a link whose tap target is at least 44 × 44, centred on its text. The steps between the project and the parent fold into "…", a button that shows them; opened, the trail wraps onto more lines, 24 apart, so each step's 44 target clears the next line's, a step truncates only when it alone overflows its line, and focus moves from "…" to the first step it showed. Beside the parent, the project truncates first, to 120 (a shorter name keeps its own width); the parent keeps its whole name until it alone overflows, then truncates | the same line; each link 36 tall, and an opened trail's lines 16 apart. The steps between the project and the parent give way first, each to 120, then fold into "…"; then the project truncates to 120, and the parent keeps its whole name until it alone overflows, then truncates. The trail measures again when the page widens or an ancestor changes. Between 768 and 1023, focus on "…" moves to the first step it stood for when the trail unfolds, focus on a step that folds moves to "…", an ancestor that takes another's place keeps its focus, and a place that goes hands its focus to the parent. From 1024, on a task, seed or artifact page, no trail: the sidebar beside the page names the project and rings the container | **adopted (MMR-726, MMR-934)**; none from 1024 **adopted (MMR-980)** |
| Title | Record title (17 / 24, 700), wraps; a long word breaks | Record title from 768 (21 / 28, 700) | **adopted (MMR-726)** |
| Status line | 8 below the title: the state mark and word, a `line-bright` hairline 14 tall, the type, then the ID in mono, 8 apart, 13 / 20 | same | **adopted (MMR-726)** |
| Summary | 12 below the status line: `text-body` in ink, 70ch at most, clamped to three lines | same; from 1024 on a page with the record margin it stops at the reading column, `min(70ch, 100% − 288)` | **adopted (MMR-726)**; the reading column **adopted (MMR-980)** |
| more | under the clamped summary, only when it runs past three lines: a text button, 14 / 20, 500, `accent-foreground`, underlined on hover, its tap target 44 × 44; "less" once open | its target 36 tall | **adopted (MMR-726)** |
| Chip row | 8 below the summary, chips 4 apart, wrapping (a task's grooming chip, before it starts, then how it stands against the rules) | same | **adopted (MMR-726)**; the standing chip **adopted (MMR-1108)** |
| Status line, delivery | the lead is the hold when the delivery has one, _Paused_ after grey bars, _Stopped_ after violet bars, or, for a stop on `others`, _Waiting on others_ after amber bars; else the lifecycle, _Agreed_ (blue ring), _Running_ (amber half), _Milestone_ (green ring with centre), _Landed_ (green solid), or _Abandoned_ (grey dash), each after its own state mark (State marks); then the hairline, "Delivery", and the ID | same | **adopted (MMR-816)**; the marks **adopted (MMR-940)**: each lifecycle borrowed the dot of the status nearest it, and Paused the parked dot; Waiting on others **adopted (MMR-1129)** |
| Run strip | a delivery's header part, on every tab, 12 below the status line, with no card surface; two blocks stacked 16 apart. The time: its line, 13 / 20 `ink-dim` with the figure 600 `ink-bright` ("**38 min** of 4 h"; held, "of 4 h, paused", "of 4 h, stopped", or "of 4 h, waiting on others"; past the budget, "of 4 h, 20 min over"; with no budget, "elapsed, no time budget", or held with no budget, "elapsed, paused", "elapsed, stopped", or "elapsed, waiting on others"; before the run starts, "**Not started**"), counted from the run's first start so a return does not restart it, and at its right when the run first started ("Started 13:02", a day before the time once it is not today), when it ended once it is over ("Landed 16:14", or "Abandoned 14:31" for a run abandoned before it started), or the budget before it starts ("4 h budget"); 8 below, a 6 bar on `well-800` filled to the share of the budget in the family hue of the state the status line leads with, a plain fill (grey under Paused, violet under Stopped, amber under Waiting on others; State marks), whole past the budget, and none with no budget. A run that is over keeps the time it took. The members: "**6 of 15** done", counting done alone so it agrees with the sidebar's done over total; 8 below, the distribution, the 10 member bar, 2 between segments, each segment its state's pattern (State marks), done first, then staged, under review, in progress, and the statuses still to run; 8 below that, its legend in words, 13 / 20 `ink-dim`, each status's 10 mark 6 before its count and word ("3 staged"), 12 apart, rows 4 apart, a zero count left out. A run that is over has no members left, so its line comes from its history: a landed run's tasks that stayed to the landing, all done ("6 of 6 done"); an abandoned run's released tasks ("4 tasks released to the board") over the empty track. A live run with no members reads "**No tasks** in this run yet" over the empty track. With no segment, no legend. The bars draw only what the words say, so a screen reader reads the words. The actions follow 16 below | side by side from 768, 24 apart, each block half the width | **adopted (MMR-816)** (`patterns/run-strip.tsx`, the record header's `strip`); the member bar, its patterns, and Stopped's violet **adopted (MMR-940)**: an 8 bar of plain fills, and the parked hue under either hold |
| Actions | 16 below the summary (or the chip row): the main action (the one solid button) then More, 12 apart, each 44 tall; a labelled button takes 16 side padding, 14 / 20 600 | 24 after the title, centred on its first line while the title keeps at least 440. Otherwise below the summary as on a phone. Each 36 tall with 14 side padding for a labelled button | **adopted (MMR-726)** |
| More | the ⋯ icon button (`IconButton` `pageOutline`): a 44 square, 8 radius, the page surface's `ink-dim` edge, a 20 `MoreIcon` glyph in `ink-bright`, no visible label; its accessible name "More actions for <ID>". After the main action, or alone when the state calls for none. Opens the Action menu's bottom sheet, headed by the record's title and ID line (a project's reads "Project key <KEY>", as its edit sheet's context line does), the heading on the rows' 20 inset, its rows grouped Edit, status changes, holds, then Abandon… in the MMR-635 hairline, with separators between groups and one more before the Cancel row, which is last (MMR-911) | a 36 square with an 18 glyph, beside the title with the main action; opens the anchored Action menu, at least 240 wide with 36 rows in 15 / 22 type (Sizes, MMR-933) | **adopted (MMR-726)**; the icon **adopted (MMR-812)**: More was a labelled outline with a chevron from 768 |
| Tabs | 20 below the header; the row runs to the screen's edges with the 14 gutter inside it and scrolls sideways when it does not fit, never clipping. Each tab is a 44 × 44 tap target with its label at the left of its box, 20 apart; the label 14 / 20, 500 `ink-dim`, the selected one 600 `ink-bright` over a 2px `accent` underline on the row's `line` hairline; a count 13 / 20 sans `ink-dim` 6 after it | 24 below the header, on the column's edges; each tab 36 tall, 20 apart. From 1024 a task's tabs are Work, Timeline and Artifacts, and a seed's Work and Timeline: Details is the record margin's, and `?tab=details` shows Work | **adopted (MMR-726)**: tabs were 36 tall with a 12.5 mono count; no Details from 1024 **adopted (MMR-980)** |
| Panel | 20 below the tabs | 24 below the tabs | **adopted (MMR-726)** |
| Record margin, from 1024 | — | a task's and a seed's panel is the record margin's prose (`RecordTabs` `margin`): the panel at most 600 (440 at 1024, 572 at 1280 and up) and the 240 margin 48 right of it behind a `line` rule, 16 inside it, both 24 below the tabs' hairline; the margin is the same on every tab and its groups are the Artifact page's Margin groups. Crossing 1024 keeps the panel mounted | **adopted (MMR-980)**: Details was a tab |
| Details section | a 16 / 24 600 `ink-bright` heading, its count 13 / 20 `ink-dim` 8 after it inside the heading, 8 above its content; 24 above and below, a `line` hairline between sections | same | **adopted (MMR-726)** |
| Direction (Details) | the direction in full, `text-body` prose, 70ch at most, with no button: More's _Edit direction…_ rewrites it. With none set, "No direction set." in `text-body` ink | same | **adopted (MMR-726)** |
| Relation row | a link, at least 44 tall with a `line` hairline above, straight to the column's edges, and none of its own under the last row: the ID in mono at the line's 14, `ink-dim`; the title in ink, truncated; at the right the state mark right before its 13 / 600 `ink-bright` word. This one-line form is for a container's relations: a project's, initiative's, or phase's Details lists, Depends on and Blocking. Every relation list on a task's, seed's, artifact's, or delivery's page takes the stacked form, which leads with the state mark and the title and sets the ID and the status under them (Task page, Depends on, Blocks): a task's Depends on and Blocks, a seed's What came of it, an artifact's Attached to, and a delivery's tasks and follow-ups | at least 36 tall | **adopted (MMR-726)**; the stacked form **adopted (MMR-728)** |
| Relation row, margin option | — | from 1024, the stacked form in a record's margin (Artifact page): the title 14 / 20, 500, `ink-bright`, two lines at most, `text-wrap: pretty`, the 10 state mark centred on its first line (5 down); 2 under it the ID in 13 mono `ink-dim`, "·", and the status word in `ink-bright` 600, 8 apart; 8 above and below, at least 36 tall; a `line` hairline above every row but the first, which the group's head sets apart; the whole row is the link, so the ID is not underlined | **adopted (MMR-979)** |
| Facts | two columns, 104 then the rest, 16 apart, 14 between rows: the label 13 / 20 `ink-dim`, the value 14 / 20 `ink-bright` | same | **adopted (MMR-726)** |
| Facts, margin option | — | from 1024, in a record's 240 margin: the label column 88, then the value, 16 apart, 14 between rows; the label 13 / 20 `ink-dim` 1 down, the value 14 / 20 `ink-bright`, a mono value at 14 with `--mono-adjust` (`FactMono`) | **adopted (MMR-979)** |
| Progress (Work) | retired: the header's status line carries the rollup, and a project's Record health findings are a spare-minute row (Scoped Work tab) | same | **retired (MMR-727)**: was the rollup's 6 bar and its legend, and the Record health row under it |

#### Desktop Tasks

**Adopted (MMR-971, MMR-972).** From 768 the project Tasks tab is a table
of live tasks with a non-modal inspector beside it or over its right edge, in `src/components/patterns/list-page.tsx`,
`feed/table.tsx`, `feed/inspector.tsx` and the desktop Tasks workspace in
`src/styles.css`. It departs from the List page's search, chip row, groups
and Card grid, and from the Preview panel's modal drawer; desktop Seeds and
Artifacts follow parts of it from 1024. A phone
keeps the card stack and the preview sheet. Home, Work, Needs you and the
other feeds keep their cards and the modal preview drawer.

The list's width (the `workspace` container) sets the tracks, insets,
toolbar rows and switch between split and overlay. Opening the inspector
therefore moves no row. These thresholds are in rem, so a larger text size
reaches the narrower layouts sooner. The viewport sets the 768 and 1024
breakpoints.

| Part | List page rule | Desktop Tasks (≥ 768) | Mark |
| --- | --- | --- | --- |
| Width | the 900 column | the page's full width with its 20 gutters, header, count line, toolbar and list alike, while loading too; prose keeps its own measure. The task record keeps the column | **adopted (MMR-969)** |
| Count line | 24 below the tabs, 16 above the search | 24 below the tabs, or from 1024 below the view heading (Project navigation from 1024px); 8 above the toolbar | **adopted (MMR-971)** |
| Toolbar | the 44 search on its own row, then the chip row 8 below | one row at least 36 tall, its items 8 apart: the 36 search (`BrowserSearch` `compact`), which grows from 288 to 576 and never gives way past its whole prompt; Filter (the Filter chip, always whole); the removable chips in a strip that scrolls sideways, padded 4 inside its clip so a focus ring shows whole; then, at the row's end, Sort (a 36 `pageOutline` icon button with an 18 glyph, absent for finished-only views) and the inspector toggle (the same button, its pressed state `accent/12` with an `accent` ring and `accent-foreground` glyph; held, with the held outline, while no live task is listed). Below 62.5rem of list the removable chips take their own row under it; below 26rem the search takes the first row alone | **adopted (MMR-971, MMR-972)** |
| List body | 32 below the chip row | 16 below the toolbar in every state: the table, the loading `Skeleton` (160 tall), the failed line, the quiet line "No tasks match." and a finished-only view's day folds | **adopted (MMR-971)** |
| Live tasks | status groups under pinned heads, cards in the Card grid | one table in the status groups' order, each group in the active sort, with no group heads: the Status column says the group | **adopted (MMR-972)** |
| Finished work | a "Finished" group of day folds, or the folds alone | the same, 32 under the table, or straight under the toolbar when only finished work is listed; Show N more stays | **adopted (MMR-971)** |
| Table frame | (cards) | the Card surface (`well-850`, 1px `line` edge, 10 radius, `shadow-card` in light), clipping its rows, a `line` hairline between rows. A 36 caption row heads it on `well-800` with a `line` hairline under it, the captions in the microlabel role (Type) `ink-dim`; assistive technology skips it, since each row names its cells | **adopted (MMR-971)** |
| Columns | (cards) | ID, Task, Parent, Status, Updated. Below 62.5rem of list: 80, the title, 136, 108, 72, 8 apart with 10 insets, rows 48. From 62.5rem: 80, the title, at least 160 or 22%, 120, 72, 12 apart with 16 insets, rows 52; the size, grooming, standing and stale chips (Chip row) follow the title only here | **adopted (MMR-971)**; the standing chip **adopted (MMR-1108)** |
| Cells | (cards) | the ID in 12.5 mono `ink-dim` (`text-mono-id`), a link to the record; the title `text-title` 500 `ink-bright` (a going-cold task's `ink-dim`), one line ending in an ellipsis, the button that inspects the row, stretched over it; the parent 13 / 20 `ink-dim`, a link when it is a record, ending in an ellipsis; the status badge; the age 13 / 20 `ink-dim`, tabular, right-aligned. IDs, status words and ages always show whole | **adopted (MMR-971)** |
| Row states | (cards) | hover `well-800`. The selected row, with the inspector open or closed: `accent` mixed 7% into `well-850` and a 3 `accent` bar inset at its leading edge, which moves nothing. Focus rings the whole row inside the frame with the 2px `accent` outline | **adopted (MMR-971, MMR-972)** |
| Enlarged text | — | below 40rem of list five columns no longer fit: the captions hide and each row takes three lines, 8 above and below: the ID and status, then the title on its own line with an ellipsis if it overflows, then the parent and age | **adopted (MMR-971)** |
| Inspecting | — | Parent and the chips give way. Updated stays only from 62.5rem. From 40rem a title may take two balanced lines in the row's fixed height. The tracks are 80 and the title under the overlay, 80, the title and 108 in the split from 44.5rem, and 80, the title, 120 and 72 from 62.5rem. Below 40rem a row keeps its three lines and its title one line. The cells beside the overlay hide in place | **adopted (MMR-972)** |
| Split, from 44.5rem of list | — | the inspector sits beside the toolbar and table, level with the toolbar: 320 with a 16 gap, and 384 with a 24 gap from 62.5rem. It is the Card surface, its height its content's, sticking 16 below the scroller's top and capped at the room between its top and the scroller's bottom, less 16 | **adopted (MMR-972)** |
| Overlay, below 44.5rem of list | — | the inspector lies over the list's right edge out to the page's edge, with no scrim and the list still live. It takes the preview drawer's edge: no radius, a 1px left edge in `ink-ghost` in dark and `line-bright` with `shadow-panel` in light, no shadow in dark. It is up to 340 wide (21.25rem) beside the sidebar and up to 320 (20rem) without it. From 40rem it starts level with the toolbar, leaving the toolbar at least 23rem, the toolbar stopping 16 before it. Below 40rem the toolbar takes the full width and the overlay starts under it. It leaves the list its IDs and about 9rem of title, but keeps at least 16rem where the list allows by covering more of it, up to all of it. It runs from its top to the bottom of the page's scroller, above the version footer, however short the list. Titles stop 8 before it and Status hides | **adopted (MMR-972)** |
| Inspector content | the Preview panel | the preview's reads and blocks at compact insets. The header: 10 top, 10 right, 14 bottom, 16 left; the status line with the plain ID, then _Open task_ (14 / 20, 600, `accent-foreground`, a 36 target with 4 side padding) and Close (a 36 icon button, 18 glyph, named "Close inspector"), 8 apart, wrapping under the status line when there is no room beside it; the title `text-dossier` 4 below; where the task sits 13 / 20 `ink-dim` 2 below; a `line` hairline under it. The body: 16 top and sides, 20 bottom. Without actions the panel has no footer, and its overflow cue alone marks the edge. The actions' footer is under Desktop task actions | **adopted (MMR-972, MMR-974)** |
| Short window | the Preview panel's Height rule | the list stays where it is and the inspector scrolls on its own. When the room below the toolbar at the page's top is less than the panel's least view (the 52 bar and its 1 hairline, then the body's padding and two 25 lines of the lead, 139 at the default text size; beside the actions, the scroller's 96 floor in place of the body's least, 149, and the actions' footer), the overlay starts at the top of the visible scroller and fills it to the scroller's bottom, even below 40rem of list, covering the toolbar's end; it weighs that room at the page's top, so scrolling never moves it between the two places (`overlayFit` in `feed/inspector.tsx`). When the header would crowd the body by the Preview panel's Height rule, a 52 bar pinned at the top replaces it: the plain task ID (13 mono `ink-dim`, wrapping when long) at its left and _Open task_ and Close (its 36 target at any text size) at its right, 8 apart, with 8 above and below, 8 at Close's edge and 16 at the ID's, and a `line` hairline under it. The status mark and word (without repeating the ID), title and context scroll with the body between that bar and the pinned actions, 16 inside on every side, the title 4 under the status line and the context 8 under the title, with the header's `line` hairline under them; the body keeps its compact insets and the facts keep the Preview panel's 104 label track and hanging relation titles. Each pinned edge takes the scroll cue (Sheets, panels, dialogs) while content is hidden past it. The overlay's edge runs only the height of the visible scroller. A task whose header leaves the body room keeps the full header. A panel too short even for the bar, some body and the footer scrolls as a whole | **adopted (MMR-1015)**: at 200% text in a short window the header unpinned and scrolled away with Close and the task's ID, so the actions at the foot lost the task they act on, and the overlay started below the toolbar, as little as 108 tall at 1024 × 768 |

Rules:

- **The list stays live.** A press on a row, its title or its ID selects
  it and shows it in the inspector; a press on another row switches it in
  place. Nothing goes inert and focus stays where the press left it.
  Up and Down on a title or ID move selection and focus one row. Space
  on a title inspects. Enter, a double press or Open task opens the record
  once, even if the inspector appears under the pointer between presses.
  Modified clicks preserve the link’s native behavior. Back restores the
  list, loaded pages, day folds, scroll, focus, selection and inspector.
- **Keep actions on their original task.** When a lifecycle or hold write
  from the inspector removes its task, select the next surviving row from
  the order at submission, then the closest previous row if needed. If no
  row survives, close the inspector. Move stranded focus to the new title
  or the Inspector toggle so a repeated Enter cannot act on a second task.
  A failed write keeps the task visible. Never advance after a change of
  view or selection. Other removals close the inspector.
- **The anchors never move.** The sidebar, each row's top and height, and
  each ID's and title's start stay put while the inspector opens, switches
  and closes, in the split and the overlay alike, at every text size.
- **The toolbar keeps its height.** The chips' row and the search's own row
  key on the list's width, so opening the inspector reflows nothing above
  the table.
- **The URL, the reads and the stored board state are unchanged** by the
  inspector, the table or the toolbar.

#### Desktop task actions

**Adopted (MMR-974).** The inspector previously had no actions, and the
record header called completion _Approve_ and kept _Stage_ in More.

From 768px the task record and the desktop Tasks inspector share the
same actions. Under review, show **Stage**, **Mark done**, **Send back…**
and **More** in reading order. Only Stage takes the solid action fill.

- A held Start (Task page) stays in its place in the quiet disabled look, with
  the standing chip under the title and where the task sits. A press opens the
  task at its check banner, and Back restores the list and the inspector. The
  held look and the chip's words are **adopted (MMR-1108)**; the chip's place
  here and the press are **adopted (MMR-1108)** (`src/routes/tasks.tsx`,
  `src/components/task-actions.tsx`).
- While the inspector offers Stage, Start or Unblock, New task uses the
  page outline in the project header or, from 1024px, the view heading.
  Otherwise New task keeps its solid fill.
- The record keeps the header's 36px controls, 12px gaps, page outlines
  and icon-only More. Beside the title, centre the controls on its first
  28px line, extending 4px above and below it. When that leaves less than
  440px for the title, place them 16px below the summary or chips.
- The inspector has its own compact footer on `well-850`. Keep 12px
  above and below, 16px on the sides and 12px between controls on both
  axes. Use two equal columns, with Stage and Mark done above Send back
  and More. Buttons have 12px side padding, 14/20 semibold text, 8px
  radius and a 36px minimum height. Centre and wrap labels as needed,
  keeping both buttons in a row equally tall. Use the form outline on
  this surface. More shows the 18px ellipsis and the word More. Both
  views name the menu trigger “More actions for `<ID>`”.
- On a task blocked on you the Reply takes the inspector's footer: its
  field, then its button beside More, which keeps its own width so the
  button's label stays on one line (**adopted (MMR-959)**). The record
  puts the Reply in the Blocked on you banner, and its header keeps
  only More.
- Keep the footer visible as content scrolls. When the header would crowd
  the body by the Preview panel's rule, a pinned bar keeps the ID, Open
  task and Close, and the rest of the header scrolls with the body
  (Desktop Tasks, Short window; MMR-1015).
  While content continues below, the footer's top edge has the upward
  shadow and a 1px `ink-ghost` line in dark or `line-bright` in light.
  At the end, or when everything fits, only a 1px `line` remains.

#### Desktop Seeds

**Adopted (MMR-978).** Seeds was cards that each opened a modal preview, with
File a seed as a text link at the count line's end and New task as the
header's solid action. From 1024px, beside the sidebar, Seeds takes the
Tasks table and inspector from [Desktop Tasks](#desktop-tasks), in `src/routes/seeds.tsx` and
`src/components/seed-inspector.tsx`. Below 1024 the List page's seed rows
apply as written.

| Part | Below 1024 | From 1024 | Mark |
| --- | --- | --- | --- |
| Main action | _File a seed_ at the count line's right (Count-line action); the project header keeps New task | the view heading's solid action: a 16 plus glyph, then "File a seed", 8 apart, 36 tall with 14 side padding; the page outline, its glyph in `ink-dim`, while the inspector shows a seed with verbs; New task moves to the top of the heading's More, above Edit, and opens the same authoring sheet; the count line holds no action | **adopted (MMR-978)** |
| Toolbar | the search on its own row, then the chip row | the Tasks toolbar: the 36 search, Filter, the removable chips, then the inspector toggle at its end; no Sort | **adopted (MMR-978)** |
| Table | lane groups of seed cards | one framed table of the live lanes in lane order (Untriaged, Ready to resolve, Promoted), captions once, no group heads; a view lists its lane as one table; empty, loading and failed states as the List page's | **adopted (MMR-978)** |
| Columns | (cards) | ID, Seed, Kind, Lane, What came of it, Filed. Tracks below 62.5rem of list: 80, the title, 84, 136, 176, 72, 8 apart with 10 insets; from 62.5rem: 80, the title, 84, 136, at least 176 or 22%, 72, 12 apart with 16 insets; below 56rem What came of it gives way. Rows 48 below 62.5rem of list and 52 from it (the Tasks table's) | **adopted (MMR-978)** |
| Cells | (cards) | the ID in the table's 12.5 mono, unadjusted; the title `text-title` 500 `ink-bright` (a settled seed's `ink-dim`), one line ending in an ellipsis, then "From `KEY`" in the kind's pill when another board filed it, at every width; the kind chip (`SeedKindChip`); the lane's 10 state mark and its word in the seed page's status words (Untriaged, Ready to resolve, Promoted, Parked, Rejected, Resolved), whole on one line; What came of it 13 / 20 `ink-dim` on one line ("`MMR-699` is done", "Became `MMR-17`, `MMR-18` +1"), each task a link in mono, `accent-foreground` and underlined on hover; Filed `text-meta` `ink-dim`, right aligned | **adopted (MMR-978)** |
| Lane folds | the List page's, holding cards | Parked and Settled 32 under the table, each holding a table of the seed columns with no captions; an open fold's rows join the selection's order, and Back reopens the fold that holds the kept seed | **adopted (MMR-978)** |
| Inspector | the preview sheet | the Tasks inspector's geometry and behaviour: the lane's state mark and word and the plain ID, _Open seed_ and Close in the header; the title; the kind chip and "From `KEY`" 8 under it, 4 apart; the body, the description's first paragraph leading at 16 / 25 with _Show the full description_ for the rest, its headings as the Preview panel's Description headings (MMR-943), then Kind, Requested by ("You", or the key in mono with `--mono-adjust` and the project's title, a link), Filed (in the timeline's voice) and What came of it. Inspecting keeps ID, Seed and Lane, and Filed from 62.5rem of list | **adopted (MMR-978)** |
| Inspector footer | (the Your call card on the seed's page) | the Desktop task actions footer with each lane's verbs from the Your call card, then More: Untriaged, Promote, Reject…, Park…, More (2 × 2); Promoted, Promote, Reject…, then More; Parked, Unpark, Promote, then More; Ready to resolve, Resolve…, Promote, then More; Settled, More alone in the second column. The first verb is the one solid action. More holds Edit (while live, once the body is read) and Copy link. Offline every verb is disabled; while a write runs they hold, `aria-disabled` | **adopted (MMR-978)** |

#### Scoped Work tab

A project's, initiative's, or phase's Work tab is Home's feed with the record as its scope, in
`src/components/scoped-work.tsx`. Its sections are Home's blocks with Home's
numbers (Feed blocks, Needs you deck); the rows below are where it differs
from Home. Sections sit 32 apart, the first on the panel's top.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Needs you | the Needs you deck, its cards those holding a record in the scope; no See all; its head counts cards alone; with no card, the quiet line "Nothing here needs you." in its place; until the review read lands, a Skeleton in the deck's place, or once it failed with nothing cached, one 12 line in `state-red` ("Couldn’t load what needs you.") | same | **adopted (MMR-727)** |
| Now's agent row | when the run's task has a card, the run rides on it: the card's detail line reads the run's facts ("Agent grooming, started 2m ago · 0.36M of 4M tokens") and its one button is Stop, the MMR-635 red-hairline icon button at the Card block's 44, and the head counts the card as usual. Otherwise a running agent's row (the work page's Now row: state mark, ID, title, Agent badge, its tokens on the meta line, Stop as a 44 icon button in the MMR-635 red hairline) above the cards, 12 over them, while the run is live; the head's count leaves it out | the card's Stop 36 tall, the row's 32 | **adopted (MMR-727)** |
| Up next | the cards that can start, three at most, in the Card grid, each with the Card block's one button, _Start_, the deck's outline (named "Start MMR-20"), its preview's footer the solid _Start_. While a task's Start is held (Task page) the card and its preview show the standing chip and Start takes the held outline, or the quiet disabled look in the preview; a press opens the task at its check banner (**adopted (MMR-1108)**, `src/components/scoped-work.tsx`, `src/components/task-actions.tsx`); the head's worded count "4 ready" and See all, into the Tasks list on _Ready to start_, on an initiative or phase in that container (MMR-792) | same | **adopted (MMR-727)**; See all **adopted (MMR-792)** |
| Each task once | each section shows its whole read: a run on a task that needs you keeps its row in Now beside the task's card | from 1024, beside the sidebar, a task shows once, claimed in page order before each cap: Needs you's own task cards (never a bundle's decisions or a stopped delivery), then Now and the run, then Up next. A run on a task Needs you holds rides on its card: the run's facts on the detail line, in place of the detail and its lead, and its Stop, the 36 red-hairline icon button, 8 after _Answer…_; Now drops the run's row. Up next's cards leave out what shows above, while it has a card its "N ready" still counts the _Ready to start_ list See all opens; with no card the count and See all go, leaving the unlocks row under a bare head, or with no unlocks row the section is left out. Until the review read lands, or when it fails, nothing is claimed. 768 to 1023 keeps the phone's rule | **adopted (MMR-977)**: the run's row in Now repeated its task's question card |
| Unlocks row | one Row group row, "Unlocks when MMR-11 lands" and its count, a door to the prerequisite, unframed between `line` hairlines above and below, 12 under the cards; with no card it is the section's whole block, under a head with no count | same | **adopted (MMR-727)** |
| Shipped split | the Shipped summary, its breakdown one level down (no key): by phase on a project, a task directly under an initiative counted under that initiative; by phase on an initiative, its direct tasks under its own title; most first, ties in tree order; a title two rows share adds what holds each below the scope ("Phase 1 · Console"). A phase's row is a door to the Tasks list on _Shipped this week_ in that phase; a row for an initiative's direct tasks, or the scope's own, stays plain | same | **adopted (MMR-727)**; the phase doors **adopted (MMR-801)** |
| Shipped, a phase | the breakdown is the phase's done tasks, three at most, most recent first, each the Day fold's Finished row (a door to the task), its time the day it finished ("Today", "Wed"), `line` hairlines between | same | **adopted (MMR-727)** |
| When you have a minute | Home's framed group, its rows Everything that needs you (Plain row), then To groom, Seeds to triage, Ready to start, Going cold, Waiting on others, and Doctor findings, each a door only when one project holds its whole count (MMR-753); a door shows that project's key in the Row group's key column, and a plain row keeps the slot empty (MMR-941); the scoped page's rows show no key, since its scope names the project; a project's rows are To groom, Seeds to triage, Going cold, Waiting on others, and Record health findings, an initiative's or phase's To groom, Going cold, and Waiting on others; every row is a door: a project's Seeds to triage into the Seeds list and Record health into its findings, To groom, Going cold, and Waiting on others into the Tasks list on that preset, on an initiative or phase in that container (MMR-801) | same | **adopted (MMR-727)**; the To groom and Waiting on others doors **adopted (MMR-802, MMR-803)**; Home's door keys **adopted (MMR-941)** |
| Parts | the last section, headed "Initiatives" on a project or "Phases" on an initiative, with the count of every part: a framed Row group of the live parts in tree order, each a door with its Lead mark (the state mark), its title, and its progress in words at the right ("3 of 6 done", "Empty" with nothing under it) | same | **adopted (MMR-727)** |
| Parts' Lane fold | the finished parts (done or abandoned) close the frame in one fold, the Lane folds' trigger ("Finished phases 6", "Finished initiatives 1"), closed until opened, holding their rows 4 below it, unframed | a 36 trigger | **adopted (MMR-727)** |
| All tasks | an initiative's or phase's page ends, 32 below the last section, with one unframed Row group door, the capped group's last row: "All 12 tasks" (singular at one), every task under the container in the project tree, any status, opening the Tasks list `in` it with _All_; no count beside the name, which says it; left out with no task under it, and on a project, whose Tasks tab is that list | same | **adopted (MMR-801)** |
| Quiet sentence | when Needs you, Now, Up next, and Shipped would all be empty: one Quiet sentence in their place, "Nothing is running, ready to start, or waiting on you. The last task finished 9 days ago." (the second sentence only once a task in scope was done); When you have a minute and the parts follow 32 below | same | **adopted (MMR-727)**; departs from the mock's titled card, which the Quiet line rule excludes |
| Deliveries tab | a phase's live deliveries, after Work, its count beside the label; each a link card on the Card block's surface (12 top, 16 sides, 16 bottom), stacked 8 apart: the delivery's state mark and word as its page's status line leads with them, then the ID 13 mono `ink-dim`, 8 apart; the title `text-title` `ink-bright`, the time, and the member distribution bar, 8 apart; `line-bright` edge on hover | same | **adopted (MMR-727)**: was a "Live deliveries" microlabel over cards on `well-950` atop Work; the state mark and word **adopted (MMR-1129)**: the lifecycle and hold were two outlined chips under the title, in lowercase |

#### Task page

A task's tabs: Work, Details, Timeline, and
Artifacts, under the Record header in the page column. From 1024 Details is
no tab: its sections are the record margin's groups beside every tab (Record
header, Record margin; MMR-980). The State banner is in
`src/components/patterns/state-banner.tsx`, Facts in `facts.tsx`, and the
Thread's rows in `feed/thread.tsx`, on the Day fold's `thread` option. Other
pages reuse the State banner and the Thread. The seed page's Your call card
and outcome banner sit on the State banner's numbers, and its timeline hangs
on the Thread. A delivery page's hold banner is the State banner, titled with
the status line's word after its mark, with the attention edge under Stopped
alone, and its timeline hangs on the Thread. Under it, or in its place, a
State banner on the neutral edge names the staged tasks that need a check
until the delivery ends: "2 staged tasks need a check", one sentence, then
under a `line` hairline a Row group of doors to their pages, each the uncut
title over the ID and the chip's words, and no button (**adopted (MMR-1110)**,
`src/components/delivery-page.tsx`). The Brief tab's Refresh row (Pages) shows the
State banner when a brief run did not finish.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| State banner | on a task, Work's first block, 24 above the description, one at most for the task's state, the sent-back banner 12 under it, then the check banner 12 under that once the work has started, with an Unsent reply (Reply) above it while one is kept; on every page that shows it, the Card block's surface (`well-850`, 1px `line` edge, 10 radius, `shadow-card` in light), 12 top, 16 sides and bottom. Its head: the state's 10 mark, 8 to the title (15 / 22, 600, `ink-bright`), its age `text-meta` `ink-dim` at the right, on the line under the title where the two do not fit on one. Prose 14 / 23 ink, 8 below the head; a label over it ("Latest note") `text-meta` `ink-dim`, 12 below the head and 2 above its text. Facts 16 below the prose under a `line` hairline, the first fact 16 under it; a button 16 below them | same | **adopted (MMR-728)**; the age on the line under the title **adopted (MMR-1108)** (`src/components/patterns/state-banner.tsx`); the check banner under it **adopted (MMR-1110)** (`src/components/task-page.tsx`) |
| Banner states | Agent at work, only while a run is live (in progress with a session): the latest note, clamped to 3 whole lines with no fade, its links out of the tab order and its code blocks and tables clipped rather than scrolled, so nothing below the clamp takes focus (the Timeline holds the note whole), its age, Harness, Worker (its harness and session), and Branch as Details › Run labels them, then Open in T3, an outline with an `ink-faint` edge (on the card). Submitted for review: the summary written since the submit, its age, and the external ref as a link fact ("Pull request", "PR #653"); with no external ref, no facts. A hold: Blocked on you takes Blocked's red diamond, since a lifecycle state keeps its hue, and the card's edge in `attention` at 35%, which carries the ask, and holds the Reply under its reason (**adopted (MMR-959)**: the header's Unblock took no words); Blocked on others and Parked keep the neutral card with the state mark. A park with no reason has no banner. A task that needs answers: "Question" after the violet Needs you mark, on the same attention edge, over the note that asks it, whole, with its age, and _Answer…_ 16 below it, the walkthrough's door, an outline with an `ink-faint` edge (on the card); the Groom with agent card, where there is one, follows it. An ungroomed task's Groom with agent card takes the banner's place | same; from 1024, beside the record margin, Agent at work keeps its head and the latest note, its Harness, Worker, Branch and Open in T3 being the margin's Run group's, and Submitted for review leaves out a summary that only repeats the header's (compared with white space folded), keeping its head and the pull request | **adopted (MMR-728)**; from 1024 **adopted (MMR-980)**; Question **adopted (MMR-1126)** |
| Sent-back banner | the State banner on its neutral edge, with no state mark: it says what happened, and the state's own banner or the header's status line carries the state. It shows on the task page alone, never in a preview, a list, or a board, for as long as the task's lifecycle is in progress, and under a hold too. "Sent back" for a return, "Reopened" for a reopen, and how long ago at the right. Its prose is the reason, whole, as Markdown, as Question draws its note: a reviewer writes lists and code. With no reason it is the head alone. It never shares a card with the state's words: 12 under the state's banner and 12 above the check banner, or first where the state has none | same, from 1024 too: beside the record margin it does not change | **adopted (MMR-1177)** (`src/components/task-page.tsx`) |
| Check banner | the State banner on its neutral edge, with no state mark: an out-of-date check describes the record, and the task stays Ready and keeps its rank. It shows while Start is held and no state above has a banner, before any Groom with agent card. Its heading: "2 rules have changed" ("1 rule has changed"), "Edited since its check", or "Never checked against the rules"; "Checked 3d ago" at the right, but not on a task that was never checked. Its prose says that Start is held, until when, who does the check, and that the task's place in the queue stays the same; beside changed rules it names the task's text when that was edited too. Then a Row group of pressable doors, 16 below, between `line` hairlines: each rule's uncut title, and its detail parts, the change ("Reworded", "New", "Retired"), the ID, and what the rule is to the task. The rules the check named come first, those settled after it last. The button is 16 under them, an outline with an `ink-faint` edge: "None of these affect it…", "This doesn’t affect it…" for one, "It still fits the rules…" after an edit, and none on a task that was never checked. It wraps where large text leaves one line too short | same | **adopted (MMR-1108)** |
| Check banner, reading | the rows hold their place as line Skeletons, five at most, and the button is held. A failed read says "Couldn’t load what changed." over _Try again_, an outline. The rows and the sheet are one read, so the sheet opens with its words | same | **adopted (MMR-1108)** (`src/components/task-check.tsx`) |
| Held Start | a task never checked, or whose check is out of date, holds Start: the quiet disabled look (Color roles), `aria-disabled` and focusable, its description the reason ("Start is held: 2 rules have changed since this task was checked."). A press starts nothing and leads to the banner: it opens Work, scrolls to the banner, and gives it focus, ringed until focus moves on. Where another banner has the place, a Notice gives the reason. More's Start row, on a task that is not Ready, is disabled and says why under its name. Launch in T3 is never held, since the agent it reserves the task for makes the check | same | the held look **adopted (MMR-1108)**; where a press leads, the Notice, More's row and Launch in T3 **adopted (MMR-1108)** (`src/components/task-actions.tsx`, `src/components/task-page.tsx`, `src/lib/why-held.ts`) |
| Clearing the check | a Reason with `roomy`, "Clear this task to start?" ("to be accepted?" once it has started, "before the merge?" once it is staged, "to reopen?" on an abandoned one), its reason required and its commit the banner button's words. As it opens it reads the standing again, which gives the task's title and description, the commit held meanwhile, so the words on screen are the ones the check names. It lists what moved since the operator last saw it, in the changed words sheet if they have opened it under this check since the console loaded, else on the page: each rule whose change, version or words differ, with its changed words; each rule that left the list, by title, with "No longer changed"; each exception granted or ended since, by its rule's title, a granted one with its reason; and each edited text, in both layouts when only its layout changed. When something moves after that, nothing is sent: the dialog keeps the words, says so, and lists what moved, and the commit then names the new reading. After any other send that fails, the dialog reads the task again too, since the write may have landed. The commit takes no press in the first 500 ms after any reading is drawn, and never one that a held Enter repeats. If the task no longer waits for a check, or is done, the commit is held. Once it lands the banner goes and focus moves to the page, never to Start, so a held key starts nothing | same | clearing the check with a reason **adopted (MMR-1108)**; the dialog's words, its reads and the list of what moved **adopted (MMR-1108)** (`src/components/task-check.tsx`, `src/lib/task-standing.ts`) |
| Changed words sheet | the Content sheet to read (Sheets), "What changed", "Since this task was checked on 21 December", opened at the rule that was pressed; the key first, with only the marks in use and none for new rules alone. Each rule's item: its title, the change, the ID and what it applies to, then its words. A reworded rule marks both texts in one, then each other text that changed under its label, and shows both layouts under a note for one whose layout alone changed; a new one is whole and unmarked; a retired one is struck whole and names the rule that took over. Closing returns to the pressed row | same | **adopted (MMR-1108)**; the layout note **adopted (MMR-1108)** (`src/components/task-check.tsx`) |
| Check banner, after the start | on a task in progress, under review or staged that was never checked or has a changed rule, 12 below the sent-back banner where there is one, or else the state's own; an edit of its text alone leaves only the chip. On an abandoned task, for an edit too. The heading, rows, sheet and buttons are the check banner's. Its prose names what is held as this screen labels it: "Stage and Mark done are held until these are checked against the work." ("Stage and Approve" on a phone's review), "Reopen is held until…", or, once staged, "Nothing is held. The work is accepted, and this is a chance to check it before the merge." It says "An agent can do that", and nothing of the queue | same | **adopted (MMR-1110)** (`src/components/task-page.tsx`, `src/lib/task-standing.ts`) |
| Held Stage, Mark done and Reopen | what would be refused for want of a check is held as Start is, in the header, the inspector and More | same | **adopted (MMR-1110)** (`src/components/task-actions.tsx`) |
| Making an exception | "Make an exception…", a second outline after the clearing button, while a changed rule is in force. It opens a Reason with `roomy`, "Make an exception?", that reads, lists what moved, and answers a refusal as Clearing the check does. Under its prose, a checkbox row for each changed rule in force: the title, 15 / 22, wrapping, with its ID in 13 mono `ink-dim` under it and the 16 box on the first line. None is ticked, but a single rule on the page at the press is; one that a later reading brings never is. It opens on the first checkbox, or with a single rule on the reason. While some are unticked the prose adds that they are recorded as fitting. The commit is disabled until a rule is ticked and a reason is written; a refusal keeps both | same | **adopted (MMR-1110)** (`src/components/task-check.tsx`, `src/components/patterns/form-sheet.tsx`, `src/components/patterns/reason.tsx`) |
| Description (Work) | the task's description as `text-body` prose, 70ch at most; with none, "No description." in `text-body` ink | same | **adopted (MMR-728)** |
| Depends on, Blocks (Work) | a `line` hairline 24 under the description, then the Details section head 24 under it; 28 between the two sections. Each a relation row in its stacked form: the state mark centred in a 16 column, 8 to the title (`text-title`, 500, `ink-bright`, two lines at most on a phone), then 2 below it the ID in 13 mono and the status word, 8 apart around a "·", `text-meta` `ink-dim` with the word in `ink-bright` 600; at least 44 tall, a `line` hairline above | the title one line; at least 36 tall | **adopted (MMR-728)**: the Relation row's stacked form (Record header) |
| Details sections | Status (the status, size in words, priority in mono, grooming before the task starts as a plain value ("Groomed", "Not groomed", "Needs answers"), tags, other signals), Guidance (**adopted (MMR-1108)**: Checked, the last check's time, and Relies on, a count of rules that leaves out one the task departs from; hidden before the first check and in a project with no rules; then Exception for each that stands, the rule's title as a link fact and the reason 4 under it, **adopted (MMR-1110)** (`src/components/task-page.tsx`)), Record (the parent as a link fact, created, updated, completed with "Not yet" in `ink-dim`, target, external ref), each date in the timeline's voice ("Today, 14:52", "23 November, 09:14"; Today and Yesterday need no year, and any other date adds it when it is not this one) with the full zoned time as its title, and Run (harness, main session, worker, branch, host, scratchpads, then Open in T3 20 below, a `pageOutline`). Run shows whenever any run fact is set and hides for a task that never ran; an external ref alone is not a run. A done or abandoned task's run facts are its last run's, which the task read carries since done and abandon clear the live handles (MMR-945) | same; from 1024 the record margin's groups, each fact once: Status leaves out the status and grooming (the status line and the chip show them) and goes when nothing else is set; Record leaves out the external ref while the review banner shows it; Run's Open in T3 is 20 under its facts, and a long unbroken value (a branch, a worker) wraps inside the margin | **adopted (MMR-728)**; the margin **adopted (MMR-980)** |
| Link fact | a fact's value that is a link (a PR, the parent) is one target at least 44 tall and 44 wide, its whole wrapped value, pulled back above and below so the list keeps its 14 between rows; `accent-foreground`, underlined on hover; a link out of the console adds a 16 external arrow 4 after its words | at least 36 tall | **adopted (MMR-728)** |
| Timeline | the composer first (Composer, 44 tall: the box, then _Add note_ 8 after it, an outline with an `ink-dim` edge on the page that is the quiet disabled button while the box is empty, so it never makes a second solid beside the header's main action; the box's edge `ink-dim` in light), then 24 to a `line` hairline over the Day folds, newest day first, only the latest open, every row of a day shown. While the notes load, the creation and transitions already known show under a 48 skeleton | same | **adopted (MMR-728)** |
| Thread | a day's rows on one 1px `line-bright` line through the 16 dot column, from 14 below the list's top to 14 above its bottom; each row padded 6 above and below inside its own box, with no gap between rows, so one row's content sits 12 from the next; the list 4 under the fold's trigger and 12 above the next fold. A row that carries a state (a transition, a seed's move, a journal event that moves a state) draws the state's 10 mark centred in the column (State marks); a note draws a 7 hollow dot (a 1.5 `ink-dim` inset ring), and an event that moves no state a 7 `ink-dim` dot. Every mark and dot sits on a `well-900` ground 3 wider than itself on every side, a square for every shape, which hides the line behind it, so a ring, a dash, or a diamond reads clear of the line; this replaces the 3 `well-900` ring, which only a circle could take. Content starts 8 after the column, on the day label's edge | each row padded 5, so contents sit 10 apart | **adopted (MMR-728)**; the 10 state mark and the square ground **adopted (MMR-940)**: every dot was 7, ringed 3 in `well-900` |
| Event row | not a link: the event (14 / 20, its lead 500 `ink-bright`, its detail `ink-dim` with handles in 13 mono), the time 13 mono `ink-dim` at the right, held to the first line when the event wraps. Inside the row's padding the event box adds 1 above and below its words. A line of the words takes 20, or 21 when it carries a 13 mono detail, ID, or handle, and the time on the first line's baseline makes a one-line event's line 21 either way. So a one-line event is 35 tall (21 + 1 + 1 + 6 + 6); a two-line event is 54, 55, or 56 as none, one, or both of its lines carry mono; and each further line adds 20, or 21 with mono. Not being a link, it takes no 44 / 36 target height | a one-line event 33 tall and a two-line one 52, 53, or 54 as none, one, or both lines carry mono, with the row's 5 above and below | **adopted (MMR-728)** |
| Note card | the Card block's surface, 10 top, 16 sides, 14 bottom; its head "Note" and the time, 13 / 20 `ink-dim`, 6 above the body; the body the note's prose in `text-body`, 70ch at most | same | **adopted (MMR-728)** |
| Long note | clamped to 12 whole lines, the clamp ending at the bottom of the twelfth line box; a fade over that last line only; then _Show all N lines_ (N its rendered text lines); a note of 12 lines or fewer shows whole, however its blocks are spaced, unless a block with no text (a rule) reaches past the room those 12 lines take; the Show N more text button flush with the note's text, pulled back below so its 44 target adds no height; focus reaching a link below the clamp opens the note; _Show less_ once open | its target 36 | **adopted (MMR-728)**: the one clamp that fades; the header summary and the Agent at work note clamp to three lines with no fade |
| Artifacts | the Day folds, newest day first, only the latest open, every row of a day shown; each the Artifact row, its second line the kind alone, since every one is on this record; a kind-less artifact shows its title alone | same | **adopted (MMR-728)** |

#### Seed page

A seed's page (MMR-814) is the record header over Work, Details, and
Timeline in the page column, in `src/routes/seed.tsx`; from 1024 Details is
the record margin's one group beside Work and Timeline (MMR-980). Its triage verbs sit
in the Your call card at the top of Work, in `src/components/seed-call.tsx`
on the state banner, rather than in the header.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Trail | the project, then Seeds (the project's Seeds list) | same; none from 1024, where the sidebar names the project and marks Seeds | **adopted (MMR-814)**; none from 1024 **adopted (MMR-980)** |
| Status line | the lane's 10 state mark and word (Untriaged, Ready to resolve, Promoted, Parked, Rejected, Resolved), the hairline, "Seed", the ID | same | **adopted (MMR-814)**: was the ID first, then the type |
| Chip row | the kind chip (mono); "From `KEY`" in the same pill, its key in mono, when another board filed the seed | same | **adopted (MMR-814)** |
| Actions | More alone: Edit while the seed is live, then Copy link | same | **adopted (MMR-814)** |
| Your call card | Work's first block while the seed waits on a decision, on the State banner's numbers: the lane's 10 state mark, "Your call", "Filed 2d ago" at the right; one sentence of prose; then the lane's verbs 16 below it, 12 apart and wrapping, each 44 tall: the first the solid `action`, the rest outlines with an `ink-faint` edge (on the card). Untriaged: Promote, Reject…, Park…. Promoted: Promote, Reject…. Parked: Unpark, Promote. Ready to resolve: Resolve…, Promote, the card in the attention tone (its violet solid mark, Ready to resolve, and its edge in `attention` at 35%) | the verbs 36 tall | **adopted (MMR-814)**: the one page whose verbs sit in a Work card rather than the header |
| Outcome banner | the card's place once the seed settles: the lane's state mark and word, the date in the timeline's voice at the right, the reason from the seed's history as its prose; when it spawned tasks, a "Became" fact under the hairline ("6 tasks, all done", "1 task, abandoned") with each task's ID in mono `accent-foreground` below, each a 44 × 44 target, 12 apart. A park with a reason shows it titled Parked, with the parked verbs under it; a park with none shows the Your call card | each ID 36 tall | **adopted (MMR-814)** |
| Work | the card, then the description at reading width ("No description." with none), then a `line` hairline 24 under it and _What came of it_, a Details section head with its count, over stacked relation rows: the spawned tasks, then the tasks on any board that name the seed upstream, each of those ending its ID line on "waits on it", or "named it upstream" once it settles. With none, "Nothing yet. No task has been promoted from this seed, and none waits on it." once the upstream read answers | same | **adopted (MMR-814)** |
| Details | Facts: Kind (in words), Requested by ("You", or the requester's key in mono and its title, a link fact), Project (a link fact), Filed, Updated, each date in the timeline's voice | same; from 1024 no tab: one margin group, _Details_, in the Facts margin option beside Work and Timeline, without Project | **adopted (MMR-814)**; the margin **adopted (MMR-980)** |
| Timeline | the Day folds on the thread, newest day first, only the latest open: Filed, then each lane change with its reason after an em dash in `ink-dim`, a promotion with the task it became in 13 mono `ink-dim`; no composer. Its count is the rows | same | **adopted (MMR-814)** |
| Edit | More › Edit opens the Form sheet "Edit seed": Title, Kind (a Segmented Control: Idea, Bug, Feature), Description (optional, Write and Preview); Save sends only what changed, with what those fields held when the sheet opened. When one of them has changed elsewhere since, the Engine refuses the whole save: its refusal toasts, naming the changed fields, and the sheet stays open on the draft. The desktop Seeds inspector's Edit is the same sheet | same | **adopted (MMR-814)**: was the inline form in the page body; the guard **adopted (MMR-990)**: a save made over a cached or since-replaced description overwrote the newer text |
| Sidebar | the project keeps the ring, since a seed has no container | same | **adopted (MMR-814)** |

#### Guidance list and rule page

**Adopted (MMR-1106).** The list is in `src/routes/guidance.tsx` and a rule's
page in `src/routes/guidance-rule.tsx`. A rule and a change are records with
pages of their own, so a row leads there and there is no inspector.

| Part | Below 1024 | From 1024 | Mark |
| --- | --- | --- | --- |
| Main action | _Propose a rule_ at the count line's right (Count-line action) | the view heading's solid action, as desktop Seeds' File a seed | **adopted (MMR-1106)** |
| Count line | "12 rules in force. 1 change waits on you."; "3 of 12 rules in force" while a search or Filter narrows it | same | **adopted (MMR-1106)** |
| Changes | above In force, the ones that wait on you first: Card grid cards with the state's mark and word, the ID, and when it came to stand there ("Checked 14:20"); the title; a 13 / 20 line that names each rule and what the change does to it, a rule's title in `ink-bright` 500; then _Open the change_, a 44 outline. A change that waits on you takes the `attention` edge at 35% | the button 36 | **adopted (MMR-1106)** |
| In force | feed cards: the ID and the day it settled, the title, then its kind and what it applies to | one framed table: ID, Rule, Kind, Applies to, Settled, in 80, the title, 84, at least 128 or 20%, and 112, 12 apart with 16 insets. A title is never cut, so a row grows from its least 52; Applies to ends in an ellipsis. The title is the row's one link, stretched over it. Below 40rem of list a row stacks: the ID and Settled, the title, the kind and Applies to | **adopted (MMR-1106)** |
| Search and Filter | reach the rules in force alone, so the changes and the Retired fold step aside while either is on. Filter holds Kind (pills) and Tag (one, or Any) | same | **adopted (MMR-1106)** |
| Retired | a closed fold after the list, its titles `ink-dim`; Back restores it, the scroll and the row | same | **adopted (MMR-1106)** |
| Rule header | the trail (project, Guidance), the state, the kind, the ID and its version in force; _Edit wording_, or _Edit the draft_ while an open change holds one, an outline with the pencil glyph; then More: _Retire this rule…_ and Copy link | no trail | **adopted (MMR-1106)** |
| Wording | the State banner of the change that holds the rule, in that change's tone, then the wording in force at reading size. A proposed rule shows its proposed wording. A retired rule shows none: its banner says why, and what took over | same | **adopted (MMR-1106)** |
| History | the version in force first, on a card with why it changed; then each past version on the recessed card, its words `ink-dim`, with the days it held; then the rules it took over from. Past wording shows nowhere else on a rule | same | **adopted (MMR-1106)** |
| Details | a tab: Applies to, Why it exists, Came from, Record | the record margin beside both tabs | **adopted (MMR-1106)** |

#### Guidance change page

A guidance change's page is the record header over Wording, Check, and Work
that follows, in `src/routes/guidance-change.tsx`. The page is for reading,
answering, and linking; a change is approved only in its walkthrough. The
card at the top of Wording is the State banner, and each view has one solid
button at most: the header's, or the card's when the card asks for something.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Trail | the project, then Guidance | same; none from 1024, where the sidebar names both | **adopted (MMR-1106)** |
| Actions | _Review both rules_ (_Review the rule_, _Review all three rules_) while it is your call, and _Send for a new check_ once an edit moved it past its check with no gap to answer; then More: Edit the wording, Send with settings while the message shows, Copy link, and Decline this change behind the red hairline while it is open | same | **adopted (MMR-1106)** |
| State card | what the state asks: the message to the agent (Needs a check, You sent it back), who has the check, the gaps to answer or the late edit in the warning tone, Checked with a text button to the check, or how it closed with its reason. The message box is at most 600 wide, and its buttons sit 16 under it | same | **adopted (MMR-1106)** |
| A check with no answer | from an hour after it started, "No answer yet", how long an agent has had it, and _Send to another agent_, an outline while a gap is open, whose card has the solid button | same | **adopted (MMR-1106)** |
| A reworded rule | its title 16 / 24 600 `ink-bright`, 2 to its ID and Applies to in the meta voice, 12 to two cards 12 apart, the wording in force first; 32 between rules. Each card is the Card block's surface, 12 top, 16 sides and bottom, headed 13 / 20 600 `ink-dim` | the cards side by side, 16 apart and equally tall | **adopted (MMR-1106)** |
| A rule added or retired | one full-width card headed by what approving does, its text at most 70ch; a retired rule's wording is struck through | same | **adopted (MMR-1106)** |
| Show all of it | a text button under the rules, 14 / 20 500 `accent-foreground`, underlined, its hit area 44 tall; it turns into _Show only what changed_ | its hit area 36 tall | **adopted (MMR-1106)** |
| Gaps to answer | one card in the warning tone over the check's cases. With one gap, its words, then its answers in a row. With more, the edit button and its help lead, and each gap follows under a `line` hairline, 16 above and below, with its own answers | same | **adopted (MMR-1106)** |
| A case | a row between `line` hairlines: its mark in a 16 column, the case 16 / 22 500 `ink-bright`, and under it the words _As intended_ or _Not as intended_ with how it was read | same | **adopted (MMR-1106)** |
| Earlier checks | a fold headed 16 / 24 600 `ink-bright`, its count, then its chevron; closed until opened. Each check's time and gaps, 24 apart, a gap behind a 2px `line-bright` rule | its trigger 36 tall | **adopted (MMR-1106)** |
| Work that follows | relation rows in the stacked form, each with a quiet More that unlinks it, then _Link a task or seed_ 20 under them | same | **adopted (MMR-1106)** |

A state that changes while the page is open is announced politely and moves no
focus. A gap answered hands focus to the card, and the last one to the tab's
heading.

#### Artifact page

An artifact's page (MMR-815) is a reading surface under the Record header in
the page column, in `src/routes/artifact.tsx`: Content, Attached to, and
Details. From 1024 it is one reading page beside a margin instead (MMR-979),
on the record margin in `src/components/patterns/record-margin.tsx`. The host
record's Artifacts tab lists its other artifacts.

| Part | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Trail | the project, then the containers down to the nearest record holding every attached record (`sharedPathOf`); one attached record ends it, several end at the deepest container they share, none leave the project alone | same; none from 1024, where the sidebar rings the container that ends it | **adopted (MMR-815)**; none from 1024 **adopted (MMR-980)** |
| Status line | the snowflake 12 in `ink-dim` and "Frozen" as a status word, the hairline, "Artifact", the ID | same | **adopted (MMR-815)** |
| Chip row | the kind as a word in sans ("Spec", "Session summary"); none for an artifact with no kind | same | **adopted (MMR-815)** |
| Actions | More alone: Copy link, then Download .md | same | **adopted (MMR-815)** |
| Content (default) | the markdown body, 70ch at most; its headings step down so none competes with the record title: a `#` or `##` heading 16 / 24 600, a `###` 15 / 22 600 (`MarkdownBody`'s `phoneHeadingSteps`); the first block flush with the panel's top. With no body, "No content." in `text-body` ink | the headings keep the body's ladder (`#` 1.2em 700, `##` 1.1em 600, `###` 1em 600) | **adopted (MMR-815)** |
| Attached to | its count beside the label; each attached record a stacked relation row (Task page, Depends on), in ID number order, no hairline above the first; a record the tree cannot place by its ID alone. Hidden when the artifact is attached to nothing | same | **adopted (MMR-815)** |
| Details | Facts: Kind (when it has one), Project (a link fact), Frozen (in the timeline's voice, "26 November, 17:19", as the Task page's Record dates), Tags (the kind's tag left out, each a sans chip; none, no row) | same | **adopted (MMR-815)** |
| Sidebar | the container ending the trail takes the ring, as a task's page rings its container (a task ending it rings the container that holds it); with no attachment, the project | same | **adopted (MMR-815)** |
| From 1024 | the tabs above | one reading page, no tabs: a `line` hairline 24 under the header, then 24 under it the record margin (`RecordMargin`, the Brief tab's grid): the body at most 600 (440 at 1024, 572 at 1280 and up, inside the record column), the 240 margin 48 right of it behind a `line` rule, 16 inside it. The body is Reading prose (Type) in `MarkdownBody`'s `reading` size and its code treatments; a table takes its content's width, each cell wrapping past 320, and scrolls sideways inside the measure, as a fenced block's long line does; with no body, "No content." at 16 / 25 `ink`. A `?tab=` shows the same page | **adopted (MMR-979)**: the tabs hid Attached to and Details, and the body read at 70ch of the 13.5 scale |
| Margin groups, from 1024 | — | each group's head 13 / 20, 600, `ink-dim`, its count 8 after it at 400, 8 above its content; a group after another 20 below a `line` hairline 20 below the one above. _Attached to_ (hidden with no attachment): the Relation row's margin option, in ID number order, four, then "N more records" (`ShowMoreButton`, `expanded`; "Show less" while open), its words 24 in on the rows' titles, a 36 target, kept in view as it moves. _Details_: the Facts margin option, Kind (when it has one), Frozen, Tags (sans chips; none, no row); the sidebar names the project, so Project is not repeated | **adopted (MMR-979)** |
| Actions, from 1024 | — | Download .md as the page outline (`pageOutline`, `header` size, 36 tall), the 16 download glyph 6 before its words, 12 before More, which then holds Copy link alone; with no stored body, More alone | **adopted (MMR-979)** |

## Sizes

| Control | Phone (< 768) | Desktop (≥ 768) | Mark |
| --- | --- | --- | --- |
| Input, Select trigger, Combobox | 44 tall | 44 tall | existing for Input (`h-11`); **adopted (MMR-743)** for Select (`min-h-9`, 36) so a form's controls share one height |
| Segmented track | 50: a 3px inset (the 1px edge, then 2 clear) leaves each segment a 44 tap target; segments share the width, or with `fit` each is sized to its label and at least 44 wide, a label wrapping to two lines rather than clipping, and the track onto more rows when the labels still overrun it | 44, segments 38, full field width, segments share it, so every control in a form ends on one right edge | **adopted (MMR-743)**: today about 28 |
| Textarea | 3 lines: 88 (22 × 3 + 22 padding); grows by line | same | existing line height; height **adopted (MMR-743)** |
| Textarea `grow` (Composer, Walkthrough note, Reply) | 1 line: 44; grows to 4 lines, 110 (22 × 4 + 22), then scrolls. Both are border-box heights: the 22 is 20 of padding and the 1px top and bottom borders, so `clientHeight` reads 108 at the cap | same | **adopted (MMR-744)**: `max-h-[calc(6.75rem+2px)]`, so four lines show at any text size |
| Textarea `grow` in a form (`FormGrowTextArea`) | a task's Summary: 1 line, 44, growing to 3 lines, 88, then scrolling; with no line cap (the Description editor, `FormProseEditor`, which composes it), it starts at 3 lines, 88, and grows with its text, never scrolling inside itself | same | **adopted (MMR-731)** |
| Joined tabs (`TabsList joined`: Write and Preview on the Description editor) | a row on the editor's top edge: the control's 1px `ink-faint` edge on three sides, 6 top radius, `well-850`, 4 inside its sides, no hairline of its own; each tab 44 tall, its label 12 inside each side, 14 / 20 500 `ink-dim`, selected 600 `ink-bright` over a 2px `accent` underline. The editor under it has square top corners. The second tab reads Preview unless the form names it, as a rule's Wording names it _What changed_ (**adopted (MMR-1106)**). Preview takes the editor's place: `well-850`, a 1px `line-bright` edge (`state-red` while the field is invalid), square top corners, 12 top and bottom, 16 sides, the prose `text-body`, at least 88 tall | each tab 36 tall | **adopted (MMR-731)** |
| Token Input field (`FormTokenInput`, a form's tags) | the text field's edge and ground; chips 32 tall, full radius, `well-800` with a 1px `line-bright` inset ring, 12 left padding, 14 / 20 `ink-bright`; each chip's remove a 32 square with a 14 glyph in `ink-dim`, taking a 44 tap area; rows at least 44 apart (45 in Chromium, where the chip's middle alignment adds a pixel), so wrapped rows' tap areas never overlap, which makes the field about 47 tall with one row of chips | rows 38 apart, the field 44 with one row; the remove its 32 square | **adopted (MMR-731)** |
| Segmented segment text | 14 / 20, 500, `text-label`, sentence case (a provider's values keep their own case) | same | **adopted (MMR-743)**: today the 10.5px uppercase microlabel |
| Choice row (radio, checkbox, switch) | 44 min | 36 min | 44 existing for Switch rows; 36 **adopted (MMR-743)** |
| Pill choice (a filter sheet's radio or checkbox pill) | a 36 pill, at least 36 wide, in a 44 tap area that reaches 4 past each side | the 36 pill alone | **adopted (MMR-724)**; the tap area's sides **adopted (MMR-725)** |
| Radio and checkbox box | 16 | 16 | existing (`size-4`) |
| Switch | 40 × 24 | 40 × 24 | existing |
| A switch alone in a table cell (Settings › Notifications, Every device) | the 40 × 24 switch in a 44 × 44 target centred on it, so neighbouring targets never touch; its name is its row and its column ("Briefs: Badge") | same | **adopted (MMR-1128)** |
| A switch while it saves | shows the new position at full strength and holds it (`readOnly`), so it keeps keyboard focus; the Brief tab's switch is disabled instead | same | **adopted (MMR-1128)** |
| Footer button | at least 44 (a label too long for a full row wraps), full width for the commit | at least 44, content width, 20 side padding, the height of the controls above it | **adopted (MMR-743)**: ActionButton `sm` renders about 28 tall in 12px |
| Commit while the form cannot be sent | `disabled` until the required fields hold a value. Drawn as the quiet disabled button under Color roles, never faded | same | `disabled` condition existing; the look **adopted (MMR-743)** (today `disabled:opacity-40`) |
| Close, Dismiss, and icon buttons | 44 hit area, 20 glyph | 36 hit area, 18 glyph. A record header's More is an icon button on the page surface's outline (Record header, More) | **adopted (MMR-743)**; More **adopted (MMR-812)**; Dismiss **adopted (MMR-1124)** |
| Menu row in a Sheet | 44 | 36 | 44 existing; 36 **adopted (MMR-743)** for 15px rows (Select item is `min-h-8`, 32, in 13px) |
| Menu row in the anchored Action menu (a record's More, the top bar's More, a browser's menu in Settings › Notifications) | (a phone gets the Action menu's Sheet, 44 rows) | 36 min, its label 15 / 22; the menu at least 240 wide, 4 inset. As a Select's menu, it opens below its trigger, flips above when only above has the room, and otherwise caps its height at the room below and scrolls, that room ending above the home indicator (a phone held sideways) | **adopted (MMR-933)**: rows were 28 in 12px and the menu 144 wide (`min-w-36`), and six rows opened at 141 on a phone held sideways ran into the home indicator's band, neither flipping nor capping |
| Toast action (Undo) | 44 tall, 64 wide at least | 36 | **adopted (MMR-743)** |
| A Notice banner's action (_Refresh now_) | drawn 28 tall (`sm`); its hit area 44 tall, running 8 into the banner's padding above and below, so the strip keeps its height | 28, no hit area past it | **adopted (MMR-947)**: it took a 94 × 28 tap on a phone |
| Sidebar's Jump to | 44 tall in the drawer, which holds it to 1023 as it does the drawer rows | from `lg` (1024), beside the page: 36 tall | **adopted (MMR-729)** |
| Sidebar's Home, Inbox, and Needs you rows | 44 tall in the drawer, which holds it to 1023 | from `lg` (1024), beside the page: 36 tall | **adopted (MMR-869)** |
| A brief's strip count | a 20 line link; its hit area 44 tall | 36 tall | **adopted (MMR-868)** |
| A standalone link in rendered prose (the whole of its paragraph, list item, or table cell, or a reason that is only a URL) | padded above and below its line to 44 tall, and at least 44 wide; its block grows to hold it, so adjacent targets never overlap, and a long one wraps inside its box. A link inside a sentence keeps its inline text box | its text box | **adopted (MMR-1007)**: it kept its text box, about 18 tall |
| A Settings sub-page's "← Settings" | a 16 line link; its hit area 44 tall, running 14 into the column's padding above and the gap below | 16, no hit area past it (to 1023; from `lg` the sidebar holds Settings and the link is gone) | **adopted (MMR-912)**: it took a 56 × 16 tap |
| Settings › Devices' _Enter a code_ | 44 tall | 32 | **adopted (MMR-912)**: it was 32 on a phone |
| Settings › Access grants' _New grant_ and _Revoke_ | 44 tall | 32 | **adopted (MMR-1131)** |
| The chevron of a picker that opens on a press (`openOnPress`) | 44 square, at the box's right edge | 36 square, 4 in from it | **adopted (MMR-1131)** |
| The list of a picker that opens on a press | at most 255 tall, so a longer list ends partway through a row and shows it goes on: five and a half rows | six and a half rows | **adopted (MMR-1131)** |
| A brief's citation row | 44 min, a row under the piece | 52 with a one-line title, in the margin | **adopted (MMR-868)** |
| Paged reader's Previous and Next | 44 square | (a phone's reader only) | **adopted (MMR-868)** |
| A brief piece's action button | 44 tall, as wide as the bar between Previous and Next | 36 tall | **adopted (MMR-870)** |
| A piece action's Reconnect T3 and Try again | a 20 line text button; its hit area 44 tall | 36 tall | **adopted (MMR-870)** |
| Sidebar drawer row (the switcher, a Needs you row, a container row, the finished fold, a project, See all, a Settings page) | 44 min. The drawer holds it to 1023, below `lg`, past the phone's 768 | from `lg` (1024), beside the page: the switcher 36; a Needs you row, a container row, the finished fold, a project, and See all 32; a Settings page 32 | **adopted (MMR-716)**; the Needs you rows **adopted (MMR-804)**; the container rows and the fold **adopted (MMR-730)** at 32: the outline's rows were 25 and its fold 24. The finished initiative's 44 disclosure and its 12 chevron (seed MMR-s112) retired with MMR-730 |

Every tap target on a phone is at least 44 × 44, including a link inside help
text's row and the close glyph. One exception, as WCAG 2.5.8 exempts inline
targets: a link inside a sentence of rendered prose keeps its inline text
box, about 20 tall and as wide as its words. A link that is the whole of its
paragraph, list item, or table cell is not inline, and the 44 rule covers
it. Rendered prose is a Markdown body (a description, a direction, a note,
the reason a task was sent back, an artifact's body) and a reason whose bare URLs draw as links
(`LinkifiedText`: a hold's reason on a task's or a delivery's State banner,
a task blocked on you in its preview, a transition's reason on a timeline, the
focus queue's Blocked on you). Every
other tap target keeps the 44 rule.

## Radii, borders, hairlines

| Thing | Value | Mark |
| --- | --- | --- |
| Input, Textarea, Select trigger, segment | 6 (`rounded-md`) | existing |
| Button, Segmented track, Dialog | 8 (`rounded-lg`) | existing |
| Bottom sheet top corners (content size) | 12 (`rounded-t-xl`) | existing; a form sheet on a phone is full screen and square |
| Switch, grip, pill | full | existing |
| Card | 10 | existing (`Card`) |
| Chart bar, top corners | 3 | **adopted (MMR-719)** |
| Structure line (section rule, header and footer edges, panel edge; the preview panel's desktop edge is its own, under Feed blocks) | 1px `line` | existing |
| Control edge | 1px `ink-faint`, `ink-dim` on hover, `state-red` when invalid (hovered or not), `accent` on focus. Focus wins over invalid: a focused invalid field draws the `accent` ring below, its error line still red, and its edge is `state-red` again when focus leaves | **adopted (MMR-743)** `ink-faint` (today `line-bright`, 1.4:1); invalid existing (`TEXT_FIELD_CLASS`); focus over invalid **adopted (MMR-1044)** |
| Focus on a field (Input, Textarea, Select trigger, Combobox) | the edge itself turns `accent` and a 1px `accent` outline at offset 0 joins it: one 2px ring at the control's edge, never a frame inside a frame. 8.9:1 dark, 4.4:1 light on `well-850` | existing border turn (`focus-visible:border-accent`); the joined outline **adopted (MMR-743)** |
| Focus on a segment | 2px `accent` outline at offset −2, inset inside the segment; while focused it replaces the selection ring (the wash stays). 8.4:1 dark, 3.6:1 light on the `well-950` wash | **adopted (MMR-743)**: today the button ring, 2px out, which collides with the track |
| Focus on a button, checkbox, or the close | 2px `accent` outline, 2px offset | existing (`actionButtonVariants`) |
| Focus on a row of the phone Action sheet, and on a list's heading where focus lands (Focus and motion): the project drawer's Needs you head, Settings › Access grants' title, a Settings group's | a button's ring, 2px `accent` at 2px offset, on `:focus-visible` only; a heading's at 4 radius | **adopted (MMR-1167)**: both drew it at offset 0 |
| A menu over a sheet | `well-800`, 1px `ink-faint` edge, `shadow-menu` in light, 8 radius, 4 inset | **adopted (MMR-743)**: `SelectContent` is `well-850` with `line-bright`, which vanishes over a `well-850` sheet |
| Every other floating menu (the anchored Action menu, such as a record's More; a Popover; a Combobox's list) | the same 1px `ink-faint` edge and 8 radius in both themes, `shadow-menu` in light and no shadow in dark; each keeps its own fill and inset. A phone takes the Action menu sheet in place of the anchored menu | **adopted (MMR-939)**: the Action menu had a 6 radius and a `line-bright` edge, and the Popover and Combobox a `line-bright` edge, about 1.4:1, which without a dark shadow fused a menu into the card under it |
| A Select's menu, desktop | opens 8 below the trigger, which clears the trigger's 1px focus ring by 7; at least the trigger's width. It either covers every block below it whole (a field, a hairline, a heading) or ends at least 12 above the next one; if neither fits, it flips above or caps its height and scrolls. Groups are set off by their heading (12 above it after the first group), not by a rule | **adopted (MMR-743)** |
| A Select's menu, phone | a bottom list: a content-sized bottom sheet over the overlay scrim (70% `well-950` with its 2px blur), `well-850`, 12 top corners, a decorative `ink-faint` grip, the field's label as a 16/600 heading, 44 rows with text at the 20 gutter, a tick on the chosen row and no highlight on it when a tap opens the list (the highlight is the keyboard's), and the home-indicator inset below the last row. Its top edge is a 1px `sheet-seam` seam, 3:1 or better against the rendered scrim in both themes, the token the preview panel's bottom sheet uses (the seam must meet 3:1 against the rendered scrim); in light it also casts a shadow upward (`0 -12px 32px`, `#222039` at 14%) so the sheet separates from a light scrim. Its height is at most `100dvh - env(safe-area-inset-top) - 64`, so the scrim stays visible and tappable above it; a longer list scrolls inside, under its pinned grip and heading, with the home-indicator inset kept below the last row | **adopted (MMR-743)**: a popover on a phone lands over the next fields and cuts them; the seam token **adopted (MMR-720)**, as the `ink-faint` seam it replaces is under 3:1 in light |

Hairlines divide groups; they never box a single field. A group is never a
card inside a sheet.

## Layout widths

| Surface | Width | Mark |
| --- | --- | --- |
| Dialog | `min(92vw, 380px)`; `wide` `min(92vw, 560px)`; `full` the whole viewport | existing (`dialog.tsx`) |
| Sheet, content | bottom sheet below 768; 440 right panel from 768 | existing (`drawer.tsx`) |
| Sheet, form | full screen below 768; 640 right panel from 768, so 576 of field width | existing (`drawer.tsx`) |
| Preview panel | content-sized bottom sheet below 768; 520 drawer from 768, under the top bar | **adopted (MMR-873)**: was a 440 panel (MMR-720) |
| Breakpoint where a sheet becomes a panel | 768 (`md`) | existing (`DRAWER_DESKTOP_QUERY`) |
| Navigation drawer | 300, at most 88vw, full height, from the left, below 1024 (`lg`); the sidebar's `well-950` with 12 padding, not the Sheet's `well-850` panel | **adopted (MMR-799)** (`NavigationDrawer`) |
| Content column | 900 max, centred, except desktop Tasks from 768 and desktop Seeds and Artifacts from 1024, which fill the page (see Page column under Pages). Single-purpose pages use 560–720 | **adopted (MMR-729)** (`PAGE_COLUMN` in `lib/page-column.ts`); the Tasks working width **adopted (MMR-969)** |
| Prose measure | about 70ch, a target rather than a hard limit; 440px for all prose in a form | existing practice (walkthrough uses 62ch); the form measure **adopted (MMR-743)** |

### The frame's side insets

The console is laid out under a notched phone's notch and home indicator
(`viewport-fit=cover`), so the frame takes the safe-area insets once, where
its surfaces meet the screen's edges (**adopted (MMR-947)**). Landscape on a
phone is supported: held sideways, a notched phone reports both side insets,
the notch side's and the same figure mirrored on the other side. About 47 to
59 is the range expected from Apple's published safe areas; it has not yet
been checked on a device.

- **Grounds and hairlines run to the edge; content starts past the inset.** A
  bar or panel that meets a screen edge keeps its fill and its hairline there
  and adds that side's inset to its side padding, so no control or line of
  text sits under the notch: the shell's top bar, version footer, and Notice
  banners, a sheet's header, body, and footer, the preview panel, the
  Walkthrough, the Navigation drawer, and the Notice. The routed page sits on
  the page ground, which already fills the inset, so it takes the insets as
  padding around it, through `frame-page-x`, which also records them for the
  `frame-bleed-*` utilities. The `frame-px-*`, `frame-pl-*`, `frame-pr-*`,
  `frame-left-*`, and `frame-right-*` utilities in `styles.css` are the
  spacing scale plus the inset.
- **An in-page band that runs edge to edge cancels the page's insets.** The
  Offline banner, a list group's heading band, whose hairline shows while it
  pins, and the Needs you page's Work through bar keep their grounds and
  hairlines at the screen's edges and their
  text past the inset once: `frame-bleed-mx-*` pulls a band out by the spacing
  scale plus the page's inset, and `frame-bleed-px-*` puts the same back as
  padding. The scroller that holds such a band bleeds too (the record column),
  since a scroller clips what passes its edges. A popup opened from a page
  takes none of the page's insets.
- **A surface away from an edge takes no inset on that side.** A drawer from
  the right takes the right inset only; the Navigation drawer from the left
  takes the left only; a Walkthrough body beside its rail takes the right
  only (`away-from-left-edge`, `away-from-right-edge`).
- **A bar on the screen's bottom edge clears the home indicator.** The
  version footer, a sheet's footer, the preview panel's footer, and the
  Walkthrough's reply bar add the bottom inset under their content at every
  width, so a phone held sideways, whose 21 or so the desktop layout meets,
  keeps their text and buttons above it as an upright phone does. The
  version footer takes the inset or its own 4, whichever is more. An
  anchored menu opening downward caps its height above it (Sizes).
- **Upright, nothing moves.** A phone held upright reports no side inset, so
  every side reads as its number in these tables.

## The Form sheet, assembled

```
phone, full screen                      desktop, 640 panel
┌──────────────────────────────┐        ┌──────────────────────────────────────┐
│ safe area                    │        │                                      │
│ Title                    [×] │ 20/20  │ Title                            [×] │ 28 / 20
│ context line (edit only)     │        │ context line (edit only)             │
├──────────────────────────────┤ line   ├──────────────────────────────────────┤
│ 24                           │        │ 32                                   │
│ Label                        │        │ Label                                │
│ 8                            │        │ 8                                    │
│ [ control             44 ]   │        │ [ control                       44 ] │
│ 8                            │        │ 8                                    │
│ help, 13px ink-dim           │        │ help                                 │
│ 24                           │        │ 24                                   │
│ next field …                 │        │ next field …                         │
│ 32 ─── line ─── 24           │        │ 32 ─── line ─── 24                   │
│ Group heading 16/600         │        │ Group heading                        │
│ 20 …                         │        │ 20 …                                 │
│ 32                           │        │ 40                                   │
├──────────────────────────────┤ line   ├──────────────────────────────────────┤
│ footer note, if any          │ 12     │ footer note       [Cancel] [Commit]  │ 16, 44 tall
│ 8                            │        │                                      │
│ [        Commit         44 ] │        │                                      │
└──────────────────────────────┘        └──────────────────────────────────────┘
 20 sides                                 32 sides
```

- The header holds the title, and a context line only when the form acts on
  an existing record.
- On a phone the close is in the top bar and the commit is full width in the
  bottom bar; there is no Cancel. On desktop the footer is Cancel then the
  commit, right-aligned, in that DOM order.
- **Read before answering** (**adopted (MMR-1211)**). The Form sheet's
  `reading` option puts focus on the title by default so the first field
  cannot scroll the terms out of view. A stale answer puts focus on the
  banner explaining what changed. The footer note has its own row at every
  width. When there is no answer to send, the footer has a single outline
  Done button. It closes the sheet without writing anything.
- **Reading at large text** (**adopted (MMR-1212)**). A pinned reading
  footer shows the scroll cue while content continues below it. Its note
  keeps the form's 440px measure at default text size. Desktop buttons fit
  their labels when they share a row and fill the row when stacked. Close
  stays at most 44px across in both scroll modes so the title keeps its
  space. A State banner title uses `text-wrap: pretty`.
- **Facts in a reading sheet** (**adopted (MMR-1212)**). The `sheet`
  layout uses `FactRow`. At default size the label takes 104px, followed
  by a 16px gap. When less than 120px remains for the value, it goes under
  the label with a 2px gap. Those measures scale with text. Rows sit 24px
  apart at phone spacing and 14px apart at desktop spacing.
- **A second commit** (**adopted (MMR-819)**). A form that creates may offer
  a second way to commit that also opens what it made (New task's Create &
  open). It is an outline button just before the commit and waits and holds
  with it: on desktop Cancel, the second commit, then the commit, with Cancel
  on a row above the two where large text leaves one row too short; on a phone
  the two share the bottom bar, each half its width, or stack in that order
  where large text leaves one row too short for both. A form that files several
  in a row (Create another, a checkbox row at the end of the body) keeps the
  sheet open after the commit and clears the draft for the next. New task
  keeps the selected Type and Parent. The second commit still closes the sheet.
- **A result step** (**adopted (MMR-1131)**). A form whose commit makes
  something that can be shown only once (New grant's token) turns, in the same
  sheet, to a step that shows it: its own title and context line, its own body,
  and one footer button, Done, an outline full width on a phone. While it
  shows, only Done and Close in the sheet leave it. Escape, a press outside, a
  swipe, and Android's back do nothing, since they would lose what cannot be
  shown again. The second press of a double press on the commit does nothing
  either: Done now stands there. A browser's Back still leaves the page. Forward
  can bring the step back as it was, until Done or Close has cleared it.
  Focus moves from the commit to the step's title, so a held Enter presses
  nothing, and on close returns to the control that opened the form.
- **Phone tab order.** With no Cancel on a phone, the last control of the body
  sits next to the commit in tab order: in Edit project, Tab from Remote
  lands on Save, and Shift+Tab from Save lands on Remote. An action that runs
  at once, such as Archive project, is a row in the record's More, not a
  button in its edit sheet (MMR-794), so no slip of one key past the last
  field runs it.
- A destructive or lifecycle group is the last group of the scrolling body,
  in DOM order. No CSS `order` rearranges a form.
- Rarely used settings sit in a collapsed group (Advanced) at the end of the
  body, so the common form fits above the commit at 390 × 844 and 1280 × 800.
  The task edit sheet departs from this as approved (MMR-731): its Planning
  group may start below the fold at 1280 × 800, under a long description.
  New task opened with no project (the jump palette outside any project)
  departs too (MMR-q6): with its Project field, Depends on may start at the
  fold at 1280 × 800, kept visible; a press on it reveals the whole box and
  its focus ring above the commit. Opened in a project, it fits.
  A field that only matters for one choice (Branch, for New worktree) appears
  only when that choice is made.
- A Select shows the value alone ("Sonnet 5.5"). When options come in groups,
  the group's name is a heading inside the open menu, not a prefix on the
  value. An unchosen Select reads as its empty option ("Choose a project…"),
  and the commit waits for it.
- A footer note sits in the footer: on desktop left of Cancel and the commit,
  level with them; on a phone one line above the full-width commit.
- **A commit that partly failed** (several writes, some refused) keeps the
  sheet open. The footer note names what saved and what didn't, in the danger
  ink (`state-red`); the field whose write failed takes the
  invalid edge with its error 8 under the control, 13 / 20 in the danger ink,
  in its help's place ("Not moved: the host didn't answer. Save again to move
  it."); and the desktop footer's Cancel reads Close, since what saved stays
  saved (**adopted (MMR-731)**).
- **A commit the connection dropped under** (an edit sheet, MMR-796) sends
  nothing more once the browser is offline: each unsent field takes the
  partial-failure error with the reason "you're offline", and the footer
  names what saved. The sheet closes only once its record reads back, on a
  read that started after the last write. When every write saved but that
  read failed or paused, the footer note reads "Saved, but the page didn't
  refresh. Save again to refresh it." in the danger ink, and Cancel reads
  Close. (When a write also failed, the partial-failure note stands.) The
  next Save with no field changed sends nothing: it reads the record again,
  or closes at once when a read in the background has already landed. Edit
  in the record's More is disabled while the browser is offline or a sheet's
  Save to the record has not read back; another write's refresh leaves it
  on, and the sheet opens on the newest record the console has read.
  New task and Promote seed do the same for their follow-on dependency write:
  it refuses offline and reports the partial create. Both stay open with the
  dependencies and offer Retry deps, which writes them against the task
  already saved; Promote seed never promotes the seed again (MMR-946).
  Their posture follows the partly-failed rule: the footer note names and
  links the task that saved ("Created `MMR-12`. Its dependencies didn't
  attach.", "Promoted `MMR-s3` to `MMR-12`. …"), Depends on takes the
  invalid edge with its error ("Not added: …" and the host's reason), and
  Cancel reads Close. A dependency write whose answer never arrived may have
  landed, so it is not called a failure: the note says the dependencies
  "aren't confirmed", the error says they may have been added, and Retry
  deps reads the task's dependencies back and sends only the missing ones
  (MMR-1009). Before that, Retry deps removes each dependency whose answer was
  lost and that has been taken off the field since; one that another edit added
  stays. When the removal fails, nothing is added, the error speaks of the
  removal ("Not removed: …" and the host's reason, or that a dependency you
  removed may still be attached), and the note says the dependencies "weren't
  updated" or "aren't confirmed" (MMR-1043).

### Examples

The forms built on these numbers (MMR-743), for checking a build against them:

- **File a seed.** Kind (a Segmented Control: Idea, Bug, Feature), Seed (a
  Textarea whose help reads "First line is the title. Shift+Enter for a body
  line."), and Project (a Record picker reading "`MMR` — Mimir"). It opens on
  Seed, after Kind, which already holds Idea. File seed waits for text and a
  project; Enter in Seed files.
- **New project.** Title, Key, and Description (optional, no help and no
  placeholder). Key is 128 wide; its help, "Suggested from the title. It
  can't change later: it names every ID (`KEY-1`, `KEY-2`, …).", starts 8
  below it, wraps at 440, and quotes the real key once one exists. The footer
  note is "Joins the project list in the sidebar." Create project waits
  for a title and a key.
- **Launch in T3.** System (`asgard`, mono), Project ("Mimir", the title),
  Model ("Sonnet 5.5"; an identifier such as `gpt-6.1-sol` in mono), each model
  option (Reasoning effort as `low`, `medium`, `high`), and Runtime, then
  Advanced, folded: Workspace, Branch (optional, only for New worktree), and
  Plan first. The context line is "`MMR-743` Form sheet pattern". It opens on
  System. With Advanced open on a phone, the end of the scroll rests with
  Reasoning effort 24 below the header, adding about 50 of bottom room.
- **Action drawer** (**adopted (MMR-870)**). Opened by a brief piece's
  action; Launch in T3's form with a field before its settings. Titled with
  the action statement; the context line is "From the brief `MMR-b12`,
  Thursday", the brief's id in mono and the day it was written. Prompt leads
  (a `FormGrowTextArea` with no line cap, so the whole prompt shows; help
  "Sent as the thread's first message, as it reads here."), then Launch in
  T3's fields. It opens on Prompt with the caret after the last character
  and the body resting with the Prompt label in view: a prompt taller than
  the body opens on its label, the field gap below the header, until the
  first key, press, or wheel.
  Start thread waits for a prompt that is not blank and at most 8,000
  characters; past that the field's error says how long it is. The footer
  note reads "Starts a new T3 thread. Nothing is filed on the board.", and a
  start that does not start a thread says what happened there in the danger
  ink, the sheet left open with the text as it was.
- **New task** (**adopted (MMR-819)**). Opened by New task and the jump
  palette; titled for its type ("New task", "New phase", "New initiative").
  Its context line names the project it was opened in (the key in mono, then
  the name); a task never moves to another project, so there is no Project
  field, except when it opens with no project (the jump palette outside any
  project), where Project (File a seed's Project picker) comes after Title.
  Type (a Segmented Control: Task, Phase, Initiative), Title, Parent (Edit
  task's Parent picker, its Initiatives and Phases groups; left out for an
  initiative, whose parent is the project; help "Suggested for a bug: the
  project's one standing container." when it applies), Description (optional, help "markdown ok"), Depends on (tasks
  only, optional: the Record picker's multi shape, task-ID chips at the Tags
  field's size, the list open while the box holds text; MMR-846), then Signals,
  folded, and the Create another row. The commit is Create, the second commit
  Create & open; after a dependency fails to attach they read Retry deps and
  Retry deps & open. It opens on Title. **Promote seed** is the same form with
  the type fixed to task: its context line names the seed ("`MMR-s1` Scroll
  snaps to top" and its kind), Depends on folds, and the footer note reads
  "The seed stays in the queue as _promoted_." The note sits above Promote &
  open and Promote below 768 px and to their left from 768 px. After a
  dependency fails to attach to the spawned task, they read Retry deps and
  Retry deps & open, as New task's do, and Depends on opens, so the retry
  writes nothing out of sight. Signals is a
  collapsible group marked optional, its heading spaced as A form sets out;
  it holds a task's Size and Priority as Edit task draws them, then the tags
  (**adopted (MMR-795)**). In the retry posture its frozen fields still fade
  to 40% until MMR-785 gives them the quiet-disabled look.
- **Edit task** (**adopted (MMR-731)**). Opened by Edit in a task's More; the
  context line is "`MMR-730` The sidebar lists where you are", the saved
  title. Title, Summary (optional, a `grow` box capped at 3 lines), and
  Description (optional, the joined Write and Preview), then Planning: Size
  (None, Small, Medium, Large), Priority (None, then `p0` to `p3` in mono),
  Grooming (three segments, todo tasks only), Open questions (only after
  choosing Needs answers; required, help "Required for Needs answers. Saved
  as a note on the task."), and Parent (always set, so no marker: a Record picker grouped
  Initiatives then Phases, reading "`MMR-717` — One feed system…"); then
  Links: Tags (optional, the Token Input field, help "Press Enter or type a
  comma to add a tag.") and External ref (optional). It opens on Title; Save
  waits for a title, and for Open questions after Needs answers; closing
  returns focus to More.
- **Edit initiative** and **Edit phase** (**adopted (MMR-793)**). Opened
  by Edit in an initiative's or phase's More, first in it, before Edit
  direction…; the context line is "`MMR-640` Upkeep", the saved title. The
  task sheet's layout and Save: Title, Summary, and Description, then
  Planning: Completion (a field Segmented Control, Finishes then Open-ended,
  help "Finishes rolls up to done with its last task. Open-ended stays open
  and keeps taking work."); a phase adds Target (optional, free text) and
  Parent (always set, so no marker: a Record picker of its project's
  initiatives, ungrouped). Then Links: Tags. No Size, Priority, Grooming, or
  External ref: the Engine refuses them on a container. It opens on Title;
  Save waits for a title; closing returns focus to More.
- **Edit project** (**adopted (MMR-794)**). Opened by Edit in a project's
  More; the context line reads "Project key `MMR`". Title (the project's
  name) and Description, then Links: Tags and Remote (optional, mono, help
  "A clone URL, or host/path such as github.com/owner/repo. Agents read
  the project’s code from it.", MMR-828). The task sheet's
  Save; it opens on Title and Save waits for a title. It has no Lifecycle
  group: Archive project is the last row of the project's More, after a
  separator below Edit and Edit direction…, and runs at once with no
  confirm; its Notice holds 10 s with Undo, and the console returns to Home
  only while the operator is still on that project's pages when the archive
  lands (MMR-916).
- **New grant** (**adopted (MMR-1131)**). Opened by New grant on Settings ›
  Access grants. Name (mono; help "History credits its changes to
  `grant:norn-review`. A name is never used twice.", which follows the name as
  it is typed), Access (Read, Write, Manage; its help says what the chosen
  level can do), Projects (the Record picker's multi shape with `openOnPress`),
  and Expires (a Select: Never, or 30 days, 90 days, or 1 year with the day it
  ends on). Manage reaches every project, so it takes Projects away, and
  choosing another level brings the chosen ones back. It opens on Name with
  Read chosen. Create grant waits for a name, and for a project unless the
  level is Manage. The footer note is "The token shows once, right after
  this." A refusal shows in the host's words at the field it names. An answer
  that never came shows in the footer, as the grant may exist without anyone
  holding its token. The result step is titled "Connect `norn-review`", with
  "Write access to `MMR` and `NORN`" as its context line. It holds the token
  (Copy value, its Copy token the sheet's one solid button), then the group
  Connect the agent: the client, a line on what to do first, and the command
  on the machine ground with Copy command. A console opened at a loopback
  address adds that the address works only on this computer.
- **A guidance rule** (**adopted (MMR-1106)**). _Edit wording_ and _Edit the
  draft_ open one form: Wording (Write and What changed), Applies to, Change (a
  Select: New change, then the open ones) and Why it's changing. A proposed
  rule adds Title and Why it exists, with Preview in place of What changed.
  _Propose a rule_ has those fields and Kind, with Change and the reason after
  a hairline. _Retire this rule_ quotes the wording in force behind a 2px
  `line-bright` rule, then asks for the change and the reason. The commit is
  Save draft. While an open change holds the rule, Change shows it and cannot
  move, and its help says so. Three rules are this form's own:
  - **Typed text outlives the sheet.** Escape, a press outside, or Cancel keeps
    it until it is saved or the page reloads. The next opening shows it under
    "You typed this earlier and didn't save it." with _Start over_, which offers
    _Undo_.
  - **A save never replaces unseen words.** When the draft, the reason, or the
    version in force has moved on, the save stops. A warning banner above the
    fields takes focus and shows the newer words, marked, and the commit reads
    _Save over it_ when pressing it again would replace them.
  - **Offline holds the commit** with `aria-disabled` rather than disabling it
    (`commitHeld`), so it keeps focus, and the footer note says why.
- **Edit direction** (**adopted (MMR-818)**). Opened by _Edit direction…_ in
  a project's, initiative's, or phase's More; the context line is
  "`MMR-717` Record patterns", the saved title. One field, Direction (the
  joined Write and Preview; Preview renders it as the Details tab does,
  "No direction set." when empty). It opens on the text, not the Write tab.
  The footer note is "Replaces the whole text. Agents rewrite this at
  session end." Save is enabled while empty, since an empty Save clears the
  direction; a refused write toasts its cause and keeps the draft; closing
  returns focus to More.
