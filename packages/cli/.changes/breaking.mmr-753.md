- **Home counts what there is to groom and what waits on others** (MMR-753). Home's _When you have a minute_ gains **To groom** and **Waiting on others**, the same counts a project page shows, summed across projects, and its rows read To groom, Seeds to triage, Ready to start, Going cold, Waiting on others, Doctor findings: a project page's order, with Ready to start and Doctor findings Home's own. When one project holds a row's whole count, the row opens that project's Tasks list on its _To groom_ or _Waiting on others_ preset, which lists the same tasks. The Engine's review report (`console.review`) adds `toGroom` and `waitingOnOthers` to each project's counts. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `console.review` method, the console among them. No CLI or MCP command reads the review report, so the minimum client version does not change.

**Why.** Home could not count tasks to groom or tasks waiting on others, because the review report held neither count.

**Before and after.** Before, each `projects` entry of the review report carried `findings`, `goingCold`, `inFlight`, `live`, `needsYou`, `runnable`, `triage`, and `untriaged`. After, each also carries `toGroom` (the length of that project's work report `frontier.toGroom`) and `waitingOnOthers` (the length of its `frontier.waitingOnOthers`). No existing field changes, and `triage` still sums `untriaged`, `goingCold`, and `findings`.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that builds review reports, such as a test fixture, adds `toGroom` and `waitingOnOthers` to each project.

**Validation.** Open Home against the updated host and check that _To groom_ and _Waiting on others_ equal the sum of those rows on each project's page.
