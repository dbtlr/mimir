# Capture temporary work with Scratchpads

Use a Scratchpad to resume an unfinished investigation. Its **Journal**
keeps observations in order. Its **Agenda** tracks open steps. When the
work is settled, you can freeze both into an [Artifact](preserving-work-products.md).

## Create and resume

This example uses `jq` to capture the ID and timestamp from JSON. You can
also read the two values yourself. Replace `AUR-8` with a task from the
bound project. Run the commands in the same shell.

```sh
pad=$(mimir scratch create "Investigate recovery timeouts" --link AUR-8 -f json)
id=$(printf '%s' "$pad" | jq -r .id)
stamp=$(printf '%s' "$pad" | jq -r .updated_at)
```

To resume later, find the UUID with `mimir scratch list`. Set `id` to that
UUID, read `mimir scratch get "$id" -f json`, and set `stamp` to the
`updated_at` you just read.

## Record a finding

```sh
pad=$(mimir scratch checkpoint "$id" "The timeout starts after token exchange." \
  --expected-updated-at "$stamp" -f json)
stamp=$(printf '%s' "$pad" | jq -r .updated_at)
```

For a multiline finding, use `-` in place of the quoted text and pipe the
finding into `mimir scratch checkpoint`.

Every change to an existing Scratchpad requires the latest timestamp.
If another session has written since your last read, the command fails.
Read the Scratchpad again and review what changed before retrying.

## Track the next step

```sh
pad=$(mimir scratch agenda add "$id" "Compare mobile and web traces" \
  --expected-updated-at "$stamp" -f json)
stamp=$(printf '%s' "$pad" | jq -r .updated_at)
mimir scratch get "$id"
```

When you finish the comparison, complete item 1. If you resumed an older
Scratchpad, use the item number shown by `get`.

```sh
pad=$(mimir scratch agenda complete "$id" 1 --expected-updated-at "$stamp" -f json)
stamp=$(printf '%s' "$pad" | jq -r .updated_at)
```

If another task takes over an open item, use `scratch agenda supersede`
with the item number and a reason instead. Agenda numbers stay stable.

## Freeze or discard

To keep the investigation, freeze it. The Artifact keeps the project and
links. If two agents retry the same interrupted freeze, both get the same
Artifact. The first successful save determines its summary and tags.

If Mimir reports a conflicting Artifact, stop retrying. It keeps both
records. This can happen after resuming an import with a different backup.
An active Scratchpad with an Artifact is always a conflict, even when their
notes look alike. For a locked Scratchpad, Mimir checks that the project,
delivery, Journal and Agenda match. If they disagree, Mimir unlocks the
Scratchpad and reports the conflict. Read its new `updated_at` before
editing or discarding it.

Read the pad with `mimir scratch get "$id"`. For an Artifact in the same
project, the refusal gives its ID. Use it in `mimir get KEY-aN --col content`
to compare the two. Copy any notes you need to a new Scratchpad in the
same project and verify the copy before discarding an active pad. For a
run journal, leave the delivery off the copy until you discard the original.
Then use `mimir scratch update` with `--link` for the delivery and each
other link you want to keep.

If Mimir reports several Artifacts for one Scratchpad, stop and report the
duplicate records to the operator. Retrying cannot choose between them.

For any other failure, read the Scratchpad again with `mimir scratch get "$id"`. When
it shows a `freezing_at` time, the freeze stopped partway through, for example
because the store was busy. The Scratchpad is locked, so retry the freeze with
its new `updated_at`. When Mimir refuses to create the Artifact, the Scratchpad
normally returns to active. If it shows no `freezing_at`, you can edit it, freeze
it again, or discard it with its new `updated_at`.

```sh
mimir scratch freeze "$id" --summary "Recovery timeout investigation" \
  --tag investigation --expected-updated-at "$stamp"
```

If you no longer need the work, use
`mimir scratch discard "$id" --expected-updated-at "$stamp"` **instead
of freezing**. An open Agenda prevents discard unless you explicitly
supply `--force` and `--reason`. Mimir keeps the reason whenever you give one.

A discarded Scratchpad leaves `overview` and `scratch list`, but it is not
erased. `mimir scratch get "$id"` still shows its Journal, Agenda, and links,
with when and why you discarded it. You cannot change or resume it.
