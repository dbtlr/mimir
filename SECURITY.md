# Security Policy

Thanks for taking the time to disclose a security issue responsibly.

## Reporting a vulnerability

Email security reports to **hi@dbtlr.com**. Please do not file a public GitHub
issue.

Include:

- The version of `mimir` affected (`mimir version`).
- The platform you reproduced on.
- A description of the issue, ideally with a minimal reproducer.
- Whether the issue has been disclosed anywhere else.

## Response expectations

- **Acknowledgement:** within 48 hours of receipt.
- **Initial assessment:** within 7 days.
- **Fix or mitigation timeline:** communicated once the assessment is complete.
  Critical issues are prioritized; lower-severity issues are scheduled into the
  next reasonable release.
- **Public disclosure:** coordinated with the reporter. The default is to
  publish a security advisory and CHANGELOG entry once a fix is available.

There is no bug bounty program. Credit for reports is offered in the security
advisory and CHANGELOG unless the reporter prefers to remain anonymous.

## Supported versions

Only the latest minor release receives security fixes. `mimir` is pre-1.0; minor
releases may include breaking changes, and users are encouraged to stay close to
the latest release. Backports to older minors are not guaranteed.

| Version      | Supported |
| ------------ | --------- |
| Latest minor | Yes       |
| Older minors | No        |

## What a token opens

| Token | Endpoint | What it can do |
| --- | --- | --- |
| Paired device | `/trpc` | Everything the CLI can. |
| Paired device | `/device/mcp` | Read and change every project, as a `manage` access grant can. No inbox or briefs. |
| Access grant | `/mcp` | What the grant allows, in its projects. |

Each endpoint refuses the other kind of token as it refuses a dead one. A proxy that
forwards `/mcp` alone therefore admits access grants and no device token. Keep
`/device/mcp` and `/trpc` on the private network. The console has no sign-in, and
no token protects it.

Each paired machine keeps its token in `credentials.toml`, which only its owner can
read. If a token may have leaked, unpair the device: the host refuses the token on
its next request.

## Scope

In scope:

- The `mimir` CLI binary and its MCP server (`mimir mcp`).
- The host's authentication of device tokens and access grants, at `/trpc`,
  `/device/mcp`, and `/mcp`.
- The published shell installer (`install.sh`) and binary release artifacts.

Out of scope:

- Vulnerabilities in dependencies that are already publicly tracked (file those
  upstream; we will pick up the fix on the next release).
- Issues that require an attacker who already has write access to a user's
  filesystem or shell.
