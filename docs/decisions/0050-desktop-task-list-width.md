---
title: 'ADR 0050: Desktop Tasks uses the available workspace'
description: The project Tasks tab fills the width beside navigation. Its status groups and search share up to three tracks, while individual records keep their reading width.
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
