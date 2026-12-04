- **Add the morning's daily briefs (MMR-871).** Once a day, from `MIMIR_AGENT_BRIEF_HOUR` (default `07:00`) in `MIMIR_AGENT_BRIEF_TIMEZONE` (default the budget's time zone), the host starts a brief run, one at a time, for each project whose switch is on, that is not archived, and that changed since its latest brief. Activity on the work tree, decisions, and deliveries counts as change; the project's own settings and the brief itself do not. A host that was down at the hour runs the day's pass when it starts, and a day's pass runs once, whatever restarts or second host follow. An invalid hour or time zone warns and falls back. Store migration `0027_brief_schedule` adds the table that records each day's pass.
- **Add Refresh to a project's Brief tab**, which writes a brief now whether or not the project changed. The tab shows a run while it writes and says why Refresh waits: another run holds the slot, or agent runs are not working on the host. When the latest brief run did not finish, a banner over the brief says why and offers Try again. Refresh and Try again are held while the switch is off or the page is offline.

### Migration

**Affected surface.** Stores that hold the Mimir schema.

**Why.** The morning's pass claims its day in the store, so a host that restarts later that day, or a second host, runs no second pass.

**Before and after.** Before, the schema version was 26. After, the `brief_schedule_pass` table exists and the schema version is 27. The table never enters the transfer document, so the transfer version stays 17.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 27, and that `mimir doctor` passes.
