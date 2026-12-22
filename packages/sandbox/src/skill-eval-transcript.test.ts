import { expect, test } from 'bun:test';

import { application } from '../../cli/src/application';
import { MCP_LANE_CHECKS, SHELL_ONLY } from './skill-eval-scenarios';
import type { Evidence } from './skill-eval-scenarios';
import { parseClaudeStream, parseCodexStream, transcriptCalls } from './skill-eval-transcript';

const stream = (...events: unknown[]): string => events.map((e) => JSON.stringify(e)).join('\n');
const claudeUse = (name: string, input: unknown) => ({
  message: { content: [{ input, name, type: 'tool_use' }] },
  type: 'assistant',
});
const codexItem = (item: Record<string, unknown>) => ({ item, type: 'item.completed' });

test('a Claude transcript keeps shell and mimir tool steps in the order the agent took them', () => {
  const transcript = parseClaudeStream(
    stream(
      claudeUse('Bash', { command: 'mimir bind' }),
      claudeUse('mcp__mimir__task_status', { action: 'start', id: 'QEV-2', session: 's1' }),
      claudeUse('mcp__other__task_status', { action: 'start', id: 'QEV-2' }),
      claudeUse('Bash', { command: 'mimir done QEV-2' }),
    ),
  );
  expect(transcript.commands).toEqual(['mimir bind', 'mimir done QEV-2']);
  expect(transcriptCalls(transcript).map((c) => [c.via, c.verb, c.args[0]])).toEqual([
    ['shell', 'bind', undefined],
    ['mcp', 'start', 'QEV-2'],
    ['shell', 'done', 'QEV-2'],
  ]);
});

test('a Codex transcript records the completed calls on the mimir server only', () => {
  const transcript = parseCodexStream(
    stream(
      {
        item: { arguments: {}, server: 'mimir', tool: 'next', type: 'mcp_tool_call' },
        type: 'item.started',
      },
      codexItem({
        arguments: { project: 'QEV' },
        server: 'mimir',
        tool: 'overview',
        type: 'mcp_tool_call',
      }),
      codexItem({ arguments: {}, server: 'docs', tool: 'search', type: 'mcp_tool_call' }),
      codexItem({ command: 'mimir version', type: 'command_execution' }),
    ),
  );
  expect(transcriptCalls(transcript).map((c) => [c.via, c.verb, c.args])).toEqual([
    ['mcp', 'overview', ['--project', 'QEV']],
    ['shell', 'version', []],
  ]);
});

test('a tool call reads as a check reads a shell call: the action, the record, then its fields', () => {
  const calls = transcriptCalls(
    parseClaudeStream(
      stream(
        claudeUse('mcp__mimir__create', { parent: 'QEV-1', title: 'Fix it', type: 'task' }),
        claudeUse('mcp__mimir__task_status', {
          action: 'start',
          id: 'QEV-2',
          workerHarness: 'claude',
          workerSession: 'w1',
        }),
        claudeUse('mcp__mimir__get', { facets: ['history', 'deps'], id: 'QEV-2' }),
        claudeUse('mcp__mimir__scratchpad', { action: 'checkpoint', content: 'x', id: 'b3c1' }),
        claudeUse('mcp__mimir__help', { action: 'start', tool: 'task_status' }),
      ),
    ),
  );
  expect(calls.map((c) => [c.verb, c.sub, c.args, c.help])).toEqual([
    ['create', 'task', ['--parent', 'QEV-1', '--title', 'Fix it'], false],
    ['start', undefined, ['QEV-2', '--worker-harness', 'claude', '--worker-session', 'w1'], false],
    ['get', undefined, ['QEV-2', '--facets', 'history', '--facets', 'deps'], false],
    ['scratch', 'checkpoint', ['b3c1', '--content', 'x'], false],
    ['start', undefined, ['--tool', 'task_status'], true],
  ]);
});

const laneCheck = (shell: string[]): boolean | Promise<boolean> => {
  const transcript = parseClaudeStream(
    stream(...shell.map((command) => claudeUse('Bash', { command }))),
  );
  const [check] = MCP_LANE_CHECKS;
  return check?.test({ calls: transcriptCalls(transcript) } as Evidence) ?? false;
};

test('the MCP lane fails a shell call a tool covers', async () => {
  expect(await laneCheck(['mimir overview -f records'])).toBe(false);
  expect(await laneCheck(['ID=$(mimir create task "A" --parent QEV-1 -f ids)'])).toBe(false);
  expect(await laneCheck(['mimir scratch get b3c1'])).toBe(false);
});

test('the MCP lane allows what no tool covers, and help lookups, in the shell', async () => {
  // A renamed command would silently lose its place here.
  const commands = new Set(application.inspect().root.children.map(({ name }) => name));
  expect([...SHELL_ONLY].filter((name) => !commands.has(name))).toEqual([]);
  expect(await laneCheck(['mimir inbox', 'mimir read QEV-2', 'mimir get QEV-b1'])).toBe(true);
  expect(await laneCheck(['command -v mimir', 'mimir bind', 'mimir doctor', 'mimir version'])).toBe(
    true,
  );
  expect(await laneCheck(['mimir store export board.json', 'mimir start --help'])).toBe(true);
});
