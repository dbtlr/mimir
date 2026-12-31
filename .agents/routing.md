# Using Mimir

Use these defaults only in a project bound to Mimir. Follow the project's
AGENTS.md where it changes a route, replaces a method or opts out.
Elsewhere, use a skill only when explicitly requested. If binding is
unknown, leave automatic routing off. An ordinary edit needs no board lookup.

| Request | Action |
| --- | --- |
| Project status, direction or what to work on next | `work-board`, read only |
| Go through seeds or judge a seed | `triage` |
| Talk through an idea or decide whether a task is worth doing | `shape` |
| Try something or compare approaches in code | `work-together` |
| Groom, pick or work on a named task | `groom` checks for agreement first |
| Deliver agreed work, a group or a phase | `deliver`, with its group method for several tasks |
| Other questions or ordinary changes | Answer or make the change directly |

Use the lightest matching action. Stay in exploration when a task comes
up there. Only the user's delivery request moves exploration into `deliver`,
through the handoff in `work-together`. Grooming alone ends at agreement.
A status or a selection alone never authorizes work. Use the `mimir` skill
for board operations. Only `deliver` starts a task.
