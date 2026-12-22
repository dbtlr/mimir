/**
 * What an agent did during a skill-eval run, read from its harness's JSON
 * event stream: the shell commands it ran, the calls it made to the `mimir`
 * MCP server, the skills it loaded, and its final reply. Claude
 * (`--output-format stream-json`) and Codex (`exec --json`) each normalize to
 * the same {@link Transcript}.
 */
import type { CommandNode } from '@loomcli/core';

/** One action that can reach Mimir, in the order the agent took it. */
export type Step =
  | { kind: 'shell'; command: string }
  | { kind: 'tool'; tool: string; input: Record<string, unknown> };

export type Transcript = {
  /** Every shell command, which the escape check reads. */
  commands: string[];
  /** Shell commands and `mimir` MCP tool calls, in order. */
  steps: Step[];
  skills: string[];
  finalText: string;
};

/** One `mimir` call: a shell invocation, or an MCP tool call read as the CLI
 * words it stands for. `help` marks a `-h`/`--help` lookup, which reads usage
 * and acts on nothing. */
export type MimirCall = {
  verb: string;
  sub?: string;
  help: boolean;
  command: string;
  args: string[];
  via: 'shell' | 'mcp';
};

/** The MCP server name every eval run registers the sandbox binary under. */
export const MCP_SERVER = 'mimir';
const CLAUDE_TOOL_PREFIX = `mcp__${MCP_SERVER}__`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The JSON objects of an event stream or session log, one per line. */
export function events(stream: string): Record<string, unknown>[] {
  const parsed: Record<string, unknown>[] = [];
  for (const line of stream.split('\n')) {
    try {
      const value: unknown = JSON.parse(line);
      if (isRecord(value)) {
        parsed.push(value);
      }
    } catch {
      // Harnesses interleave non-JSON diagnostics; they carry no actions.
    }
  }
  return parsed;
}

export const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const emptyTranscript = (): Transcript => ({ commands: [], finalText: '', skills: [], steps: [] });

function addShell(transcript: Transcript, command: string): void {
  transcript.commands.push(command);
  transcript.steps.push({ command, kind: 'shell' });
}

export function parseClaudeStream(stream: string): Transcript {
  const transcript = emptyTranscript();
  for (const event of events(stream)) {
    if (event.type === 'result') {
      transcript.finalText = text(event.result);
    }
    if (event.type !== 'assistant') {
      continue;
    }
    const content = record(event.message).content;
    for (const block of Array.isArray(content) ? content : []) {
      const { input, name, type } = record(block);
      if (type !== 'tool_use') {
        continue;
      }
      if (name === 'Bash') {
        addShell(transcript, text(record(input).command));
      } else if (typeof name === 'string' && name.startsWith(CLAUDE_TOOL_PREFIX)) {
        transcript.steps.push({
          input: record(input),
          kind: 'tool',
          tool: name.slice(CLAUDE_TOOL_PREFIX.length),
        });
      } else if (name === 'Skill') {
        transcript.skills.push(text(record(input).skill));
      }
    }
  }
  return transcript;
}

export function parseCodexStream(stream: string): Transcript {
  const transcript = emptyTranscript();
  for (const event of events(stream)) {
    if (event.type !== 'item.completed') {
      continue;
    }
    const item = record(event.item);
    if (item.type === 'command_execution') {
      addShell(transcript, text(item.command));
    } else if (item.type === 'mcp_tool_call' && item.server === MCP_SERVER) {
      transcript.steps.push({ input: record(item.arguments), kind: 'tool', tool: text(item.tool) });
    } else if (item.type === 'agent_message') {
      transcript.finalText = text(item.text);
    }
  }
  return transcript;
}

/**
 * Every `mimir` call at command position: line start, after a control operator
 * or `$(`, after a loop's `do`, or just inside a quoted `sh -c` body.
 * `echo mimir` is not a call.
 * A call's words stay on its own line; a substitution nested in it is its own call.
 */
const CALL =
  /(?:^|&&|\|\||[;|\n(]|\$\(|-[a-z]*c[ \t]+['"])[ \t]*(?:do[ \t]+)?(?:\S*\/)?mimir[ \t]+([a-z][a-z-]*)(?:[ \t]+([^\s'"&|;)]+))?((?:[^\n;&|$)]|\$(?!\())*)/g;
const HELP = /(?:^|\s)(?:-h|--help)(?:$|[\s'"])/;

/** Literal shell words for grading flags; variables stay opaque and are verified in the store. */
function argumentWords(source: string): string[] {
  const words: string[] = [];
  let word = '';
  let quote = '';
  let started = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? '';
    if (ch === '\\' && quote !== "'") {
      word += source[i + 1] ?? '';
      started = true;
      i += 1;
    } else if (ch === quote) {
      quote = '';
    } else if (quote === '' && (ch === '"' || ch === "'")) {
      quote = ch;
      started = true;
    } else if (quote === '' && ch === '#' && !started) {
      break;
    } else if (quote === '' && /\s/.test(ch)) {
      if (started) {
        words.push(word);
      }
      word = '';
      started = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (started) {
    words.push(word);
  }
  return words;
}

/**
 * Calls through a relative path (`./mimir`, `bin/mimir`). The runner cannot
 * tell which binary those reached, so any one is an escape.
 */
export function relativeCalls(commands: readonly string[]): string[] {
  return commands.filter((command) =>
    /(?:^|&&|\|\||[;|\n(]|\$\(|-[a-z]*c[ \t]+['"])[ \t]*(?:do[ \t]+)?(?!\/|~)\S*\/mimir[ \t]/.test(
      command,
    ),
  );
}

export function mimirCalls(commands: readonly string[]): MimirCall[] {
  const calls: MimirCall[] = [];
  for (const command of commands) {
    for (const match of command.matchAll(CALL)) {
      calls.push({
        args: argumentWords(`${match[2] ?? ''}${match[3] ?? ''}`),
        command,
        help: HELP.test(` ${match[2] ?? ''}${match[3] ?? ''}`),
        sub: match[2],
        verb: match[1] ?? '',
        via: 'shell',
      });
    }
  }
  return calls;
}

/**
 * Every place a command could find a `mimir` other than through the agent's
 * PATH: absolute or home-relative paths naming a file called `mimir`, and
 * `mimir` inside each directory a `PATH=` assignment adds. The runner treats
 * any that resolves to an executable other than the sandbox's as an escape.
 */
export function binaryPaths(commands: readonly string[]): string[] {
  const paths = new Set<string>();
  for (const command of commands) {
    for (const match of command.matchAll(/\bPATH=["']?([^\s"';|&]+)/g)) {
      for (const dir of (match[1] ?? '').split(':')) {
        if (dir.startsWith('/') || dir.startsWith('~')) {
          paths.add(`${dir.replace(/\/$/, '')}/mimir`);
        }
      }
    }
    for (const match of command.matchAll(
      /(?:^|[\s'"(=`])((?:~|\/)[^\s'"`;|&()]*\/mimir)(?=$|[\s'"`;|&)])/g,
    )) {
      paths.add(match[1] ?? '');
    }
  }
  return [...paths];
}

/**
 * The command a tool names. A tool is its command path joined with `_`, so
 * `create_task` is `create task` and `scratch_get` is `scratch get`.
 */
function commandFor(tool: string, root: CommandNode): { path: string[]; node?: CommandNode } {
  const split = tool.indexOf('_');
  if (split !== -1) {
    const verb = tool.slice(0, split);
    const sub = tool.slice(split + 1);
    const node = root.children
      .find((child) => child.name === verb)
      ?.children.find((child) => child.name === sub);
    if (node !== undefined) {
      return { node, path: [verb, sub] };
    }
  }
  return { node: root.children.find((child) => child.name === tool), path: [tool] };
}

const word = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

/**
 * A tool call as the CLI words it stands for: the command's arguments in
 * declared order, then each option as `--name value` (a list repeats it, a
 * true switch is the bare flag, a false one is left out). Scenario checks
 * then grade a tool call and a shell call alike.
 */
function toolCall(tool: string, input: Record<string, unknown>, root: CommandNode): MimirCall {
  const { node, path } = commandFor(tool, root);
  const positional = node?.arguments.map((argument) => argument.name) ?? [];
  const args = positional.flatMap((name) => {
    const value = input[name];
    if (value === undefined) {
      return [];
    }
    return Array.isArray(value) ? value.map(word) : [word(value)];
  });
  for (const [name, value] of Object.entries(input)) {
    if (positional.includes(name) || value === false || value === undefined) {
      continue;
    }
    if (value === true) {
      args.push(`--${name}`);
    } else {
      for (const each of Array.isArray(value) ? value : [value]) {
        args.push(`--${name}`, word(each));
      }
    }
  }
  return {
    args,
    command: `${MCP_SERVER} tool ${tool} ${JSON.stringify(input)}`,
    help: false,
    sub: path[1],
    verb: path[0] ?? tool,
    via: 'mcp',
  };
}

/** Every `mimir` call of a transcript, shell and MCP alike, in the order the agent made them. */
export function transcriptCalls(transcript: Transcript, root: CommandNode): MimirCall[] {
  return transcript.steps.flatMap((step) =>
    step.kind === 'shell' ? mimirCalls([step.command]) : [toolCall(step.tool, step.input, root)],
  );
}
