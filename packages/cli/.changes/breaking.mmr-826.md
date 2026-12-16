- Fix the `--format` help of `overview`, `triage`, `doctor`, `store export`, and `store import`, which named one default although each prints records on a terminal and JSON in a pipe. It now reads `records on a terminal and json otherwise` (MMR-826).
- Change a piped run of those commands, and of `mimir-host`'s `doctor`, `brief run`, `approve`, `deny`, `unpair`, `pending`, `tokens`, `store export`, and `store import`, that fails without `-f` to write its sentence and hints to stderr, as a terminal run does, in place of the JSON error envelope. `-f json` and `-f jsonl` still write the envelope (MMR-826).

### Migration

**Affected surface.** A script that pipes `overview`, `triage`, `doctor`, `store export`, or `store import`, or one of `mimir-host`'s `doctor`, `brief run`, `approve`, `deny`, `unpair`, `pending`, `tokens`, `store export`, and `store import`, without `-f` and parses the JSON error envelope on stderr when the command fails. The exit code is unchanged.

**Why.** Loom 0.21 picks the piped view natively, and a failure keeps the form of the command's terminal default.

**Before and after.**

```sh
mimir overview >out.json 2>err.json          # before: a failure wrote {"error":{…}} to err.json
mimir overview -f json >out.json 2>err.json  # after: pass -f json to keep the envelope
```

**Steps.**

1. Find each script that pipes one of these commands and reads stderr as JSON.
2. Add `-f json` or `-f jsonl` to its command line.

**Validation.** Run the script against a failing call, such as `mimir overview -s NOPE -f json`, and check that stderr holds the envelope.
