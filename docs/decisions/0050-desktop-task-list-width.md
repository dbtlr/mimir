---
title: 'ADR 0050: Desktop Tasks uses the available workspace'
description: Desktop Tasks fills the workspace as a table of tasks, inspected beside the list. Project navigation stays beside lists and records from 1024px.
status: accepted
date: 2026-12-12
---

# ADR 0050: Desktop Tasks uses the available workspace

## Context

The centred 900px column keeps a record readable, but it also limits a
desktop task list to two cards across. At 1280px, a 256px sidebar and two
20px gutters leave 984px for cards. Three 320px cards and two 12px gaps fit
there. The column cap gives the grid only 860px.

## Decision

On desktop, the project **Tasks** tab uses the full width available to the
page, with the same gutters as before. The project header, tab strip and
list share that width, including while the project or tasks load. This
supersedes the 900px cap in [ADR 0013](0013-ui-embedded-spa.md) for this
tab only. A task opened from the list still uses the record column. Prose,
including the project summary, keeps its own measure of about 70 characters.

The desktop Tasks grid adds a third equal column when three cards at least
300px wide fit with two 12px gaps. Measure the grid itself, not the viewport:
the sidebar can appear as the window grows. Keep the same tracks across
status groups, even if filtering leaves just one card. Search matches the
first track even before results arrive or when there are no live cards.
[The design guidelines](../../packages/host/DESIGN.md#feed-blocks) give
the thresholds.

> 2026-12-15, MMR-1013 — MMR-971 retired the third column and its
> threshold. The guidelines now describe the table under
> [Desktop Tasks](../../packages/host/DESIGN.md#desktop-tasks).

This supersedes only the two-column ceiling for Tasks in
[ADR 0019](0019-meridian-console-design-system.md) (the MMR-720 card grid
used by the MMR-724 list). The phone stack, finished day folds and other
feeds keep their layouts. The preview remains a modal drawer over the page:
opening it neither displaces the sidebar nor changes column widths or count.

## Consequences

A short group can leave empty space on the right. Stretching its cards to
fill that space would move the alignment points as results change. Keeping
two columns everywhere would keep those points stable but show fewer tasks
at once in busy groups. The other project tabs kept their width until
2026-12-13, when Seeds (MMR-978) and Artifacts (MMR-979) took the page's
width from 1024px. Work, Brief and Details still keep theirs, so switching
tabs can change the page margins.

## Refinement (2026-12-12, MMR-970) — project navigation beside the page

Opening a task used to replace the project's destinations with the task's
local container list. Getting from that task to Seeds meant navigating up
the hierarchy first. **While the sidebar sits beside a project page (from
1024px), it owns project navigation**, including on individual records.

- Keep Jump to, Home, Needs you (the global page), Inbox, the project
  switcher, Work, Brief, Tasks, Seeds, Artifacts, Details, the initiative
  outline and Settings available in that order. All six project links
  stay in place even when a collection is empty. Keep the unread indicator
  and counts from the tabs. The project's attention cards live on Work.
- Use the existing URLs. Mark the current project view from the route,
  including the Brief and Details query values. A task keeps Tasks selected,
  a seed keeps Seeds, an artifact keeps Artifacts and a saved brief keeps
  Brief. This also works on direct entry and Back. An initiative or phase
  selects its own outline link. A delivery has no project destination.
  Once its phase is known, ring that phase alone as the containing row.
  Distinguish the container holding a record from the selected destination.
  Never carry selection or outline state across projects.
- Show initiatives in tree order with separate links and disclosure buttons
  for those with phases. Include finished containers. Reveal the current
  branch on arrival, allow keyboard users to expand and collapse it without
  navigating, and keep ordinary tasks out of the outline. Navigation stays
  usable while the tree loads or fails. Retain the existing offline states.
  For a known archived or unavailable project keep the global links,
  Jump to, switcher and Settings. Omit project destinations and the outline,
  mark no destination and leave the unavailable notice on the page.
- On the six views and saved brief pages, replace the repeated project
  title and project tab strip with a heading for the view. A saved brief
  uses the Brief heading. Keep New task and More available, including
  edit, direction and archive actions with their existing guards. Show
  the project rollup and description on Details. The Work heading no
  longer carries the rollup. Records with their own headers, actions and
  local tabs retain them.

This replaces the project header, tab placement, empty-tab and sidebar
rules in ADR 0013 (MMR-726, MMR-727, MMR-730, MMR-804, MMR-868 and MMR-869),
the corresponding header, tab and Inbox rules in ADR 0019 (MMR-726,
MMR-868 and MMR-869) and the tab strip above for this layout only.
Below 1024px keep the navigation drawer, project header and tabs.
The All projects and Settings layouts, project switching rules, list
widths, record widths and modal preview are unchanged.

## Refinement (2026-12-13, MMR-971) — a table of tasks

> 2026-12-15, MMR-1013 — [The design guidelines](../../packages/host/DESIGN.md#desktop-tasks)
> now carry the desktop Tasks exception. The superseded List page rows
> still apply on phones and to Seeds and Artifacts below 1024px. From
> 1024px both use the compact toolbar, and Seeds also uses the table.

The reviewed desktop layout replaces the Tasks card grid with a table. An
operator scanning a project reads down a column of IDs, titles or
statuses; cards scatter those across a grid. **From 768px, the Tasks tab
lists live tasks as rows of aligned columns: ID, Task, Parent, Status and
Updated.** A phone keeps the card stack.

- Keep the status groups, their pinned heads and counts, the sort, the
  finished day folds, Show more, and the loading, failed and empty
  states. Each group's rows sit in one card-surface frame. The first frame
  carries the column captions, which assistive technology skips because
  each row names its own cells. Every frame uses the same fixed tracks, so
  columns line up across groups. Below 62.5rem of table, the tracks and
  gaps tighten and the size, grooming and stale chips step aside. Below
  40rem, enlarged text leaves too little room for five columns. Hide the
  column captions and give the title its own line between the ID and
  status above and the parent and age below. Long titles and parent names
  end in an ellipsis. IDs, status words and ages stay visible.
- A row stays a list item, not a data grid. Its title is the card's
  preview button, stretched over the row, so a press anywhere on the row
  opens the existing modal preview. The ID links to the record, named as
  the preview's Open is. The parent's title links to the initiative or
  phase. Both links take their own clicks. The row whose
  preview is open shows the selected marker: a 3px accent bar at its
  leading edge over the card's 7% accent wash, which moves nothing.
- The search and chips share one compact toolbar row, 8px below the count
  line. The search is 36px tall and grows from 288 to 576px beside the
  chips. The list body starts 16px below the toolbar in every state,
  including loading, failed and empty results and finished-only day folds.
  The rest of the search keeps its existing style.
- The table takes the list's whole width. Nothing is reserved for an
  inspector. The URL, reads and stored board state are unchanged.

This supersedes, for desktop Tasks only, the third card column and the
search's alignment with the first card track in this ADR's decision, the
Tasks card grid of the MMR-720 and MMR-724 refinements in
[ADR 0019](0019-meridian-console-design-system.md), and that refinement's
44px search on its own row. It also supersedes the matching rows of
[the design guidelines](../../packages/host/DESIGN.md#list-page), which
stay as written until the desktop exception is settled there. The modal
preview of ADR 0019's MMR-873 refinement is unchanged until the inspector
replaces it.

## Refinement (2026-12-13, MMR-972) — inspect a task beside the list

> 2026-12-13, MMR-974 — The desktop inspector now has a pinned footer for
> task actions. See the MMR-974 refinement below.
>
> 2026-12-15, MMR-1013 — [The design guidelines](../../packages/host/DESIGN.md#desktop-tasks)
> now give the split, overlay and inspector numbers.
>
> 2026-12-15, MMR-1015 — A short window no longer scrolls the inspector's
> header away. See the MMR-1015 refinement below.

The modal preview made the list inert, so moving to the next task meant
closing it first. **From 768px, a press on a desktop Tasks row inspects the
task beside the list, and the list stays live.** A phone keeps the preview
sheet.

- The live tasks are one table in the status groups' order, each group in
  the active sort, with no group headings: the Status column says the
  group. Finished day folds, Show more and the phone's grouped cards stay.
- A single press on a row, its title or its ID selects it and shows it in
  the inspector; a press on another row switches it in place. Nothing goes
  inert and focus stays where the press left it. The ID stays a real link: a
  modified press or a key follows it. The parent link, and Open task in the
  inspector, navigate on their own.
- The inspector reuses the preview's content and task reads: the status and
  plain ID with Open task and Close, the title, where the task sits, then
  the note, updates, About and facts, read as the preview reads them. It has
  no footer and no actions. Each selection mounts afresh, so a slow read for
  an earlier row never shows; loading and failure show in place, and the
  list keeps working.
- Escape, Close or the toolbar's inspector toggle put it away and keep the
  selection by task ID, the filters, the sort and the scroll; focus returns
  to the selected row without scrolling the list. The toggle shows the same
  task again, or the first row when nothing listed is selected. The selected
  row keeps its marker while the inspector is closed. Text fields, menus
  and dialogs keep their own Escape behavior. A phone has no inspector.
- If a refresh removes the inspected task while focus is inside the panel,
  the Inspector toggle takes focus. It stays focusable when the list empties,
  but cannot open a panel until a task appears. When the layout switches
  to phone width, focus from the disappearing panel goes to the main content.
- **The anchors never move.** The sidebar, each row's top and height, and
  each ID's and title's start stay put while the inspector opens, switches
  and closes. The table's tracks and insets key on the list's width, not
  the table's. Opening it drops Parent, then Updated (kept from 62.5rem of
  list), and the chips. A title may take two balanced lines in the row's
  fixed height. Below 40rem of list a row keeps its three lines and its
  title its one line, and the cells beside the overlay hide in place.
- **From 44.5rem (712px) of list, the inspector sits beside the table**,
  level with the toolbar: 320px with a 16px gap, 384px with a 24px gap from
  62.5rem. Its height is its content's, up to the bottom of the page's
  scroller. **Below 44.5rem, it lies over the list's right edge** to the
  page's edge with the preview drawer's edge and shadow and no scrim. It
  starts level with the toolbar and leaves at least 23rem for the controls.
  Below 40rem the toolbar takes the full width above the overlay. The panel
  reaches the bottom of the page's scroller, above the version footer, even
  on a short list. Its body scrolls to the end. It is up to 340px beside
  the sidebar and 320px without it. At large text sizes the panel keeps
  16rem where possible and can cover the full list. Titles stop 8px before
  it, and Status hides. The widths are in rem, so a larger text size
  reaches the overlay sooner.
- The toolbar's first row is 36px: the search, Filter, the removable
  chips, then Sort and the inspector toggle at its end. The search grows
  from 288 to 576px and never gives way past its whole prompt, and Filter,
  Sort and the toggle always show whole. Below 62.5rem of list the
  removable chips take their own row under it, and a list too narrow for
  the first row gives the search a row of its own. Each choice keys on the
  list's width, so the inspector preserves the toolbar's height. Extra
  chips scroll sideways in their strip. Sort
  offers the Filter sheet's sorts as one choice that applies at once.
- The URL, reads and stored board state are unchanged. Arrow keys, Enter,
  double-press and restoring the list on Back are MMR-973's.

This supersedes, for desktop Tasks only, the modal preview drawer of
[ADR 0019](0019-meridian-console-design-system.md)'s MMR-873 refinement,
this ADR's MMR-971 refinement where it opens that drawer and groups the
table under headings, and the "nothing is reserved for an inspector" rule
while a row is inspected. ADR 0019's pattern table lists the Inspector. The
design guidelines stay as written until the desktop exception is settled
there.

## Refinement (2026-12-13, MMR-973) — open a task deliberately and come back

> 2026-12-13, MMR-980 — From 1024px a feed card (Work, Home and Needs you) takes these gestures, its modal preview standing where the table's inspector would. See [ADR 0019](0019-meridian-console-design-system.md)'s MMR-980 refinement.
>
> 2026-12-15, MMR-1016 — A double press anywhere on a row opens the record
> once, even where the inspector its first press opened now lies under the
> pointer. See the double press below.
>
> 2026-12-15, MMR-1017 — A finished row leaves the list as a table row
> does, and the kept view holds the day folds. The Artifacts list keeps
> and restores its own view the same way. See the history entry below.

A single press inspects, so opening the full record needs a gesture of its
own, and coming back must not cost the operator their place. **From 768px,
the arrows move the selection, a double press, Enter or Open task opens the
record, and Back restores the list as it was left.** A phone keeps the
preview sheet, which nothing here changes.

- ↑ and ↓ on a row's title or ID move the selection to the row above or
  below, by task ID, and focus it, scrolling it into view only as far as
  needed. An open inspector follows the selection; a closed one stays
  closed. At either end, or with a modifier, the key is the page's. The
  arrows act nowhere else. The search, the parent link,
  Sort's menu, the Filter sheet and the inspector keep their own keys,
  and Escape there stays theirs.
- A double press on a row, its title or its ID opens the record once. Its
  first press inspects as usual and its second leaves the selection alone.
  The first press can open the inspector over the spot it pressed (Status,
  Updated or the row's right edge), so the second lands on the inspector.
  The row then listens on the document for its next press, and when the
  browser counts that press as the double click's second, by the system's
  own interval and distance, it opens the record. That press never acts on
  what it landed on, even a control of the inspector, since the control
  appeared under the pointer mid-gesture. A control outside the inspector,
  or any press the browser counts as a new click, keeps its own behavior.
  Enter on a row's title opens it; Space still inspects. Enter on the ID
  follows its link. Open task in the inspector stays a real link. Each
  gesture pushes one history entry. Ctrl- or Cmd-press on the row or its
  title passes the press, with its modifiers, to the ID's link, so the
  browser opens one new tab as it does for the ID. The list, selection and
  inspector stay as they were.
- Moving the selection adds no history and leaves the URL alone. When a
  row's ID, title or parent link, Open task, or a finished task's row in
  the day folds leaves the list, the list's own history entry keeps its
  view in the entry's state, as a walkthrough's opener keeps its mark
  (ADR 0019, MMR-704 refinement): the selected task, whether the inspector
  was open, the scroll, the Show more windows, which day folds were open
  and which had shown all their rows, and the control that had focus. The
  Artifacts list keeps the same view, with nothing selected, when an
  artifact's row leaves it, at every width (MMR-1017). That write replaces the current
  entry once, just before the push. Back to that entry restores the
  filters, sort and search (from the URL), and the rows, selection,
  inspector, scroll and focus once the rows show. A double press keeps the
  inspector as its first press found it, so a closed inspector comes back
  closed. The list consumes the saved view on arrival, so returning from
  a later sidebar trip or reloading cannot replay the previous selection.
  A fresh visit, even at the same address, starts with nothing selected.
  Changing a filter, sort or search replaces the entry without the view.
  Another project's list starts afresh.

The URL, the reads and the stored board state are unchanged.

## Refinement (2026-12-13, MMR-974) — act on the inspected task

> 2026-12-13, MMR-976 — A write from the inspector that removes its task
> now moves the selection on. See the MMR-976 refinement below.

The full record used _Approve_ for completion and put _Stage_ in More.
Those outcomes differ even when the same checks have passed. From 768px,
the desktop Tasks inspector and every tab of the task record offer the
same task transitions for the displayed state.

- **Under review**, show _Stage_, _Mark done_, _Send back…_ and _More_,
  in that order. Stage accepts work on its branch and leaves it staged.
  Mark done requests completion. Send back opens the existing optional
  reason dialog and returns the task to in progress on confirmation.
  Stage is the sole solid action. Keep the review note in the body.
- Keep _Start_ direct when ready and _Unblock_ direct when blocked on
  the operator. Other states retain the record's existing choices in
  More, including Mark done and Send back for staged work. A hold takes
  precedence over the underlying lifecycle. More keeps the record's
  action groups and never repeats a direct action.
- **In the inspector**, keep Open task and Close in the header. Pin the
  task actions below the scrolling content. Under review, Stage and Mark
  done share the first row, Send back and More the second. A single
  direct action shares a row with More. While the inspector offers
  Stage, Start or Unblock, keep New task available as an outline in the
  project header below 1024px and in the view heading from 1024px.
  Opening or switching the inspector preserves the list's anchors.
- **On the record**, keep the actions in the shared header on every tab.
  Keep the title's 440px minimum for placing the actions beside it.
  [The design guidelines](../../packages/host/DESIGN.md#desktop-task-actions)
  give the inspector spacing and the two treatments of More.
- Bind a write to the task that opened the action. A later selection
  cannot inherit its reason or receive its write. Prevent duplicate
  submissions while pending and disable writes offline. Cancellation
  writes nothing. Show a refusal and keep the current context. The
  Engine still enforces all guards, including [ADR 0042](0042-the-delivery-record.md)'s
  requirement to land a delivery to complete a member.

This supersedes the MMR-972 restriction on inspector actions and the
desktop review placement and labels in [ADR 0013](0013-ui-embedded-spa.md)
(MMR-615) and [ADR 0019](0019-meridian-console-design-system.md)
(MMR-615, MMR-726 and MMR-728). On desktop Tasks, the outline rule above
supersedes ADR 0019's solid New task (MMR-726) only while the inspector
has the primary action. Phone actions and preview sheets, other feeds,
creation defaults and queue progression are unchanged.

## Refinement (2026-12-13, MMR-976) — keep or advance the selection after an action

Acting from the inspector should keep the operator's place in a filtered
list, such as Tasks narrowed to tasks under review. **From 768px, a
lifecycle or hold write from the inspector keeps its task selected while
the task stays in the live table. When the write removes the task from
the live table, the selection moves to the next live row.** A phone keeps
the preview sheet, and the focus queue and other feeds are unchanged.

- An advance follows only a successful lifecycle or hold write made from
  the inspector: its direct actions, or a transition or hold in More,
  once its Reason is confirmed when it asks for one. An edit saved from
  More and a T3 launch are not such writes. The write stays pending until
  the list has read again, so its success can tell whether the task is
  still in the live table. Until it settles, the inspector keeps showing
  its task, even once a read shows the task gone, unless the filters, sort
  or search change. Only live rows are inspected, so a task that
  becomes done or abandoned leaves the table even where the list still
  shows it among the finished days. A task that stays updates in place
  and keeps the selection and the inspector, and focus stays in the
  inspector, on More when the pressed action has gone (MMR-974).
- The next task comes from the live table's order when the write was
  sent, at Confirm for a write that asks for a Reason. A reorder while
  the write is pending therefore cannot land on a task the operator
  never saw beside it. The selection moves to the first row that
  followed the task then and is still live, otherwise to the nearest row
  that preceded the task then. A row that arrived since is never chosen.
  The live table holds every live task, since Show more pages only a list
  of finished work, so no live row waits below a page boundary. When none
  of those rows remain, nothing is selected and the inspector closes, and
  a list with no live task left shows its empty state.
- An open inspector follows the selection, and a closed one stays
  closed, as with ↑ and ↓. Focus moves to the newly selected row's title
  only when it would otherwise be lost: when it was in the inspector, in
  the Reason dialog, or on the task's row. It moves as ↑ and ↓ move it,
  scrolling the list only as far as needed, and never to an action. A
  repeated Enter therefore writes nothing to the next task. When nothing
  remains, focus that would be lost goes to the Inspector toggle. Focus
  the operator moved elsewhere stays where it is.
- A failed or cancelled write keeps the task, its context and its error
  visible, and moves nothing. If the operator selected another task, or
  changed the filters, sort or search, while the write was pending,
  nothing advances. A write stays bound to the task that opened it, so no
  write reaches the next task.
- Any other removal keeps the MMR-972 rule: the inspector closes, and
  the Inspector toggle takes focus only when focus was inside the panel.
  That covers an edit saved from More, a T3 launch, another session's
  change, and a refresh. A write made on the full record never advances:
  Back to the list restores it as MMR-973 describes, without the task.

The URL, the reads and the stored board state are unchanged. This
supersedes the MMR-974 refinement's statement that queue progression is
unchanged.

## Refinement (2026-12-13, MMR-977) — Work shows each task once

Work curates and Tasks inventories. The Engine's work read already puts
each task in one section, but an agent's run repeated one: grooming a
task that asks a question, the run's row sat in Now beside the task's
card in Needs you, and once the question was answered, beside its card
in Up next. **While the sidebar sits beside the page (from 1024px), a
scoped Work tab shows each task once.** The sections claim tasks in
page order, each before its display cap:

- Needs you claims the tasks its cards hold: a question's or a blocked
  task's own card. A bundle holds decisions and a stopped delivery is a
  delivery, so neither claims a task, even one built on it.
- When the scope's agent run grooms a task that Needs you holds, the
  run rides on that card, as it rides on a Now card: the run's facts
  take the detail line, and its Stop follows _Answer…_, 8 apart. The
  card's preview is unchanged. Now leaves out the run's row, and Stop's
  confirm returns focus to the card's Stop, or to the card once Stop has
  gone. This is the one feed card with two buttons.
- Now holds the rest of what is in flight and the run. Its head counts
  its cards, as before. Its See all opens _In flight_, which holds the
  same tasks, since a task in flight never needs you.
- Up next's cards leave out every task shown above, the run's task
  included, before the three-card cap. While it has a card, its "N can
  start" counts every task that can start, the _Ready to start_ list its
  See all opens, so the count describes its destination. With no card
  left, the count and See all go: the unlocks row stands alone under a
  bare head, or with no unlocks row the section is left out.
- Shipped is a summary of completions, which no other section holds, and
  is unchanged.
- Until the review read lands, and when it fails, Needs you claims
  nothing, so a task stays in its other section rather than disappear.
  The run's row stays in Now until its task's card is shown.

The work read, the review read, the Tasks list and the stored board state
are unchanged; the composition is the console's (`workOnce` in
`src/lib/scoped-work.ts`). Below 1024px each section shows its whole read
as before. Home is unchanged.

## Refinement (2026-12-13, MMR-978) — Seeds takes the table and the inspector

Seeds was a stack of cards that each opened a modal preview, and its only
creation action was a text link at the count line's end, while the header
offered New task. Triage means reading a seed, deciding, and moving to the
next, so the list must stay live while a seed is read. **While the sidebar
sits beside the page (from 1024px), the Seeds tab lists seeds as the Tasks
table, a row inspects its seed beside the list with its lane's verbs, and
File a seed is the view's main action.** 768 to 1023px and the phone keep
the lane groups of cards, the preview sheet and the count line's File a
seed.

- The table takes the seed's columns: ID, Seed, Kind, Lane, What came of it
  and Filed. It takes the Tasks table's insets, gaps, row heights and
  80px ID track for the list's width, and its unadjusted 12.5px mono IDs.
  The Lane column is 136px at every width, so _Ready to resolve_ shows
  whole, and it reads the lane in the seed page's status words: Untriaged,
  Ready to resolve, Promoted, Parked, Rejected and Resolved. Filter's Show
  options and the count line keep "To triage", as presets and counts. A
  seed filed from another board shows "From `KEY`" after its title at
  every width. What came of it gives way below 56rem of list, where it
  would leave a title too little room. Each task a seed became is a link,
  the first two named and the rest counted ("Became MMR-17, MMR-18 +1").
- With no view, the live lanes (Untriaged, Ready to resolve, Promoted) are
  one table in lane order, with the column captions and no group
  headings, since the Lane column says the lane. Parked and Settled keep
  their folds 32px under it, each holding a table of its own. A view lists
  its lane as one table. The search, Filter, the removable chips and the
  inspector toggle share the Tasks toolbar; Seeds has no Sort.
- The inspector is the Tasks inspector with a seed in it, at the same
  geometry: beside the table from 44.5rem of list, 320px with a 16px gap
  and 384px with a 24px gap from 62.5rem, level with the toolbar, and an
  overlay at the list's right edge below 44.5rem. Its header holds the
  lane and plain ID, _Open seed_ and Close, then the title, then the kind
  chip and the "From `KEY`" chip 8px under it. Its body is the seed's
  description, read as the panel opens, its first paragraph leading, then
  Kind, Requested by and Filed as the seed page's Details give them, and
  What came of it as the table's row says it.
- The footer holds each lane's verbs as the seed page's Your call card
  defines them, then More: Untriaged offers _Promote_, _Reject…_, _Park…_;
  Promoted, _Promote_ and _Reject…_; Parked, _Unpark_ and _Promote_; Ready
  to resolve, _Resolve…_ and _Promote_. The first is the one solid action.
  A settled seed has More alone. More holds the seed page's Edit, while the
  seed is live and once its body is read, and Copy link. Both surfaces
  share one verb list and one set of Reason dialogs. Each write is bound
  to its seed, held while pending and disabled offline.
- **File a seed is the view heading's solid main action,** with its plus
  glyph, and New task moves to the top of the heading's More. While the
  inspector shows a seed that has verbs, File a seed steps back to the
  page outline, by MMR-974's rule for New task, so the seed's first verb
  is the one solid action. A settled seed leaves it solid. The count line
  loses its File a seed. The seed form still files into the project in
  the address.
- Selection, the keyboard and Back are the Tasks table's (MMR-972, MMR-973
  and MMR-976): a single press inspects, ↑ and ↓ move the selection, and
  Enter, a double press or _Open seed_ opens the seed's page. Back restores
  the selection, the inspector, the scroll and focus, and reopens the fold
  that holds the kept seed. The rows in the selection's order are the
  table's and those of any open fold. A lifecycle write from the inspector,
  Promote included, that takes its seed out of those rows moves the
  selection to the row that followed it. A seed that only moves between
  shown rows (an untriaged seed promoted with no view) keeps the selection.

This reverses, from 1024px, the rejection of seed rows in
[ADR 0019](0019-meridian-console-design-system.md)'s MMR-725 refinement.
That rejection held because a row opened a page, so triage meant leaving
the list; the inspector removes that cost. It also supersedes, for desktop
Seeds, that refinement's lane groups, its count-line File a seed and
ADR 0019's solid New task (MMR-726). The lane dot colours, the Filter sheet,
the seed page, the URL, the reads and the stored board state are
unchanged.

## Refinement (2026-12-15, MMR-1015) — keep the inspector usable when enlarged text leaves little space

At 200% text in a 1024 × 768 window, the overlay started below the toolbar
and could be as little as 108px tall, and at 800px wide it could have no
height at all. The header then unpinned by the Preview panel's rule and
scrolled away with Close and the task's ID, so the actions at the foot lost
the task they act on. Scrolling the list on open would break the stable
list this ADR requires. **The list stays where it is, and the inspector
fits the visible list area with the task's ID, Open task and Close pinned
at its top and the actions pinned at its foot.**

- When the room below the toolbar at the page's top is less than the
  panel's least view (the bar, then two lines of content or, beside the
  actions, the scroller's 6rem floor, and the actions), the
  overlay starts at the top of the visible scroller and fills it, even
  below 40rem of list. It may cover the toolbar's end. The room is weighed
  at the page's top, so scrolling the list never moves the panel between
  the two places, and opening, switching and closing it scroll nothing.
- When the header would crowd the body by the Preview panel's rule, a bar
  pinned at the top replaces it: the plain task ID at its left, Open task
  and Close at its right. The status mark and word, the title and where
  the task sits scroll with the body between the bar and the actions. A
  task whose header leaves the body room keeps the full header.
- Each pinned edge takes the scroll cue while content is hidden past it.
  A panel too short even for the bar, some body and the actions scrolls as
  a whole, so every control stays reachable. Seeds' inspector follows the
  same rule.

[The design guidelines](../../packages/host/DESIGN.md#desktop-tasks) give
the numbers. This supersedes, for the desktop inspector, the MMR-974
refinement's use of the Preview panel's rule that lets the header scroll
with the body, and the MMR-972 refinement's overlay start below the
toolbar when the room there is too short.
