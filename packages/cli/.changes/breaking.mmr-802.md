- **To groom counts every ungroomed task you could groom, and opens them** (MMR-802). On a project, initiative, or phase page, the _To groom_ row now counts every ungroomed task that is ready or awaiting a prerequisite, however many steps from startable, and opens the Tasks list on a new _To groom_ preset that lists the same tasks. A task that needs answers stays under _Needs you_. The Engine's work report (`console.projectWork` and `console.nodeWork`) follows: `frontier.toGroom` holds those tasks in rank order and no longer lists initiatives or phases with no children, and frontier rows drop their `breakDown` field. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `console.projectWork` and `console.nodeWork` methods, the console among them. No CLI or MCP command reads the work report, so the minimum client version does not change.

**Why.** The _To groom_ row counted tasks within one step of startable plus empty initiatives and phases, a set no task list can show, so the row could not open a list whose count matched it.

**Before and after.** Before, `frontier.toGroom` held the ungroomed tasks at most one step from startable, then the initiatives and phases with no children, and each frontier row carried `breakDown` (true for those containers). After, `frontier.toGroom` holds every ungroomed, un-held todo task that is ready or awaiting, in rank order, and no frontier row carries `breakDown`. `runnable`, `nextToUnlock`, and `waitingOnOthers` do not change.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that reads `breakDown` drops it, since every frontier row is now a task. A client that builds work reports, such as a test fixture, drops `breakDown` from each frontier row.

**Validation.** Open a project page against the updated host, open its _To groom_ row, and check that the Tasks list's count equals the row's count.
