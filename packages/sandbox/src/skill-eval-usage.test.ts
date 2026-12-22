import { expect, test } from 'bun:test';

import { observeClaude, observeCodex } from './skill-eval-usage';

/*
 * The samples are recorded runs of Claude Code 2.1.355 and codex-cli 0.179.0,
 * cut to the events and fields that are read.
 */

const stream = (...events: unknown[]): string => events.map((e) => JSON.stringify(e)).join('\n');

const init = (...tools: string[]) => ({ subtype: 'init', tools, type: 'system' });
const claudeRequest = (id: string, [fresh, written, read]: number[], call: [string, string]) => ({
  message: {
    content: [{ id: call[0], input: {}, name: call[1], type: 'tool_use' }],
    id,
    model: 'claude-sonnet-5-6',
    usage: {
      cache_creation_input_tokens: written,
      cache_read_input_tokens: read,
      input_tokens: fresh,
      output_tokens: 25,
    },
  },
  parent_tool_use_id: null,
  type: 'assistant',
});
const claudeResult = {
  modelUsage: {
    'claude-sonnet-5-6': {
      cacheCreationInputTokens: 37_892,
      cacheReadInputTokens: 148_754,
      inputTokens: 1295,
      outputTokens: 1181,
    },
  },
  type: 'result',
};

test('a Claude run counts cached input, and a request once however many blocks it has', () => {
  const observed = observeClaude(
    stream(
      init('Bash', 'ToolSearch', 'mcp__mimir__next', 'mcp__mimir__done'),
      claudeRequest('msg_1', [2, 19_138, 0], ['t1', 'ToolSearch']),
      claudeRequest('msg_2', [4, 3814, 19_138], ['t2', 'mcp__mimir__overview']),
      claudeRequest('msg_2', [4, 3814, 19_138], ['t3', 'mcp__mimir__done']),
      {
        message: { content: [{ is_error: true, tool_use_id: 't3', type: 'tool_result' }] },
        type: 'user',
      },
      claudeResult,
    ),
  );
  expect(observed).toEqual({
    boardCalls: 2,
    boardRefusals: 1,
    disconnected: undefined,
    loading: 'ondemand',
    toolCalls: 3,
    usage: { firstTurnInputTokens: 19_140, inputTokens: 187_941, outputTokens: 1181, turns: 2 },
  });
});

test('Claude without its tool search has every tool up front', () => {
  expect(observeClaude(stream(init('Bash', 'mcp__mimir__next'))).loading).toBe('upfront');
});

test('a Claude run that lists no board tool, or stopped before its result, says so', () => {
  const observed = observeClaude(
    stream(init('Bash', 'ToolSearch'), claudeRequest('msg_1', [2, 19_138, 0], ['t1', 'Bash'])),
  );
  expect(observed.disconnected).toBe('Claude listed no tool of the board’s server');
  expect(observed.usage).toBeUndefined();
});

const codexCount = (total: number[], last: number[]) => ({
  payload: {
    info: {
      last_token_usage: { input_tokens: last[0], total_tokens: last[1] },
      total_token_usage: { input_tokens: total[0], total_tokens: total[1] },
    },
    type: 'token_count',
  },
  type: 'event_msg',
});
const codexWorld = (state: unknown) => ({ payload: { full: true, state }, type: 'world_state' });
const codexItem = (item: Record<string, unknown>) => ({ item, type: 'item.completed' });
const codexDone = {
  type: 'turn.completed',
  usage: { cached_input_tokens: 87_644, input_tokens: 102_480, output_tokens: 148 },
};
const upfront = codexWorld({
  tools: { goals: '' },
  top_level_tools: { 'functions.exec': 'a', 'mcp__mimir.done': 'b' },
});

test('a Codex run takes its totals from the stream and its requests from the session log', () => {
  const observed = observeCodex(
    stream(
      codexItem({ message: 'Falling back from WebSockets', type: 'error' }),
      codexItem({ server: 'mimir', status: 'completed', tool: 'get', type: 'mcp_tool_call' }),
      codexItem({ server: 'mimir', status: 'failed', tool: 'done', type: 'mcp_tool_call' }),
      codexItem({ command: 'ls', type: 'command_execution' }),
      codexItem({ tool: 'exec', type: 'tool_call' }),
      codexItem({ text: 'Done.', type: 'agent_message' }),
      codexDone,
    ),
    stream(
      upfront,
      codexCount([20_231, 20_277], [20_231, 20_277]),
      codexCount([20_231, 20_277], [20_231, 20_277]),
      codexCount([40_619, 40_688], [20_388, 20_411]),
    ),
  );
  expect(observed).toEqual({
    boardCalls: 2,
    boardRefusals: 1,
    disconnected: undefined,
    loading: 'upfront',
    toolCalls: 3,
    usage: { firstTurnInputTokens: 20_231, inputTokens: 102_480, outputTokens: 148, turns: 2 },
  });
});

test('Codex names a server whose tools it held back, and none that never connected', () => {
  const held = codexWorld({
    tools: { mcp__mimir: '' },
    top_level_tools: { 'functions.exec': 'a' },
  });
  expect(observeCodex('', stream(held)).loading).toBe('ondemand');
  const absent = observeCodex(stream(codexDone), stream(codexWorld({ tools: { goals: '' } })));
  expect(absent.loading).toBeUndefined();
  expect(absent.disconnected).toBe('Codex listed no tool of the board’s server');
  expect(absent.usage).toBeUndefined();
});
