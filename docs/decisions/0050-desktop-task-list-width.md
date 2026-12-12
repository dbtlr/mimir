---
title: 'ADR 0050: Desktop Tasks uses the available workspace'
description: Desktop Tasks fills the workspace. Project navigation stays beside lists and records from 1024px.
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

This supersedes only the two-column ceiling for Tasks in
[ADR 0019](0019-meridian-console-design-system.md) (the MMR-720 card grid
used by the MMR-724 list). The phone stack, finished day folds and other
feeds keep their layouts. The preview remains a modal drawer over the page:
opening it neither displaces the sidebar nor changes column widths or count.

## Consequences

A short group can leave empty space on the right. Stretching its cards to
fill that space would move the alignment points as results change. Keeping
two columns everywhere would keep those points stable but show fewer tasks
at once in busy groups. Other project tabs, including Seeds and Artifacts,
retain their current width, so switching tabs can change the page margins.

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
