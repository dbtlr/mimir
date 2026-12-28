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

## Write the note

Add one to each agreed task with `mimir annotate`:

```markdown
**Agreement, 2026-12-26.** The user: "Yes to all three, you merge when green"

- Text: `4bcc3c31f85a`
- Agreed with it: MMR-13, MMR-14
- Target: main
- Merge method: squash
- Merge disposition: agent merges when green
```

- Quote the user. Only their yes makes an agreement, so an agent that groomed a
  task alone writes no agreement note.
- The last line starts with `Merge disposition: agent merges when green` or
  `Merge disposition: operator merges`. The operator merges unless
  they explicitly delegate. Record any later change of authority separately
  in their words and apply it to the agreement it names.
- The latest agreement note is the one that counts. After a new yes, add a new note.
