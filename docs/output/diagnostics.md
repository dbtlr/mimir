# Diagnostics, exit codes, and errors

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Doctor diagnostics

`mimir doctor [-s KEY] [--format …]` is read-only and non-gating. A successful
diagnostic read exits `0` even when findings exist. Human findings print to
stderr as severity-tagged lines, `[err]` or `[warn]`, in the short spelling the
[Output Voice Guide](../output-voice.md) sets; the wire `severity` field keeps
`error` / `warn`. JSON and JSONL findings carry `check`, `severity`, `node`,
`where`, and `message`, plus:

- `code` — stable issue code;
- `scopeKey` and `stem` — canonical identity derived from the node's `KEY-seq`;
- `locator` — the issue location, `<table>/<key>`;
- `evidence` — rule-specific structured facts;
- `remedy` — optional action to resolve the finding, printed beneath the human message as an indented `fix: <remedy>` line.

Doctor has no repair pass and no `--fix` flag. Follow each finding's remedy.
Local record findings are fixed by hand at the database.
A scoped run naming a project key the store does not hold warns
`doctor scope 'KEY' matched 0 records` on stderr, so a stale scope never reads
as a clean scan.

With `[host]` configured, the Loom CLI diagnoses client setup directly:
host configuration without `[store]`, credentials present at exactly
`0600`, matching credential origin, reachable `/health`, compatible version
window, and token acceptance through one `projects` call. Checks stop at the
first error. Broken configuration, credentials, and remote responses become
findings with remedies and exit `0`. Client checks are install-wide, even with
`-s KEY`; they never open a local store or scan host records.

Human output includes each passed check before the first failure, any finding
and its remedy, then guidance to run `mimir-host doctor` inside the host
container for record health. JSON and JSONL retain the findings-only contract:
an array or one finding per line, without passed checks or guidance. A clean
remote run emits `[]` as JSON. Clean JSONL retains the existing single newline,
with no findings. Remote findings use
`remote-config`, `remote-credentials`, `remote-origin`, `remote-health`,
`remote-version`, or `remote-token` as their `check` and `code`. Their `node`,
`stem`, and `scopeKey` are `client`; the `locator` names the file or endpoint.

The host serves record findings to the console's Record-health panel through
its `doctor` server function (optionally scoped to one project key), grouped by
project:

```json
{
  "scanned_at": "2026-10-03T12:00:00.000Z",
  "finding_total": 1,
  "groups": [
    {
      "project": "MMR",
      "finding_count": 1,
      "records": [
        {
          "id": "MMR-2",
          "cause": "dangling parent",
          "severity": "error",
          "locator": "node/MMR-2",
          "field": "parent_id",
          "value": "MMR-404",
          "evidence": { "parent_id": "MMR-404" },
          "note": "MMR-2 names parent MMR-404, which no node row holds"
        }
      ]
    }
  ],
  "scope": null
}
```

`scope` is `null` for an unscoped scan, and `{ "key", "matched_records" }` for
a `?project` scan. A store-level finding, such as a schema-version mismatch,
groups under the project word `store`.

## Exit codes

| Exit | Meaning |
| --- | --- |
| 0 | Success, including an empty selection or a completed doctor scan with findings |
| 1 | Operational error, such as a missing record or a rejected transition |
| 2 | Usage error, such as an unknown option or an invalid date filter |

A missing ID fails `get`. A valid filter that matches no records succeeds.

## Error responses

The CLI sends results to stdout and errors to stderr. On failure, use the
exit code and the error details to decide whether to retry.

- **Machine (`json` / `jsonl`):** Loom's failure envelope, `{"error":{"code","exitCode","message","hints"}}` — `code` is a kebab-case string, `exitCode` the process exit code (1 or 2), `message` one sentence, and `hints` an array of strings (empty when no remediation is offered).
- **Human (`records` / `table` / `ids`):** `mimir: <message>` on stderr, then each hint on its own line.
- **A piped default:** `overview`, `triage`, `doctor`, `store export`, and `store import`, and the `mimir-host` commands ADR 0037's MMR-1026 refinement lists, print `json` in a pipe, but a failure keeps their terminal default's form, so without `-f` it prints the human form. A script that reads failures passes `-f json` or `-f jsonl`.
- **MCP:** a failed tool call sets `isError`, carries the message as text content, and carries the failure as `structuredContent.failure` (`code`, `exitCode`, `message`, `hints`).
- **Envelope `code` vocabulary:** `usage · not-found · validation · conflict · invariant` — Mimir's own usage code plus the four core `MimirError` codes in kebab case — and Loom's parser codes (`unknown-option`, and the like) for a fault the parser raises. `usage` and the parser codes exit 2; the domain codes exit 1.
