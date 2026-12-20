- Add `--on you|others` to delivery blocks. A delivery waiting on others stays stopped and leaves Needs you. Delivery details and history show who can clear the obstacle (MMR-1083).

### Migration

**Affected surface.** CLI and MCP `block`, Engine `deliveryBlock`, delivery records and history, Needs you, both stores and transfer documents.

**Why.** A delivery waiting on an external service used to ask the operator for action.

**Before and after.**

```sh
mimir block AUR-d1 "CI outage"              # waits on you
mimir block AUR-d1 "CI outage" --on others  # waits on the service
```

**Steps.**

1. Upgrade the host before paired clients. Migration 0031 assigns existing stops to `you`.
2. Accept the nullable `block_owner` field on deliveries and history entries. Omit `--on` to keep the default of `you`. To change an existing stop, unblock it and block again.
3. Upgrade the destination before importing a version 18 export. Older exports still import.

**Validation.** Run `mimir get AUR-d1` on a delivery stopped on others. Check that its owner is `others` and its stop is absent from Needs you.
