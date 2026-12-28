# Scratchpads: temporary episode state

A **Scratchpad** is project-anchored working memory for an **unsettled
episode** — shaping, grilling, planning, an investigation, or a task execution
whose conversation may compact before the work settles. It holds an
append-only numbered **Journal** (checkpoints) and a numbered **Agenda** (open
questions and follow-ups), and it appears in `mimir overview` so a fresh agent
can recover the episode without the chat scroll. It is temporary by contract:
**every episode ends in `freeze` or `discard`** — an active Scratchpad is
staging state, never the durable record.

A Scratchpad is addressed by a UUID, not a `KEY-seq` id, so its whole
lifecycle groups under `mimir scratch <operation>`. The `scratchpad` tool makes
its writes, `get` reads one, and `list` with `kind` `scratchpads` lists them.

Contents: [When a Scratchpad](#when-a-scratchpad--and-when-not) ·
[The lifecycle](#the-lifecycle) ·
[The concurrency token](#the-concurrency-token--echo-never-guess) ·
[Resume](#resume-the-recovery-surface) · [Ending the episode](#ending-the-episode)

## When a Scratchpad — and when not

| The state you hold…                                              | Home                            |
| ---------------------------------------------------------------- | ------------------------------- |
| An unsettled episode that must survive compaction                | **Scratchpad**                  |
| A decision/surprise on an existing task or seed                  | `annotate <id>`                 |
| Work your board commits to                                       | `create task`                   |
| Intake for another board, or own-board work still undecided      | `mimir seed`                    |
| Settled, self-contained content worth keeping                    | artifact (`attach` or `freeze`) |

The gap Scratchpads fill: an episode may start **before any task or seed
exists** and may span several pieces of linked work. Notes stay in the
Scratchpad, and commitments go on the board: work the board commits to
becomes a task, and the Scratchpad records that the episode produced it.

## The lifecycle

```sh
mimir scratch create "shape the watcher" --link MMR-331   # → uuid + updated_at token
mimir scratch checkpoint <uuid> "settled the API shape" --expected-updated-at <ts1>
mimir scratch agenda add <uuid> "verify recovery path" --expected-updated-at <ts2>
mimir scratch agenda complete <uuid> 1 --expected-updated-at <ts3>
mimir scratch agenda supersede <uuid> 2 --reason "covered by MMR-377" --expected-updated-at <ts4>

# then ONE of the two endings — never both (each is terminal):
mimir scratch freeze <uuid> --summary "Watcher plan" --expected-updated-at <ts5>   # episode settled
mimir scratch discard <uuid> --expected-updated-at <ts5>                           # episode dead
```

(`<ts1>`…`<ts5>` are different values: every write moves the token, and each
`update`/`checkpoint`/`agenda` receipt carries the next one. Freeze and
discard are terminal — their receipts return an Artifact and a discard
confirmation, no further token.)

- `create` takes a title, an optional `-s KEY` (defaults to the bound project —
  a Scratchpad belongs to exactly one project), and repeatable `--link KEY-seq`
  anchors to related work. Each link must name an existing task, phase, or
  initiative in the same project. Repeat `--link` for multiple IDs:
  `--link MMR-331 --link MMR-332`. A comma-joined value is refused.
- `checkpoint` appends one numbered Journal entry — inline text or `--file`.
  Checkpoint at the same moments you would `annotate`: a decision landed, a
  surprise, a direction change. The Journal is append-only; nothing edits or
  reorders it.
- `agenda` tracks what the episode still owes: `add` opens an item,
  `complete`/`supersede <number>` settle it (supersede requires a reason).
  Open Agenda is what `discard` refuses over — settle items when they settle.
- `--link` also takes **one delivery id** (`--link MMR-d3`), which makes the
  pad that delivery's run journal. The pad keeps it apart from the node
  links, and a second delivery id, a delivery of another project, or a
  delivery that already has a live pad is refused (the last as `conflict`,
  naming the pad; a discarded pad is not live). Freeze names the delivery on the artifact and links every
  task that was ever a member of it (`references/deliveries.md`).
- `update` replaces title or linked work (`--link …` replaces the set;
  `--clear-links` empties it, the delivery included; a `--link` set without a
  delivery id clears the delivery, and an update with neither keeps both; the two together is a usage error).

## The concurrency token — echo, never guess

Every mutation on an existing Scratchpad **requires `--expected-updated-at`**
and refuses a stale value. `create` returns the first token; `update`,
`checkpoint`, and `agenda` receipts each return the next one — capture it from
the receipt and thread it forward, exactly like composing with an echoed id.
On a stale-token refusal, another writer landed: `scratch get <uuid>`, re-read
what changed, then re-apply your intent against the fresh token — never replay
the old command unchanged. The token is a raw canonical timestamp: echo it
back byte-for-byte; it is a guard, not a reading.

## Resume: the recovery surface

`mimir overview` lists **active scratchpads** (true count; first 5 shown) —
`uuid · project · title · N open Agenda · age · linked KEY…`, with a
`freezing ·` flag on any interrupted freeze. Drill down:

```sh
mimir scratch list             # active + freezing, freezing first (-s KEY for another project)
mimir scratch get <uuid>       # the full Journal and Agenda, plus the current token
```

Starting a session against a board that shows an active Scratchpad? Read it
before planning work it may already cover — it is the episode's memory, and it
may be the very work you were about to redo.

## Ending the episode

**Freeze** when the episode settled into something worth keeping:
`freeze --summary "…"` (required lede, ≤256 chars; `-t` adds artifact tags)
snapshots the complete Journal + Agenda into a normally allocated, immutable
Artifact — `scratchpad` tag and `source_scratch` provenance included — then
deletes the temporary document. Staging locks the pad and moves its token.
Retries of the same staged freeze share one Artifact. The first successful
creation supplies its summary and tags. Retrying never overwrites them.

**If freeze reports a conflicting Artifact**, stop retrying. An active pad
with an Artifact is a conflict even if the notes look identical. For a
staged pad, the project, delivery, Journal and Agenda must match.
A confirmed mismatch returns the staged pad to active and advances its
token. An already active pad keeps its token. Mimir preserves both records.

Read `scratch get <uuid>`. For a same-project Artifact, the refusal gives
its ID for `get KEY-aN --col content`. Copy the work you need to a new pad
in the same project and verify it before discarding an active pad. For a
run journal, create the copy without a delivery link. After discarding the
original, use `scratch update` with `--link` for the delivery and again for
each node link you want to keep.

**If freeze reports multiple Artifacts for one pad**, stop and report the
ambiguity to the operator. Retrying cannot resolve it.

For other failures, run `scratch get <uuid>` and read `freezing_at`:

- **Empty:** the pad is not locked, and the failed freeze changed none of its
  Journal, Agenda, or links. After a stale-token refusal another writer did, so
  re-read what changed first. A pad with `discarded_at` set takes no more writes.
  Otherwise checkpoint, freeze, or discard it with the token you just read. A pad
  returns to active when creating the Artifact itself is refused with `validation` or
  `not_found` and no Artifact exists, even if it was `freezing` before. That
  moves the token.
- **Set:** the pad is still `freezing`. An interruption, such as a lost
  connection or a busy store, can leave it so: retry `freeze`. A freeze refused
  earlier, for its summary, tags, token, or links, changes neither the state nor
  the token: correct the input and retry, or repair the links as below.
- **The pad is gone:** in an active project, the freeze finished. Re-run `freeze`
  to get its Artifact. A pad in an archived project also reads as absent.

Freeze validates linked work before staging. `update` can repair
a pad left `freezing` with invalid links by an older version. It can clear or
replace those links only when no source Artifact exists. This returns the pad
to active state and preserves its Journal and Agenda:

```sh
mimir scratch get <uuid> -f json
mimir scratch update <uuid> --clear-links --expected-updated-at <current-token>
# Use the update receipt's new token to freeze, continue work, or discard.
```

To keep links, use repeated `--link` flags with valid IDs instead of
`--clear-links`. If a matching Artifact already exists, retry `freeze` to finish cleanup.
An uncertain failure leaves a staged pad locked for retry.

**Discard** when the episode is dead and produced nothing durable. It refuses
while Agenda items are open; `--force --reason "…"` overrides. A reason is
**recorded** whenever you give one, forced or not, so say why the episode ended.

A discarded pad stays on record with its Journal, Agenda, and links. It leaves
`overview`, `scratch list`, and its delivery's `journal` line, so a new pad can
link to that delivery. `scratch get <uuid>` still reads it, with `discarded_at`
and `discard_reason`. It refuses every later write and cannot be resumed, and
Mimir has no command that erases it. Freeze an episode whose content should
become an Artifact.

An episode ends in freeze when it settled or discard when it is dead; a
checkpoint keeps it going. Settle it at its boundary, while the conversation
still remembers the episode. A Scratchpad left active is a handoff:
`overview` shows it to the next session, and its Journal is what that session
resumes from. A discard refused over open Agenda items calls for completing or
superseding them first.
