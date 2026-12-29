- Turn a project's [saved workflow](../../docs/user/console-projects.md#switch-a-workflow-on-or-off) on or off from the private console. A step already running keeps its settings (MMR-1212).
- Continue a task or delivery from [recorded progress](../../docs/output/progress.md) with `mimir progress` and `mimir record-progress`, or MCP `get` and `note`. Recover review results before starting another attempt (MMR-1212).

### Migration

**Affected surface.** Workflow reads, console activation, Engine progress methods, CLI, MCP and board transfer format 28.

**Why.** A new agent needs the method chosen when work started and the results that are already available.

**Before and after.** Existing projects stay off. An enabled project checks agreements and permission to begin. New steps use the latest settings. Progress survives a transfer, while a newly imported project starts off.

**Steps.** Update the host before its clients and refresh open console tabs. Migration 0047 adds an empty progress table. Engine implementations need `progress`, `recordProgress`, `console.setWorkflowEnabled` and the activation `generation` on workflow reads. Send the generation reviewed in Preview with `console.saveWorkflow`. Update the destination host before importing a version 28 document.

**Validation.** Read `mimir workflow -p KEY` and `mimir progress KEY-N --history`. Check the switch on a disposable project and verify that a second client reads the same settings and progress.
