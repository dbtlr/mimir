# Decisions

Record a question answered provisionally so work can continue. A decision is a
project record (`KEY-qN`), separate from the work tree. Its question, options,
recommendation, answer taken, class, and rationale are fixed at creation.

```sh
mimir decide "Where should snapshots live?" --option "Per task" --option "Per phase" --recommend 1 --class architecture -p MMR --task MMR-12
mimir get MMR-q1
mimir update MMR-q1 --task MMR-14 --untask MMR-12
mimir update MMR-q1 --delivery MMR-d3
mimir update MMR-q1 --delivery none
mimir confirm MMR-q1 "Accepted"
mimir overturn MMR-q2 --option 2 "Phase is the review unit"
```

Use repeated `--option` flags (at least two), required `--recommend N` and
`--class product|architecture|other`. `--take N` defaults to the recommendation.
`--why` records rationale. The project comes from `--delivery`, otherwise `-p`
or the clone binding. An explicit project must agree with the delivery.

Keep each option's answer concise. Add optional `--detail "N: text"`, a
sentence or two, only when the answer needs more context to be understood;
most options carry none. Repeat it for different options. Details are fixed at
creation. A detail whose own text starts with digits and a colon, after a
forgotten `N:` prefix (`3:00 UTC is the batch window`), attaches to that option
number. Reread the echo, which shows each detail under its option.

```sh
mimir decide "Where should snapshots live?" --option "Per task" --option "Per phase" --detail "2: Phase is the review unit, so one snapshot covers a review." --recommend 2 --class architecture -p MMR
```

Only a provisional decision accepts changes. Update owns task links and the
optional delivery reference. Links name tasks in the same project, including
done tasks. Duplicate links and no-op updates refuse. A delivery must be in the
same project and nonterminal when linked; its reference survives its end.

Confirm accepts the answer taken. Overturn requires another listed `--option`
or a nonblank note, or both. It annotates every linked task in the same
transaction without changing task status. Both answers are terminal; later
changes require a new decision. A task's `get` shows linked decision ids and
lifecycles. Archived projects hide decisions and refuse writes.

A blocking question still uses grooming `needs_answers`, `block --on you`, or a
seed on another board. With the workflow on, any provisional decision naming a
delivery holds its submission for milestone review. Check all classes, even
when no task is linked. Member work and staging remain available. Apply
corrections from overturned decisions before declaring the group ready.

## Read decisions and the cap

`mimir decisions` reads the bound project's provisional decisions, oldest first
by decision sequence. `-p/--project KEY` selects another project.
`--status provisional|confirmed|overturned|all` selects the lifecycle.
Repeat `--class product|architecture|other` for alternatives. `--delivery KEY-dN`
keeps decisions linked to that delivery. `--linked` requires at least one linked
task whose lifecycle is not `abandoned`; done tasks count. Filters combine with
AND, while classes combine with OR. An archived project refuses as not found.

The cap query is `decisions --class product --class architecture --linked`,
narrowed with `--delivery` when the cap is per delivery. There is no dedicated
cap verb.

```sh
mimir decisions -p MMR
mimir decisions --status all
mimir decisions --class product --class architecture --linked
mimir decisions --class product --class architecture --linked --delivery MMR-d3
mimir overview -s MMR -f records
```

Overview counts every provisional decision in the project, including unlinked
decisions and class `other`. This count is not the cap subset.
