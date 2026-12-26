# The agreement note

An agreement is a note on the task. Mimir does not record who agreed to what,
and editing a task leaves no trace, so the note carries a fingerprint of the
text the user said yes to.

## Take the fingerprint

```sh
mimir get MMR-12 -f json | jq -j '.title, "\n", .description' | git hash-object --stdin | cut -c1-12
```

Take it after the last edit to the title or description and before you ask, so
that it covers what the user read. When their yes asks for a change, take it
again after you make that change. Run the same command to compare: a different
value means that the title or the description was edited since. It does not say
what changed. The notes may.

## Ask for the yes

The yes covers what your message shows, so the message holds these three parts:

- **What changes,** with the user's own rulings.
- **What I chose:** one line for each behavior in the task's text that the user
  has not ruled on, such as an order, an edge case, an error, or a limit. Go
  through the text line by line to build this list. Write "nothing" when there
  is none.
- **Who merges,** with your recommendation.

## Write the note

Add one to each agreed task with `mimir annotate`:

```markdown
**Agreement, 2026-12-26.** The user: "Yes to all three, you merge when green"

- Text: `4bcc3c31f85a`
- Agreed with it: MMR-13, MMR-14
- Merge disposition: agent merges when green
```

- Quote the user. Only their yes makes an agreement, so an agent that groomed a
  task alone writes no agreement note.
- The last line starts with `Merge disposition: agent merges when green` or
  `Merge disposition: operator merges`, which `finishing-work` looks for.
- The latest note is the one that counts. After a new yes, add a new note.
