# The agreement note

Use the [board agreement](../../../../skills/mimir/references/agreements.md)
for new answers. When a task has only a historical note, compare the text
fingerprint and check later changes to authority before relying on the note.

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

## Read an older note

Use the latest agreement note. Check the actual reply, fingerprint, target,
merge method and disposition together. The operator merges unless the answer
explicitly delegates it. Apply later rulings and revocations.
