- **Add lifecycle history to the console's seed read (MMR-813).** The seed detail includes its transitions from oldest to newest, with each transition's timestamp and recorded reason.

### Migration

**Affected surface.** Clients of the Engine's `getSeed` method, including the console.

**Why.** The console uses the stored lifecycle history to show when a seed changed lanes and why.

**Before and after.** `getSeed` now returns a `history` array with `at`, `from`, `reason`, and `to` on each entry. A seed with no transitions has an empty array. An entry whose `at` is not a canonical instant, as some imported v0.20 logs carry, is left out of `history`. A new optional `history: false` input returns `history: []` without reading the log, which the CLI and MCP use.

**Steps.** Update the host before its clients.

**Validation.** Read a seed that was parked with a reason through the Engine's `getSeed` method over the wire. Check that the history contains the park transition and its reason in log order. The CLI and MCP deliberately omit seed history.
