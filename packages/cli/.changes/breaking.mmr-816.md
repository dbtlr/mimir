- **Add a delivery journal read for the console's Journal tab (MMR-816).** The Engine gains `deliveryJournal`, the whole run journal with every decision on the delivery in any status and the titles of the tasks its history names, which the delivery page's Journal tab reads only while it is open. The delivery page read stays capped at its five newest journal notes.

### Migration

**Affected surface.** Clients of the Engine's methods, which gain `deliveryJournal`; the delivery page read keeps its shape apart from a `journalSize` count.

**Why.** The Journal tab needs the whole history of a run, and the page read, which the console polls on every tab, stays small.

**Before and after.** Before, the delivery page read was the only delivery read the console used. After, `deliveryJournal` returns the journal, the decisions in every status, and the named tasks' titles, and the page read adds `journalSize` beside its capped journal.

**Steps.** Update the host before its clients.

**Validation.** Open a delivery's Journal tab in the console and check that it lists the run's notes and its decisions, including a confirmed one, and that the Work tab's requests do not call `deliveryJournal`.
