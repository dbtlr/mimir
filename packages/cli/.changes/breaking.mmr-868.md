- **Read the records a brief cites in one call (MMR-868).** The console Engine read `console.briefRecords` takes a brief id and returns each record its pieces cite, once each in reading order, with its kind and title. A record whose project is archived, or an id that names no record, reads as missing. An unknown brief, or one on an archived project, is not found. `console.briefChanges` also returns `previousSavedAt`, the save time of the brief it counts from, so the strip names that brief by the day it was written.

### Migration

**Affected surface.** The console Engine contract.

**Why.** A brief's page showed each cited record's title through one record read per id, and named the previous brief by its page time rather than its save time.

**Before and after.** The Engine now exposes `console.briefRecords` for the console, and `console.briefChanges` adds a field. Existing clients continue to use their current methods.

**Steps.**

1. Update the host first.
2. Update paired clients after the host.

**Validation.** Open a project's Brief tab: each record in the margin shows its title, and a record on an archived project reads "No longer on the board".
