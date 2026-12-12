---
description: Architectural decisions and their binding relationships.
---

# Architecture Decision Records

Decisions that shape Mimir's data model and surfaces, in the [Nygard ADR
convention](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions):
each record states the decision, the reasoning, the alternatives rejected, and
the consequences. Records are append-only — a superseding decision gets a new
number; refinements are dated sections appended to the original.

The through-line ("the spine") running through all of them: **Mimir stores
work-state facts and general-purpose primitives, never derived state or a
consumer's semantics.** When a question reaches for a bespoke column or
entity, prefer a general primitive plus a derivation.

Some records cite "the design spec" — the project's pre-implementation
internal design document. It is historical; these ADRs supersede it wherever
they conflict. References to **Norn** and **Saga** are sibling projects in the
same toolset (knowledge store and session orchestration, respectively); Norn's
dogfooded CLI conventions are prior art that ADR 0009 adopts.

| ADR                                                               | Decision                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| [0001](0001-task-status-two-axes-derived-rollup.md)               | Task status — two axes, derived readiness, distribution rollup     |
| [0002](0002-general-purpose-primitives-not-baked-in-semantics.md) | General-purpose primitives, not baked-in semantics                 |
| [0003](0003-append-only-transition-log.md)                        | Append-only transition log                                         |
| [0004](0004-artifact-model-project-anchored-flexibly-linked.md)   | Artifacts — project-anchored, flexibly linked (media separated by 0049) |
| [0005](0005-grouping-axis-is-tags.md)                             | The grouping axis is tags                                          |
| [0006](0006-human-readable-node-ids.md)                           | Human-readable node ids                                            |
| [0007](0007-rank-is-primary-order-priority-is-signal.md)          | Rank is the primary order; priority is a signal                    |
| [0008](0008-state-word-projection-and-interpret-cascade.md)       | Status-word projection and the `interpret` cascade                 |
| [0009](0009-adopt-norn-output-and-selection-contract.md)          | Adopt Norn's output + selection/projection contract (help refined by 0037) |
| [0010](0010-one-binary-transport-only-consumption.md)             | One binary; transport-only consumption                             |
| [0011](0011-repo-binding-is-repo-side.md)                         | Repo binding is repo-side; the store knows no paths (superseded by 0036) |
| [0012](0012-http-api-true-resource-envelope.md)                   | The HTTP API is a true resource envelope                           |
| [0013](0013-ui-embedded-spa.md)                                   | The UI is an embedded SPA — board-first console, PWA (component layer refined by 0046; desktop Tasks width and project navigation revised by 0050) |
| [0014](0014-work-artifacts-authored-into-mimir.md)                | Work artifacts are authored into Mimir, not the vault              |
| [0015](0015-project-archive-frozen-and-hidden.md)                 | Project archive — a frozen, hidden, reversible project state       |
| [0016](0016-norn-vault-system-of-record.md)                       | A Norn-managed markdown vault is the system of record (superseded by 0032) |
| [0017](0017-runtime-data-tolerance.md)                            | Runtime data-tolerance; doctor is a non-gating diagnostic          |
| [0018](0018-vault-access-is-norn-only.md)                         | Vault access is Norn-only (superseded by 0032)                     |
| [0019](0019-meridian-console-design-system.md)                    | Meridian — the console design system; attention model (desktop Tasks grid and project navigation revised by 0050) |
| [0020](0020-seeds-grooming-queue-entity.md)                       | Seeds — the grooming-queue entity (media links refined by 0049)    |
| [0021](0021-seed-lede-derived-and-capture-grammar.md)             | Seed lede is derived at read; capture is one blob                  |
| [0022](0022-changelog-fragments-compiled-at-cut.md)               | Changelog fragments, compiled at the cut                           |
| [0023](0023-concurrency-and-safety-posture.md)                    | Concurrency & safety posture — not a write-safe datastore          |
| [0024](0024-cli-command-taxonomy.md)                              | CLI command taxonomy — two planes, flat work verbs                 |
| [0025](0025-descriptor-driven-registration.md)                    | Descriptor-driven registration — facts in tables, grammar in views (Decision 4 superseded for the CLI and MCP by 0037) |
| [0026](0026-work-state-composition.md)                            | Work-state composition — views composed at read time (refined by 0041) |
| [0027](0027-scratchpads-are-temporary-episode-state.md)           | Scratchpads are temporary episode state                            |
| [0028](0028-scratchpads-use-a-work-noun-group.md)                 | Scratchpads use a work-plane noun group                            |
| [0029](0029-caller-zoned-date-semantics.md)                       | Date queries use caller timezone context                           |
| [0030](0030-postgres-store-backend-shared-store-bridge.md)        | A Postgres store backend, per install, bridges to multi-machine work (retired for clients 2026-10-29) |
| [0031](0031-installation-authority-and-disposable-development.md) | Installation authority and scripted disposable development |
| [0032](0032-sqlite-local-tier-shared-sql-store.md)                | SQLite is the local tier, beside Postgres, on one shared SQL store (backup refined by 0049) |
| [0033](0033-task-grooming-state.md)                               | Tasks carry a stored grooming state                                |
| [0034](0034-engine-interface-and-trpc-wire.md)                    | The Engine is a plain interface, and the remote wire is tRPC (transport checks refined by 0038; byte routes by 0049) |
| [0035](0035-tanstack-start-container-host.md)                    | The host is a TanStack Start container (refined by 0041)          |
| [0036](0036-project-binding-through-git-config.md)               | A clone binds to its project through git config and the project remote |
| [0037](0037-the-cli-and-mcp-on-loom.md)                         | The CLI and MCP on Loom                                            |
| [0038](0038-device-pairing-and-the-version-window.md)            | Device pairing and the version window                              |
| [0039](0039-changelog-and-versioning-on-loom.md)                 | Changelog and versioning on Loom (supersedes 0022; 0.x version rule superseded by 0047) |
| [0040](0040-outbound-integrations-and-host-secrets.md)            | Outbound integrations and host secrets (refined by 0041)           |
| [0041](0041-agent-runtime-on-the-host.md)                         | The agent runtime runs on the host                                 |
| [0042](0042-the-delivery-record.md)                               | The delivery — one attempt to deliver a phase through one branch   |
| [0043](0043-the-decision-record.md)                               | The decision — a question answered without stopping                |
| [0044](0044-checklist-items.md)                                   | Checklist items — small items a task adds, then checks or drops    |
| [0045](0045-operator-notifications.md)                            | Operator notifications — events from entries to the needs-you set  |
| [0046](0046-console-primitives-on-ui-sdk.md)                     | The console builds on UI SDK primitives and a fixed set of patterns |
| [0047](0047-below-1-0-a-feature-advances-the-minor.md)            | Below 1.0, a feature advances the minor (supersedes 0039's 0.x version rule) |
| [0048](0048-the-daily-brief.md)                                   | The daily brief — agent-written judgment over a derived page |
| [0049](0049-media-records-and-the-blob-seam.md)                     | Media — project-scoped records, bytes behind a blob seam |
| [0050](0050-desktop-task-list-width.md)                          | Desktop Tasks width and persistent project navigation (revises 0013 and 0019) |

Two maintained engineering references live beside this directory:
[`docs/schema-reference.md`](../schema-reference.md) (the concrete model
shape implied by ADRs 0001–0007) and
[`docs/output-contract-reference.md`](../output-contract-reference.md) (the
CLI/MCP output and selection contract bound by ADR 0009).
