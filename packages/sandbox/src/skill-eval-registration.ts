/**
 * How an evaluation registers the board's MCP server with an agent, and tells
 * the client when to load the server's tools.
 */
import type { Harness } from './skill-eval-sandbox';
import { MCP_SERVER } from './skill-eval-transcript';
import type { Loading } from './skill-eval-usage';

/**
 * The board's server: a binary whose `mimir mcp` to start, or the host's
 * endpoint. No command line holds the endpoint's token: Claude reads it from
 * `claudeConfig`, a file of {@link endpointConfig}, and Codex from
 * {@link GRANT_VARIABLE}.
 */
export type BoardServer = string | { url: string; claudeConfig: string };

export const GRANT_VARIABLE = 'MIMIR_GRANT_TOKEN';

/** Claude's configuration for the host's endpoint. */
export function endpointConfig(url: string, token: string): string {
  const server = { headers: { Authorization: `Bearer ${token}` }, type: 'http', url };
  return JSON.stringify({ mcpServers: { [MCP_SERVER]: server } });
}

/** The agent's registration of the board's server, under one name for either server. */
export function mcpServerArgs(harness: Harness, server: BoardServer): string[] {
  if (harness === 'claude') {
    if (typeof server !== 'string') {
      return ['--mcp-config', server.claudeConfig];
    }
    const config = { mcpServers: { [MCP_SERVER]: { args: ['mcp'], command: server } } };
    return ['--mcp-config', JSON.stringify(config)];
  }
  // JSON strings and arrays are valid TOML values.
  const settings: [string, unknown][] =
    typeof server === 'string'
      ? [
          ['command', server],
          ['args', ['mcp']],
          ['env_vars', ['HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy']],
        ]
      : [
          ['url', server.url],
          ['bearer_token_env_var', GRANT_VARIABLE],
        ];
  const args = settings.flatMap(([key, value]) => [
    '-c',
    `mcp_servers.${MCP_SERVER}.${key}=${JSON.stringify(value)}`,
  ]);
  // The agent's own commands have no use for the token.
  return typeof server === 'string'
    ? args
    : [...args, '-c', `shell_environment_policy.exclude=["${GRANT_VARIABLE}"]`];
}

/**
 * The client's own switch for loading MCP tools, set for both modes so that
 * neither depends on a default.
 *
 * - Claude Code reads `ENABLE_TOOL_SEARCH`. Off, it also loads its own rarely
 *   used tools up front.
 * - Codex holds every MCP tool back for a model that calls tools from scripts,
 *   except in the namespaces it is told to give directly.
 */
export function loadingSettings(
  harness: Harness,
  loading: Loading,
): { args: string[]; env: Record<string, string> } {
  const upfront = loading === 'upfront';
  if (harness === 'claude') {
    return { args: [], env: { ENABLE_TOOL_SEARCH: String(!upfront) } };
  }
  const namespaces = upfront ? [`mcp__${MCP_SERVER}`] : [];
  return {
    args: [
      '-c',
      `features.code_mode.direct_only_tool_namespaces=${JSON.stringify(namespaces)}`,
      // The operator's login carries their ChatGPT apps, which are MCP servers too.
      '--disable',
      'apps',
      // Without this, Codex runs on without a server that failed to start.
      '-c',
      `mcp_servers.${MCP_SERVER}.required=true`,
    ],
    env: {},
  };
}

export function effortArgs(harness: Harness, effort: string): string[] {
  return harness === 'claude'
    ? ['--effort', effort]
    : ['-c', `model_reasoning_effort=${JSON.stringify(effort)}`];
}
