# Using Mimir

Use these defaults only in a project bound to Mimir. Follow the project's
AGENTS.md where it changes a route, replaces a method or opts out.
Elsewhere, use a skill only when explicitly requested. If binding is
unknown, leave automatic routing off. An ordinary edit needs no board lookup.

| Request | Action |
| --- | --- |
| Status, direction or what to work on next | `work-board`, read only |
| Go through seeds or judge a seed | `triage` |
| Discuss an idea or decide whether to do it | `shape` |
| Try an approach or compare options in code | `work-together` |
| Groom a task for later | `groom` defines the work and stops |
| Start, work on or resume a task | `deliver` handles gaps and the build agreement |
| Ship existing work | `deliver`, or finish `work-together` for an exploration |
| Run a phase or several tasks together | `deliver` with its group method |
| Other questions or ordinary changes | Answer or make the change directly |

Follow intent without requiring special words. A bare ID or selection
gives context only. Stay in exploration until asked to take the work
forward. Use `mimir` for board operations. Only `deliver` starts tasks.
