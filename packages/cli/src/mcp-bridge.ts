/**
 * `mimir mcp`: one stdio MCP server that passes each request to the paired
 * host's `/device/mcp` and prints its answer. The host owns the tools, their schemas,
 * and the instructions; the bridge adds which project the clone is bound to,
 * and answers with the remedy when the host cannot answer. It sends each
 * message once, so a write whose answer was lost is never repeated.
 *
 * Loom's `mcp()` declares the command, with `install`, `uninstall`, and
 * `config` under it. This plugin takes the serving over before Loom's own
 * server, which would serve no tools, can start.
 */
import { Command, plugin } from '@loomcli/core';
import type { Host, Middleware, Plugin } from '@loomcli/core';
import { MimirError } from '@mimir/contract';

import { MimirUsageError } from './failures';
import type { BindingCheck } from './machine';

/** A failure after which the host may still have carried the request out. */
export class LostAnswerError extends MimirError {
  constructor(message: string, hint: string) {
    super('invariant', message, hint);
    this.name = 'LostAnswerError';
  }
}

/** Sends one MCP request to the paired host, once, and resolves its JSON-RPC answer. */
export type McpSend = (body: string, signal: AbortSignal) => Promise<object>;

export type BridgePorts = {
  send: McpSend;
  /** What the clone says about its project; `notify` hears an auto-bind. */
  binding?: (notify: (line: string) => void) => Promise<BindingCheck>;
};

type RequestId = number | string;
type McpRequest = { id: RequestId; method: string; body: string };

/**
 * How long the host has to answer. A client gives a call about a minute and a
 * starting server about ten seconds, in which it makes three requests; past
 * that it gives up with no reason the agent can read.
 */
const CALL_TIMEOUT_MS = 50_000;
const START_TIMEOUT_MS = 2500;

const METHOD_NOT_FOUND = -32_601;
const INVALID_REQUEST = -32_600;
const PARSE_ERROR = -32_700;

/** The protocol revision to answer with when the client named none. */
const FALLBACK_REVISION = '2025-06-18';

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;

const toObject = (value: unknown): object =>
  typeof value === 'object' && value !== null ? value : {};

/** The bridge announces the host's tools when a host that could not list them is back. */
const CAPABILITIES = { tools: { listChanged: true } };

const answer = (id: RequestId, result: object): object => ({ id, jsonrpc: '2.0', result });
const failure = (id: RequestId | null, code: number, message: string): object => ({
  error: { code, message },
  id,
  jsonrpc: '2.0',
});

/** What went wrong and what to do, for a request that got no answer from the host. */
function refusalOf(error: unknown): { code: string; hints: string[]; message: string } {
  if (error instanceof MimirError) {
    const { code, hint, message } = error;
    return { code, hints: hint === undefined ? [] : [hint], message };
  }
  return {
    code: 'internal',
    hints: ['run mimir doctor on this machine'],
    message: 'the mimir MCP server could not pass the request to the host',
  };
}

const UNCERTAIN =
  'the call may have been carried out: if it writes, read the record before you send it again';

/** A failed tool call as the host words a refused one, so the agent reads it and can go on. */
function failedCall(id: RequestId, error: unknown): object {
  const refusal = refusalOf(error);
  const hints = error instanceof LostAnswerError ? [UNCERTAIN, ...refusal.hints] : refusal.hints;
  return answer(id, {
    content: [{ text: [refusal.message, ...hints].join('\n'), type: 'text' }],
    isError: true,
    structuredContent: { failure: { ...refusal, hints } },
  });
}

/** What the agent is told about the clone it started in, since every tool takes its project by name. */
async function boundTo(
  { binding }: BridgePorts,
  notify: (line: string) => void,
  signal: AbortSignal,
): Promise<string> {
  // A plugin can start its server in the plugin cache. Only its session hook
  // sees the workspace. Never look up the server's remote or auto-bind it.
  if (!binding) {
    return 'Only use these tools when explicitly requested or directed by the Mimir routing table. Without it, do not infer a project or check binding.';
  }
  const here = 'The directory this session started in';
  const given = Promise.withResolvers<never>();
  signal.addEventListener('abort', () => given.reject(signal.reason), { once: true });
  try {
    // An unbound clone asks the host which project its remote names, and the host may not answer.
    const found = await Promise.race([binding(notify), given.promise]);
    if (found.state === 'bound') {
      return `${here} is bound to the project ${found.key}: use it as the project unless the work names another.`;
    }
    return found.reason === 'ambiguous'
      ? `${here} is bound to no project, and its Git remote matches ${found.candidates.join(', ')}: ask which one to use.`
      : `${here} is bound to no project: choose one from projects, or ask which one to use.`;
  } catch {
    return `${here} may be bound to a project, but which one could not be read: run mimir bind there to see it.`;
  }
}

/**
 * The host's own `help`, listed alone while the host cannot list its tools. A
 * client shows its agent nothing of a server with no tools, so this carries the
 * remedy, and a call to it finds out whether the host is back.
 */
const standIn = (problem: string): object => ({
  annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: true },
  description: `Mimir's tools could not be loaded: ${problem}. Once that is fixed, call this to load them; if they do not appear, connect the mimir MCP server again or start a new session.`,
  inputSchema: { additionalProperties: false, properties: {}, type: 'object' },
  name: 'help',
});

const sentence = ({ hints, message }: { hints: string[]; message: string }): string =>
  [message, ...hints].join('; ');

/** The host's answer to `initialize` with the binding added, or one that says what is wrong. */
async function initialize(
  ports: BridgePorts,
  { body, id }: McpRequest,
  params: unknown,
  { notify, signal }: { notify: (line: string) => void; signal: AbortSignal },
): Promise<object> {
  const bound = boundTo(ports, notify, signal);
  try {
    const answered = await ports.send(body, signal);
    const result = field(answered, 'result');
    if (typeof result !== 'object' || result === null) {
      return answered;
    }
    const instructions = [field(result, 'instructions'), await bound].filter(
      (part) => typeof part === 'string',
    );
    const capabilities = { ...toObject(field(result, 'capabilities')), ...CAPABILITIES };
    return {
      ...answered,
      result: { ...result, capabilities, instructions: instructions.join(' ') },
    };
  } catch (error) {
    const requested = field(params, 'protocolVersion');
    return answer(id, {
      capabilities: CAPABILITIES,
      instructions: `Mimir cannot be used yet: ${sentence(refusalOf(error))}. ${await bound}`,
      protocolVersion: typeof requested === 'string' ? requested : FALLBACK_REVISION,
      serverInfo: { name: 'mimir', version: 'unavailable' },
    });
  }
}

/** The lines of a byte stream. A JSON message may hold any other line separator raw. */
async function* linesOf(input: AsyncIterable<Buffer | string>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of input) {
    rest += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  yield rest;
}

const isId = (value: unknown): value is RequestId =>
  typeof value === 'string' || typeof value === 'number';

/** Serve one client until its input ends, answering each request as the host does. */
export async function serveBridge(
  ports: BridgePorts,
  {
    notify,
    signal,
    stdin,
    stdout,
  }: Pick<Host, 'stdin' | 'stdout'> & { notify: (line: string) => void; signal: AbortSignal },
): Promise<void> {
  const running = new Map<RequestId, AbortController>();
  const answers = new Set<Promise<void>>();
  // Whether the client's list is the stand-in, which the host's own list then replaces.
  let standingIn = false;
  const write = (message: object) => stdout.write(`${JSON.stringify(message)}\n`);

  const answerTo = async (request: McpRequest, params: unknown, cancel: AbortSignal) => {
    const { body, id, method } = request;
    if (method === 'ping') {
      return answer(id, {});
    }
    const limit = AbortSignal.timeout(method === 'tools/call' ? CALL_TIMEOUT_MS : START_TIMEOUT_MS);
    const until = AbortSignal.any([cancel, limit]);
    if (method === 'initialize') {
      return initialize(ports, request, params, { notify, signal: until });
    }
    try {
      const reply = await ports.send(body, until);
      if (standingIn && (method === 'tools/list' || method === 'tools/call')) {
        standingIn = false;
        if (method === 'tools/call') {
          write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
        }
      }
      return reply;
    } catch (error) {
      if (method === 'tools/call') {
        return failedCall(id, error);
      }
      const problem = sentence(refusalOf(error));
      if (method === 'tools/list') {
        standingIn = true;
        return answer(id, { tools: [standIn(problem)] });
      }
      return failure(id, METHOD_NOT_FOUND, problem);
    }
  };

  const take = (line: string): void => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      write(failure(null, PARSE_ERROR, 'the message is not valid JSON'));
      return;
    }
    const method = field(message, 'method');
    const id = field(message, 'id');
    const params = field(message, 'params');
    if (method === 'notifications/cancelled') {
      const cancelled = field(params, 'requestId');
      if (isId(cancelled)) {
        running.get(cancelled)?.abort();
      }
      return;
    }
    if (typeof method !== 'string' || !isId(id)) {
      // The host keeps no session, so a notification has nothing there to reach.
      if (typeof message !== 'object' || message === null || Array.isArray(message)) {
        write(failure(null, INVALID_REQUEST, 'send one JSON-RPC message on each line'));
      }
      return;
    }
    const cancel = new AbortController();
    running.set(id, cancel);
    const request = { body: line, id, method };
    const respond = async () => {
      const reply = await answerTo(request, params, AbortSignal.any([cancel.signal, signal]));
      running.delete(id);
      answers.delete(responding);
      // A client that cancelled a request expects no answer to it.
      if (!cancel.signal.aborted) {
        // The host leaves the id out of an error it raised before it read the message.
        write({ ...reply, id });
      }
    };
    const responding = respond();
    answers.add(responding);
  };

  const stop = () => stdin.destroy();
  signal.addEventListener('abort', stop, { once: true });
  try {
    for await (const line of linesOf(stdin)) {
      if (line.trim() !== '') {
        take(line);
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  } finally {
    signal.removeEventListener('abort', stop);
  }
  await Promise.all(answers);
}

function serveStdio(ports: BridgePorts, { stderr, stdin, stdout }: Host, signal: AbortSignal) {
  return serveBridge(ports, {
    notify: (line) => stderr.write(`${line}\n`),
    signal,
    stdin,
    stdout,
  });
}

/** A distinct command makes pre-plugin binaries refuse instead of auto-binding a clone. */
export function pluginMcpCommand(send: McpSend) {
  return new Command('plugin-mcp', {
    description: 'Serve Mimir tools for a plugin whose session hook handles project binding.',
    hidden: true,
  }).action(({ host, signal }) => serveStdio({ send }, host, signal));
}

/** The plugin that serves `mimir mcp`, and refuses `mcp --http`, which has no authentication. */
export function mcpBridge(ports: BridgePorts): Plugin {
  const serve: Middleware<Plugin> = async (context) => {
    const { path } = context.command;
    if (path.length !== 1 || path[0] !== 'mcp' || context.request === null) {
      await context.next();
      return;
    }
    if (context.request.options.http !== undefined) {
      throw new MimirUsageError(
        'mimir serves MCP over stdin and stdout only; run mimir mcp without --http',
      );
    }
    await serveStdio(ports, context.host, context.signal);
  };
  return plugin('@mimir/cli/mcp-bridge', {
    middleware: { activate: 'always', load: () => Promise.resolve({ default: serve }) },
  });
}
