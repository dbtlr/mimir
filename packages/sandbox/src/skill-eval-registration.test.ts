import { expect, test } from 'bun:test';

import { agentCommand } from './skill-eval';
import { endpointConfig, loadingSettings } from './skill-eval-registration';
import type { BoardServer } from './skill-eval-registration';
import type { Harness } from './skill-eval-sandbox';
import type { Loading } from './skill-eval-usage';

const HOST: BoardServer = { claudeConfig: '/run/mcp.json', url: 'http://mimir.invalid/mcp' };
const CLI: BoardServer = '/run/server/mimir';

const compared = (harness: Harness, server: BoardServer) =>
  agentCommand(harness, 'do it', 'some-model', '/run', server, {
    effort: 'low',
    loading: 'upfront',
  });

/** Codex's `-c key=value` settings as the TOML it reads them as. */
const codexSettings = (args: readonly string[]) =>
  Bun.TOML.parse(args.filter((_, i) => args[i - 1] === '-c').join('\n'));

const claudeConfig = (args: readonly string[]) => args[args.indexOf('--mcp-config') + 1] ?? '';
const codexLoading = (loading: Loading) => codexSettings(loadingSettings('codex', loading).args);

test('Claude gets one server from the arguments, whichever set it is', () => {
  const cli = compared('claude', CLI);
  expect(JSON.parse(claudeConfig(cli))).toEqual({
    mcpServers: { mimir: { args: ['mcp'], command: CLI } },
  });
  const host = compared('claude', HOST);
  expect(claudeConfig(host)).toBe('/run/mcp.json');
  for (const args of [cli, host]) {
    expect(args).toContain('--strict-mcp-config');
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual([
      '--effort',
      'low',
    ]);
  }
});

test('Claude’s endpoint file carries the grant’s token', () => {
  expect(JSON.parse(endpointConfig('http://127.0.0.1:1/mcp', 'secret'))).toEqual({
    mcpServers: {
      mimir: {
        headers: { Authorization: 'Bearer secret' },
        type: 'http',
        url: 'http://127.0.0.1:1/mcp',
      },
    },
  });
});

test('Codex reaches the endpoint by the proxy name, and keeps the token from its shell', () => {
  const args = compared('codex', HOST);
  expect(codexSettings(args)).toMatchObject({
    mcp_servers: {
      mimir: {
        bearer_token_env_var: 'MIMIR_GRANT_TOKEN',
        required: true,
        url: 'http://mimir.invalid/mcp',
      },
    },
    model_reasoning_effort: 'low',
    permissions: { eval: { network: { domains: { 'mimir.invalid': 'allow' } } } },
    shell_environment_policy: { exclude: ['MIMIR_GRANT_TOKEN'] },
  });
  // The operator's ChatGPT apps are MCP servers too.
  expect(args[args.indexOf('--disable') + 1]).toBe('apps');
});

test('each client’s loading switch is set in both modes', () => {
  expect(loadingSettings('claude', 'upfront').env).toEqual({ ENABLE_TOOL_SEARCH: 'false' });
  expect(loadingSettings('claude', 'ondemand').env).toEqual({ ENABLE_TOOL_SEARCH: 'true' });
  expect(codexLoading('upfront')).toMatchObject({
    features: { code_mode: { direct_only_tool_namespaces: ['mcp__mimir'] } },
  });
  expect(codexLoading('ondemand')).toMatchObject({
    features: { code_mode: { direct_only_tool_namespaces: [] } },
  });
});

test('the skill lanes keep the arguments they had', () => {
  const codex = agentCommand('codex', 'do it', undefined, '/run', CLI);
  expect(codex).toContain('--ephemeral');
  expect(codex).not.toContain('--disable');
  expect(codexSettings(codex)).not.toHaveProperty('features');
  expect(agentCommand('claude', 'do it', undefined, '/run')).not.toContain('--mcp-config');
});
