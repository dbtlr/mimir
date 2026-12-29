- Record what the operator approved for one or more tasks, which may begin and who may merge (MMR-1208). Read the current answer with `mimir agreement ID` and add `--history` to see earlier terms. A paired device can record an answer with `mimir agree`.

### Migration

**Affected surface.** The Engine, paired clients, MCP and board transfer.

**Why.** The host stores the approved text and the device that recorded each reply. Only an updated host supports the new agreement operations.

**Before and after.** Existing notes stay as evidence. A board without a recorded agreement shows missing approval. Older exports import with no agreements.

**Steps.** Update the host before its clients. Use the new host to import a board carrying agreements. Confirm existing terms at pickup before recording them.

**Validation.** Run `mimir agreement ID` on a task. Check its current text and version, then verify a recorded answer with `mimir agreement ID --history` on another client.
