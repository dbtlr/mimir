# Guidance

A project's **guidance** is what it has settled for all of its work, kept as
rules (`KEY-gN`). A rule in force governs the work it applies to. It changes only when the operator approves a
change, which puts every rule the change holds in force at once. A draft, a replaced
version, or a retired rule does not, and every answer labels it as such.

- **Find the rules before you plan, groom, or review.** Call `search` with `kind` `rules` and words
  from the work, or `list` with `kind` `rules` for all of them, and filter it with
  `ruleKind`, `tag`, `related`, or `replaces`. On the CLI, `mimir rules` is that list, with
  `--kind` for `ruleKind`. A search hit shows at most an
  excerpt: `get` each rule that applies and follow what it says. `mimir search` never finds a rule.
- **Ask for history by name.** `search` with `kind` `rule_history` finds only replaced
  versions, retired rules, and drafts, and labels each. `get` with `history` gives a
  rule's versions with the reason for each, and the rules it took over from. Follow
  only text labelled `in force`. When you have not read the history, do not guess at a reason.
- **Read the rest.** A `state` on `list`, or `version`, `draft`, or `history` on
  `get`, asks for what is not in force. The CLI has `mimir rules --state all`,
  `mimir get KEY-gN`, and `mimir get KEY-cN`, and no search of rules or list of changes.
- **Propose an edit.** Rules change through a **change** (`KEY-cN`), which holds a
  draft for each rule it touches. Call the `guidance` tool with `open`, a title,
  a reason, the `drafts`, and your `session` id. A draft that rewords or retires a
  rule names the `base_version` you read, the version in force: when a newer one has
  settled, the refusal gives its text. One open change holds a rule at
  a time: when another holds it, the refusal names that change, so add your edit
  there or wait.
- **Save over a draft.** Read the change, then call `draft` with your `session`
  and a `draft` that has the `rule`, the `edit` number you read, and the fields
  that change. When the draft has moved on, the refusal gives the newer text:
  work your edit into it and save over its `edit`. To change the title or reason, call
  `edit_change` with the `revision` you read, which is refused the same way.
- **Check a change from a fresh session.** A change reaches the operator only after a
  check of its exact text. The session that edited a change cannot check it, so hand the
  check to another one, and never pass another session's id as your own: Mimir cannot
  prove the id, so a false one leaves the operator trusting a check nobody made.
  1. `start_check` answers with the change and the check's number. From a T3 thread, pass
     `T3CODE_THREAD_ID` as `session`, `t3` as `harness`, and `T3CODE_ENVIRONMENT_ID` as `host`.
  2. Try each draft on real cases, hard ones included. Read the rules in force it touches.
  3. `finish_check` records each case, how the wording read there, whether that is what
     the change intends, and each finding. An empty list of findings says there were none.
     Only the session that started the check can finish it, through the same grant or device.
- **Answer every finding** with `answer`: `fixed` once an edit dealt with it, or
  `left_open` with the reason the wording stays. Either session can answer. An edit to a
  draft, the set of rules, or the change's title or reason needs a new check. An edit to a
  rule's tags or links does not.
- **Link the work a change calls for** with `follow_ups`: a task in the project, or a seed
  on any board, such as one that brings the code into line. It takes no `session`, works on
  a closed change too, and needs no new check. `unfollow_ups` removes a link.
- **Leave the ruling to the operator.** Approving a change, sending it back, and declining
  it are the operator's. Never run `mimir approve`, or `mimir return` or `mimir decline`
  on a `KEY-cN`, unless the operator asks for that ruling on that change. The CLI cannot
  tell you from them, so this instruction is what holds. Say that the change awaits their
  ruling, and name its ID. When they do ask, read the change first and pass what it shows,
  such as `mimir approve KEY-c1 --revision 4 --checks 2`. If the ruling is refused because
  the change moved on, show the operator what changed and ask again.
- **Close a change opened by mistake** with `withdraw` and a reason. One that awaits the
  operator cannot be withdrawn: ask them to decline it or send it back.

## Turn a discovery into a rule

Most of what an agent learns on a task stays on that task. A discovery that should change
how later work is planned becomes a proposed rule, in three steps:

1. **Note it while you work.** When a task's guidance is current, build from the task alone:
   its text says what the rules it relies on ask of it. `annotate` the task with each choice
   it left to you and whatever a later task may need to know, with the evidence; record one
   that needs the operator's judgment as a decision (`references/decisions.md`). When
   something the task rests on is wrong, `block` it at once and say what you found. Leave the
   rule change to step 2.
2. **Decide at the task's review**, or before you mark it `done` when it has none. Ask of each
   note: what goes wrong in another task that chooses otherwise, and what on the board shows
   it? A failure, a measurement, or the operator's own words can show it. A good reason for
   the choice does not, and neither does how often it was made: one task can show a rule, and
   ten can share a habit. When nothing shows it, `annotate` the task with the reason it stays
   there, and that is its whole record.
3. **Qualify it before you propose it.** Establish the promise to keep, apart from the way this
   task kept it; a case the rule must govern; a near case that stays free to differ, or why
   there is none; and the earlier tasks, the rules in force, and the open and declined changes
   that bear on it (`list` with `kind` `changes` and `lifecycle` `all`). Reword a rule that
   covers the ground before you add one beside it. Then `open` the change. Name every task it
   came from in its `reason`, the earlier ones too, and for a new rule also in `sources`. Hand
   the check to a fresh session with only the change's ID. Keep your cases and doubts off the
   board until it finishes, because the checker reads the change's `reason` and the task's
   notes; then note on the task any it missed.

A reviewer who may only read reports what steps 2 and 3 found. The session that runs the work
writes the notes and opens the change.

## Check a task against the rules

A task's title and description are what an agent builds from, so each task records when
they were last compared with the rules in force. A read of an unfinished task that needs a
check says `not checked`, how many rules changed, or that the task was edited since its
check. A list row with none of these needs no check; `search` and `status` never say.

`start` is refused until the check holds, and so is `reopen` of an abandoned task. Whoever
picks a task up checks it, after its last edit and before `start`. A task keeps its place in
`next` until then: leave the ones you are not taking unchecked, unless you are grooming them.

`stage`, and `done` on a task that is not staged, are refused when a rule changed since the
check, or when there is none. Compare the finished work with each changed rule, then check
the task again as below. With no changed rule there is nothing more to do, and an edit of the
text holds up neither. A rule can still change after `stage`: read the delivery before you
merge, and check each task under `Rules no check covered`. `land`, and `done` on a staged
task, then succeed and record what no check covered.

1. Read how it stands: `get` with `view` `guidance`, or `mimir get KEY-12 --col guidance`.
   It gives the task's title and description, the exceptions that stand, the words of each
   rule that changed, and the `guidance_number` and `text` that a check names. For a task
   never checked, list the rules of the task's project (`mimir rules -p KEY` on the CLI) and
   read each that applies.
2. Compare the title and description from step 1, and not another read's, with every one of
   those rules.
3. When the task fits, and its text says what each rule it relies on asks of it, record it
   with `check_task` or `mimir check`. List the rules that shaped the task in `relies_on`;
   leave it out to keep the ones the last check named. When the check is refused because a
   rule, the text, or an exception moved on, go back to step 1.

When it does not, edit it until it does, groom it again, and go back to step 1. When its fit
is unclear, leave it unchecked and set its grooming to `needs_answers` with the question.

To judge many changes, you can give the task and the changed rules to a fresh reader that
only reports which rules the task breaks and why. Where an access grant is set up, give it a
`read` grant, which can record nothing. The result is yours to record, as above.

```sh
mimir check KEY-12 --guidance 149 --text 5f0c2a9be1d47730 --relies-on KEY-g5
```

**An exception is the operator's.** `mimir except` lets one task depart from a rule. Run it
only when the operator asks for that exception: say which rule the task breaks and why, and
wait for their answer. A later check keeps an exception until its rule changes, unless
`relies_on` names that rule, which ends it.
