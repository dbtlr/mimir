- Record a single local task with `mimir agree approve --local` or leave a PR’s merge method undecided until delegation (MMR-1219).

### Migration

**Affected surface.** Agreement records and summaries in the Engine, CLI and MCP, host schema 52 and transfer format 30.

**Why.** A verified local change or report needs no merge plan. The operator can choose how to merge a PR later.

**Before and after.** Local answers have null target, method and merger. For an operator’s PR the method may be null. Delegating a merge requires a target and a known method. Existing records keep their original values.

**Steps.** Back up the store. Upgrade the host first, refresh open console tabs and upgrade paired CLIs to 0.37.0-next.3 or newer. Update readers to handle null fields. Refresh installed skills and use a compatible binary to import new exports.

**Validation.** Check `mimir doctor` and read an existing task with `mimir agreement TASK --history`. Verify that a local answer shows local only and a PR for the operator can show an undecided method.
