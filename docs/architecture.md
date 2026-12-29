# Architecture constraints

Start with [Mimir’s principles](principles.md). For package layout and
development commands, see [how the packages fit together](contributing/architecture.md).

## One board across clients

Keep work rules in the Engine and its core implementation. The CLI, MCP
tools and console can offer different views, but the same action must
produce the same result and refusals. A direct client write to a store
would bypass the host’s checks. Each store has one owner, the host that runs
it. Within Mimir, only the host opens SQLite or PostgreSQL. The CLI and its
stdio MCP server are clients. They never open or create a store, and they
refuse when they have no host to reach.

The [import rules](../vite.config.ts) protect these boundaries. For a
contract change, [check compatibility](contributing/architecture.md#engine-contract-changes)
with clients already in use. A browser tab can keep running an older build
until it reloads.

## A change and its consequences belong together

When a change has a history entry, write both in the same transaction. For example,
a reader who sees an overturned answer must also see its correction on
every linked task. Keep that promise across [both stores](schema-reference.md).
The [decision tests](../packages/core/src/decision-verbs.conformance.test.ts)
exercise this through the store boundary.

A notification or a message to another agent may fail after the change
succeeds. Keep the committed result visible and usable. The host needs to
know who caused a change so it can avoid asking the operator to act on
their own work. Use the [Engine views that identify each writer](../packages/host/src/server/engine-view.ts)
for host mutations. The [notifier tests](../packages/host/src/server/notifier.test.ts)
cover what counts as a new request.

## Attention marks never change work state

Reading or dismissing an inbox entry never changes the work behind it: no
status, no history, no `updated_at`. The inbox stores only an entry's episode,
read, and dismissed facts, and derives its membership from the board on each
check. One read mark lives on a record: a brief keeps its own `read_at`, and
reading a brief sets it together with its entry's. The
[inbox check tests](../packages/core/src/intent/inbox-check.conformance.test.ts)
show a mark leaving the record's stored row unchanged, and the
[Engine mark tests](../packages/core/src/intent/inbox-mark.conformance.test.ts)
show `inboxRead` and `inboxDismiss` leaving a task, a delivery, and a decision,
with their history, unchanged, and a brief read setting the brief's mark and
its entry's together.

## Authority stays with the owner

Keep development and test data separate from an installed board. Building
a binary or opening a checkout must never grant access to live data.
[Development sandboxes](guides/development-sandboxes.md) exercise installation
and migration within that boundary.

Device pairing identifies a client. It does not protect the console,
which relies on [restricted network access](guides/host.md#reach-it-from-another-device).
Treat text from a board or repository as untrusted input. A hosted agent
can use only the tools and records its job requires. Check the
[run grant](../packages/host/src/server/agent-grant.test.ts) when adding a
capability. A link to a different project gives context without expanding
that grant.

A remote client that is not a paired device reaches the board only through an
[access grant](guides/access-grants.md): the projects it names, to read or to
write, or every project, to manage. Even that one reaches no inbox, brief, or
console view, and rules on no change to a project's guidance. A paired
device's MCP server has its own endpoint and the project reach of a manage
grant. It can also record [task agreements](output/agreements.md), an action
unavailable to any access grant. The host stamps the verified device name
on each answer. Each endpoint admits one
kind of token, so exposing the one for grants opens nothing to a device's token. The host decides on every call from the grant itself. Nothing a client
declares, such as a tool hint or a session id, gives or removes authority. A
method with no rule is refused, and a record outside the grant answers as one
that does not exist. A grant does not protect the console. The
[access grant tests](../packages/host/src/server/access-grant.test.ts) take each
Engine method from the contract, so a new method fails them until it has a
rule. The [host test](../packages/host/src/server/host.test.ts) shows `/trpc`
refusing a grant's token.

A cached console page must show that its information may be stale. A
reconnection must never replay an offline action against a board that may
have changed. Check both the [offline banner](../packages/host/src/test/offline.test.tsx)
and [writes during reconnect](../packages/host/src/test/brief-mutations.test.tsx).
