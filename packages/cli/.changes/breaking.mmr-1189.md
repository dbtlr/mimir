- Change `mimir skills status -f jsonl --fields` to warn about a field the output does not hold (MMR-1189). It prints the fields it does hold and exits 0, where it used to exit 2 and print nothing.
- Fix `install.sh --unmanaged` replacing the recorded binary when the installation record cannot be read (MMR-1189). It now refuses with exit 2 and names the file or directory to make readable.
- Fix help printing `(default: true)` beside `--no-input`, which read as though Mimir asked no questions by default (MMR-1189).

### Migration

**Affected surface.** Scripts that run `mimir skills status -f jsonl --fields` and read exit 2 to detect a field the output does not hold. No other command takes `--fields`.

**Why.** Loom 0.22 reads a result's fields after the command has done its work, so a wrong field name no longer fails a run that has finished.

**Before and after.**

```sh
mimir skills status -f jsonl --fields skill,nope # before: exit 2, no rows
mimir skills status -f jsonl --fields skill,nope # after: exit 0, rows with `skill`, a warning on stderr
```

**Steps.**

1. Check that each row holds the fields the script needs, in place of the exit code.

**Validation.** Run the script with a field name that does not exist, and check that it reports the missing field.
