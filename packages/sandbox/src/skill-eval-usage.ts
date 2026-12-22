/**
 * What a run cost in context, read from the usage each client reports, and
 * which way the client loaded its MCP tools. Claude reports usage on its event
 * stream. Codex's stream has only a total, so its per-request numbers come from
 * the session log it writes to `CODEX_HOME`.
 */
import { events, MCP_SERVER, record, text } from './skill-eval-transcript';

/** How a client loads MCP tools: every definition in the first request, or each when wanted. */
export type Loading = 'upfront' | 'ondemand';

export type Usage = {
  /** Input tokens over every request of the run, with cached input counted. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens of the first request: what the client costs before any work. */
  firstTurnInputTokens: number;
  /** Requests to the model in the main conversation. */
  turns: number;
};

export type Observed = {
  /** Absent when the client reported no usage, as when it was stopped. */
  usage?: Usage;
  /** Absent when the client did not say, as when it was stopped at once. */
  loading?: Loading;
  /** Why the board's tools were not there to use; absent when they were. */
  disconnected?: string;
  /** Tool calls of every kind. */
  toolCalls: number;
  /** Calls to the board's MCP server, and how many of them it refused. */
  boardCalls: number;
  boardRefusals: number;
};

type Event = Record<string, unknown>;

const BOARD_PREFIX = `mcp__${MCP_SERVER}__`;

const list = (value: unknown): Event[] => (Array.isArray(value) ? value.map(record) : []);
const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

const claudeInput = (usage: Event): number =>
  count(usage.input_tokens) +
  count(usage.cache_creation_input_tokens) +
  count(usage.cache_read_input_tokens);

/** The run's totals over every model, which count a subagent's requests too. */
function claudeTotals(result: Event | undefined): { input: number; output: number } {
  const totals = { input: 0, output: 0 };
  for (const model of Object.values(record(result?.modelUsage)).map(record)) {
    totals.input +=
      count(model.inputTokens) +
      count(model.cacheCreationInputTokens) +
      count(model.cacheReadInputTokens);
    totals.output += count(model.outputTokens);
  }
  return totals;
}

export function observeClaude(stream: string): Observed {
  const all = events(stream);
  const init = all.find((event) => event.type === 'system' && event.subtype === 'init');
  const result = all.findLast((event) => event.type === 'result');
  // One request is several events, one per content block, under one message id.
  // A subagent's requests carry the tool call that started it.
  const requests = new Map<string, Event>();
  const calls = new Map<string, string>();
  const refused = new Set<string>();
  for (const event of all) {
    const message = record(event.message);
    for (const block of list(message.content)) {
      if (event.type === 'assistant' && block.type === 'tool_use') {
        calls.set(text(block.id), text(block.name));
      } else if (block.type === 'tool_result' && block.is_error === true) {
        refused.add(text(block.tool_use_id));
      }
    }
    const main = event.type === 'assistant' && typeof event.parent_tool_use_id !== 'string';
    if (main && message.model !== '<synthetic>') {
      requests.set(text(message.id), record(message.usage));
    }
  }
  const [first] = requests.values();
  const total = claudeTotals(result);
  const board = [...calls].filter(([, name]) => name.startsWith(BOARD_PREFIX));
  const tools = Array.isArray(init?.tools) ? init.tools.map(text) : [];
  return {
    boardCalls: board.length,
    boardRefusals: board.filter(([id]) => refused.has(id)).length,
    disconnected: tools.some((name) => name.startsWith(BOARD_PREFIX))
      ? undefined
      : 'Claude listed no tool of the board’s server',
    // Claude offers its tool search exactly when it holds definitions back.
    loading: init && (tools.includes('ToolSearch') ? 'ondemand' : 'upfront'),
    toolCalls: calls.size,
    usage:
      first === undefined || total.input === 0
        ? undefined
        : {
            firstTurnInputTokens: claudeInput(first),
            inputTokens: total.input,
            outputTokens: total.output,
            turns: requests.size,
          },
  };
}

/** Codex's stream items that are no action: prose, and the script around the calls it makes. */
const CODEX_OTHER = new Set(['agent_message', 'error', 'reasoning', 'todo_list', 'tool_call']);

/** `log` is the run's session log, without which only the totals are known. */
export function observeCodex(stream: string, log: string): Observed {
  const items = events(stream)
    .filter((event) => event.type === 'item.completed')
    .map((event) => record(event.item));
  const board = items.filter((item) => item.type === 'mcp_tool_call' && item.server === MCP_SERVER);
  const total = record(events(stream).findLast((event) => event.type === 'turn.completed')?.usage);
  const payloads = events(log).map((event) => record(event.payload));
  // The log can repeat a count; a request is one that moved the total.
  const requests = new Map<number, Event>();
  for (const { info, type } of payloads) {
    const used = record(record(info).total_token_usage);
    if (type === 'token_count' && count(used.total_tokens) > 0) {
      const key = count(used.total_tokens);
      requests.set(key, requests.get(key) ?? record(record(info).last_token_usage));
    }
  }
  const [first] = requests.values();
  const loading = codexLoading(events(log));
  return {
    boardCalls: board.length,
    boardRefusals: board.filter(
      (item) => item.status === 'failed' || record(item.result).isError === true,
    ).length,
    disconnected: loading === undefined ? 'Codex listed no tool of the board’s server' : undefined,
    loading,
    toolCalls: items.filter((item) => !CODEX_OTHER.has(text(item.type))).length,
    usage:
      first === undefined || count(total.input_tokens) === 0
        ? undefined
        : {
            firstTurnInputTokens: count(first.input_tokens),
            inputTokens: count(total.input_tokens),
            outputTokens: count(total.output_tokens),
            turns: requests.size,
          },
  };
}

/**
 * Codex records the tools it gave the model directly, and the servers whose
 * tools it held back, at the start of the conversation.
 */
function codexLoading(log: readonly Event[]): Loading | undefined {
  const world = log.find((event) => event.type === 'world_state');
  const state = record(record(world?.payload).state);
  const server = `mcp__${MCP_SERVER}`;
  if (Object.keys(record(state.top_level_tools)).some((name) => name.startsWith(`${server}.`))) {
    return 'upfront';
  }
  return server in record(state.tools) ? 'ondemand' : undefined;
}
