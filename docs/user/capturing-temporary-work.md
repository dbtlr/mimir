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
links. If a freeze stops partway through, you can retry it. If Mimir refuses the
freeze, the Scratchpad stays active, so you can edit it, freeze it again, or
discard it. Read it again first, because its `updated_at` can have changed.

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
