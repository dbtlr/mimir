- **Count what changed since a brief's predecessor (MMR-867).** The console Engine read `console.briefChanges` takes a brief id and counts the tasks finished, the session summary artifacts written, and the seeds filed on its project after the previous brief's page time, through its own. It returns the matching Tasks, Artifacts, and Seeds links with those date bounds. A project's first brief has no previous brief and reads as null. The console's Tasks and Seeds lists take those date bounds from a link and show each as a removable chip, as the Artifacts list does.

### Migration

**Affected surface.** The console Engine contract.

**Why.** The brief derives the counts and links from current board records.

**Before and after.** The Engine now exposes `console.briefChanges` for the console. Existing clients continue to use their current methods.

**Steps.**

1. Update the host first.
2. Update paired clients after the host.

**Validation.** Compare the counts from `console.briefChanges` for a brief with the records in its three linked lists.
