# Mimir’s principles

Mimir is a project board for one person working with coding agents. The
operator sets direction and makes the calls that need their judgment. They
should be able to switch agents, walk away for a day, or change their mind
without carrying messages between conversations.

## 1. Someone who missed the conversation can join the work

Start with a task ID. A fresh agent should be able to tell what matters,
what has been tried, who is working on it, and where to find the evidence.
A reviewer joining halfway through needs that context just as much as the
agent taking over tomorrow.

Put the one detail that lets someone reproduce a failure on the task.
Link to the full investigation. Neither reader should need the original chat.

## 2. The operator should only have to correct an answer once

An answer can affect several tasks and outlive the session that proposed it.
When it changes, carry the correction to the work that relied on it, even
work already marked done. A reader should see what holds now and why the
earlier answer changed without having to reconstruct the sequence.

Keep the scope of a choice clear. A good reason to reject an approach on
one task can be a poor reason to reject it everywhere.

## 3. Tell the truth about what can happen next

Code accepted on a delivery branch can unblock the next task in that
delivery. Someone working from the main branch still has to wait. Calling
the first task “done” too soon could send another agent to build on code
it cannot see.

Record the facts and the judgments people make. Derive the consequences
for everyone from the same facts. A task can be free to start and still
need clarification. The operator can rank a logging change ahead of an
urgent fix because those logs will help reproduce the crash. Priority
and size can inform that choice, but they should never override rank.

## 4. Let the operator step away and stay in control

When work can safely continue, an agent can record a provisional answer,
explain the alternatives and keep going. When work must wait, show what
the answer will unblock. Reserve **Needs you** for things that require
the operator. A review that can finish on its own belongs with work in
flight. Every open request should be easy to find after a missed alert.

Advice should come with evidence. Before a suggestion becomes instructions
to an agent with broader access, let the operator see and edit exactly what
will be sent.

## 5. Connect projects without taking over their process

One project can ask another for help. The receiving project decides whether
to take it on and how to deliver it. The requester needs a way to learn
what happened, then decide whether that answer clears its own obstacle.

Likewise, a project can choose to take only groomed tasks. Other projects
should be free to start with a sketch. A convention that works for one
agent or project should stay theirs to change.

## 6. Each answer should make the next step possible

A person on a phone may need one question. An agent returning to a long
delivery may need only the changes since it last looked. Give each a short
way in and a path to the full record. A result that names an artifact
should give the reader a way to open it. A write should return what the
next action needs.

The board should be useful locally. Bringing it to more devices through a
host should preserve what every reference and action means.
