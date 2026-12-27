- Say on a Needs you card when your answer releases other work, when a delivery's decisions are at its milestone, or when a question's task will still wait, also after you dismiss its inbox entry. A blocked task that holds up others opens with `Holding up 3 tasks.`, a delivery's decisions at its milestone with `At milestone.`, and a question whose task still waits on other work with `Still waits on BCN-3.` Home's Inbox gives a question's card the same opening (MMR-1142).
- Carry those facts in the Engine's `review` report. In `needsYouFacts`, each decision bundle has `atMilestone`, and `tasks` gives each blocked task and question its `heldUp` and `awaitingOn` (MMR-1142).

### Migration

**Affected surface.** Engine clients that mirror the output of `console.review`. No CLI command, MCP tool, flag, or output field changes.

**Why.** Only the inbox carried these facts, and only until the entry was dismissed or, for a question, read.

**Before and after.**

```json
{
  "bundles": [{ "set": { "kind": "delivery", "id": "BCN-d1" }, "tasks": ["BCN-3"] }],
  "deliveries": [{ "id": "BCN-d1", "phase": { "id": "BCN-2", "title": "Events" }, "title": "Event schema v2" }]
}
```

```json
{
  "bundles": [{ "atMilestone": true, "set": { "kind": "delivery", "id": "BCN-d1" }, "tasks": ["BCN-3"] }],
  "deliveries": [{ "id": "BCN-d1", "phase": { "id": "BCN-2", "title": "Events" }, "title": "Event schema v2" }],
  "tasks": [{ "awaitingOn": ["BCN-3"], "heldUp": null, "id": "BCN-12" }]
}
```

**Steps.**

1. Update the host before its clients. The new fields are additive, so the minimum client version stays.
2. A client that builds `review` reports, such as a test fixture, adds `atMilestone` to each bundle and a `tasks` list.

**Validation.** Dismiss the inbox entry of a blocked task that another task waits on, and see `Holding up 1 task.` on its card on the Needs you page.
