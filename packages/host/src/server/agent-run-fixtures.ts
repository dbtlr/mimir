// Shared test seam module, not a test body: its stand-ins narrow SDK types as the tests do.
// oxlint-disable typescript/no-unsafe-type-assertion
import type {
  HookCallback,
  McpSdkServerConfigWithInstance,
  Options,
  SDKMessage,
  SyncHookJSONOutput,
} from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { RunQuery } from './agent-runner';

/*
 * A scripted SDK stream in place of Claude Code, for the runner's tests: a
 * script sees the run's options and prompt, asks the run's real gate about a
 * tool call, calls the run's real grant through an MCP client, and yields the
 * messages Claude Code would stream.
 */

/** The model the scripted messages name. */
export const MODEL = 'claude-opus-5-5';

/** What a script can see and do while its run streams. */
export type ScriptContext = {
  options: Options;
  prompt: string;
  /** Resolves when the runner aborts the run. */
  aborted: Promise<void>;
  /** Ask the gate about one tool call from the main agent. */
  gate: (tool: string, input: Record<string, unknown>) => Promise<'allow' | 'deny'>;
  /** Ask the gate about one main-agent call and answer its whole output. */
  ask: (tool: string, input: Record<string, unknown>) => Promise<SyncHookJSONOutput>;
  /** Call one grant tool through a real MCP client; whether it was refused. */
  grant: (tool: string, args: Record<string, unknown>) => Promise<{ refused: boolean }>;
};
export type Script = (context: ScriptContext) => AsyncGenerator<SDKMessage>;

/** A stand-in for the SDK's query: it runs `script` and ends with an error once aborted, as the SDK does. */
export function scriptedQuery(script: Script) {
  const calls: { prompt: string; options: Options }[] = [];
  const query: RunQuery = ({ options, prompt }) => {
    calls.push({ options, prompt });
    const signal = options.abortController?.signal;
    if (signal === undefined) {
      throw new Error('the runner must pass an abort controller');
    }
    const { promise: aborted, resolve: onAbort } = Promise.withResolvers<void>();
    signal.addEventListener('abort', () => onAbort(), { once: true });
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0] as HookCallback;
    const ask: ScriptContext['ask'] = async (tool, input) =>
      (await hook(
        {
          cwd: options.cwd ?? '',
          hook_event_name: 'PreToolUse',
          permission_mode: 'dontAsk',
          session_id: 's',
          tool_input: input,
          tool_name: tool,
          tool_use_id: 't',
          transcript_path: '',
        },
        't',
        { signal: new AbortController().signal },
      )) as SyncHookJSONOutput;
    const context: ScriptContext = {
      aborted,
      ask,
      gate: async (tool, input) => {
        const answer = await hook(
          {
            cwd: options.cwd ?? '',
            hook_event_name: 'PreToolUse',
            permission_mode: 'dontAsk',
            session_id: 's',
            tool_input: input,
            tool_name: tool,
            tool_use_id: 't',
            transcript_path: '',
          },
          't',
          { signal: new AbortController().signal },
        );
        const output = answer as { hookSpecificOutput: { permissionDecision: 'allow' | 'deny' } };
        return output.hookSpecificOutput.permissionDecision;
      },
      grant: async (tool, args) => {
        const server = Object.values(options.mcpServers ?? {})[0] as McpSdkServerConfigWithInstance;
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
        await server.instance.connect(serverSide);
        const client = new Client({ name: 'runner-test', version: '1.0.0' });
        await client.connect(clientSide);
        const answer = await client.callTool({ arguments: args, name: tool });
        await client.close();
        return { refused: answer.isError === true };
      },
      options,
      prompt,
    };
    return (async function* stream() {
      for await (const message of script(context)) {
        if (signal.aborted) {
          throw new Error('Claude Code process aborted by user');
        }
        yield message;
      }
      if (signal.aborted) {
        throw new Error('Claude Code process aborted by user');
      }
    })();
  };
  return { calls, query };
}

export type Usage = { input: number; output?: number; read?: number; write?: number };

/** A main-loop assistant message; `agent` makes it a subagent's. */
export function assistant(
  id: string,
  used: Usage,
  extra: Record<string, unknown> = {},
): SDKMessage {
  return {
    message: {
      content: [],
      id,
      model: MODEL,
      role: 'assistant',
      usage: {
        cache_creation_input_tokens: used.write ?? 0,
        cache_read_input_tokens: used.read ?? 0,
        input_tokens: used.input,
        output_tokens: used.output ?? 1,
      },
    },
    parent_tool_use_id: null,
    session_id: 's',
    type: 'assistant',
    uuid: crypto.randomUUID(),
    ...extra,
  } as unknown as SDKMessage;
}

export const modelUsage = (input: number, output: number, read = 0, write = 0) => ({
  cacheCreationInputTokens: write,
  cacheReadInputTokens: read,
  contextWindow: 200_000,
  costUSD: 0.25,
  inputTokens: input,
  maxOutputTokens: 32_000,
  outputTokens: output,
  webSearchRequests: 0,
});

/** A result message. */
export function result(fields: Record<string, unknown> = {}): SDKMessage {
  return {
    duration_api_ms: 1,
    duration_ms: 1,
    is_error: false,
    modelUsage: { [MODEL]: modelUsage(100, 2_000, 50_000, 4_000) },
    num_turns: 3,
    permission_denials: [],
    result: 'Groomed.',
    session_id: 's',
    stop_reason: 'end_turn',
    subtype: 'success',
    total_cost_usd: 1.5,
    type: 'result',
    usage: {},
    uuid: crypto.randomUUID(),
    ...fields,
  } as unknown as SDKMessage;
}
