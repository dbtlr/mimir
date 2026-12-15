- Reject descriptions with more than 32 nested levels of quotes, lists or footnotes, or more than 1,000 link and footnote definitions (MMR-993). The console keeps a refused draft open for correction and displays existing descriptions beyond the limits as plain text.

### Migration

**Affected surface.** Creating or changing a project, initiative, phase, task or seed description through the CLI, MCP, console or Engine. Promoting a seed into a new task checks the description that task will receive.

**Why.** Deeply nested blocks and large sets of definitions could freeze the console when opening a record.

**Before and after.** Previously, these descriptions could be saved. The write now reports the line or count that exceeds the limit and leaves the record unchanged. Ordinary long descriptions have no new length limit. Existing boards and backup imports retain their text.

**Steps.** Flatten deeply nested blocks or reduce the number of definitions before retrying. If a seed already exceeds the limits, supply a shorter description when promoting it.

**Validation.** Retry the write and open the saved record. Check that its description renders and contains the revised text.
