- **The delivery Journal's reads carry the members' status changes (MMR-822).** The Engine's `deliveryJournal` read gains `transitions`, each member's lifecycle and hold changes while it was a member, oldest first, bounded by its membership spans as the delivery's since read bounds them. The delivery page read's `journalSize` gains `transitions`, their count, and `history`, the delivery's history rows the Journal shows, so the Journal tab's count includes the changes. A member's abandon stands in for its `abandoned` history row, carrying the reason, so `history` leaves that row out.

### Migration

**Affected surface.** Clients of the Engine's `deliveryJournal` and `deliveryPage` console reads, and anything that builds their outputs, such as a test fixture.

**Why.** The delivery page's Journal shows when each member started, was submitted, staged, and done, and its tab counts those rows.

**Before and after.** Before, `deliveryJournal` returned `decided`, `journal`, and `titles`, and `journalSize` held `decisions` and `notes`. After, `deliveryJournal` adds `transitions` (`task`, `kind`, `from`, `to`, `reason`, `at`), and `journalSize` adds `transitions` and `history`.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that builds these reads adds `transitions` to each, and `history` to `journalSize`.

**Validation.** Open a delivery whose members have started or finished work, open its Journal tab, and check that each member's Started, Submitted for review, Staged, and Completed rows show at their times and that the tab's count includes them.
