# The agreement note

For an enabled project use the [board agreement](../../../../skills/mimir/references/agreements.md).
The short fingerprint can help compare the text. Only a current recorded
answer establishes approval. Include any approved summary, the actual
reply and the versions read before asking.

In the ordinary process an agreement is a note on the task. Record what the user agreed to and
fingerprint the task text that expresses those terms. Editing the title or
description leaves no history entry.

## Take the fingerprint

```sh
mimir get MMR-12 -f json | jq -j '.title, "\n", .description' | git hash-object --stdin | cut -c1-12
```

When grooming a written task, take the fingerprint after the last edit and
before asking. If the user's yes requests a change, take it again after
making that change.

After [exploration](../../work-together/SKILL.md#move-to-delivery), the
user may have approved a complete summary before the task was written.
Keep that summary and their reply in the note. Check the task against
those terms and prior rulings before fingerprinting it. Ask only about
material terms that are missing, new or changed. The fingerprint lets a
later session detect edits to the task. It cannot show what the user saw.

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
