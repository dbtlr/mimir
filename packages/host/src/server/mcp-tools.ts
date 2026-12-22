import { engineSchemas } from '@mimir/contract';
import type { EngineMethods } from '@mimir/contract';
import type { VerifiedGrant } from '@mimir/core';
import { ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

/*
 * The tools a remote agent gets at `/mcp`. Each is one Engine method under the
 * method's own input schema. The Engine parses the input, so a malformed call
 * gets the same refusal here as in every other client.
 */

type RemoteTool = {
  name: string;
  method: 'annotate' | 'getNode' | 'next' | 'overview' | 'projects' | 'start';
  description: string;
  /** The schema to list when the method's own holds what JSON cannot. */
  input?: z.ZodType;
};

const TOOLS: readonly RemoteTool[] = [
  {
    description:
      'List the projects you can reach. The id of a project is its key, such as ENG, which the other tools take.',
    method: 'projects',
    name: 'projects',
  },
  {
    description:
      'Show where one project stands: its direction, the work in progress, the tasks that are ready, and what is waiting. `project` is the project key.',
    // `asOf` is a Date, which a JSON argument cannot be; without it the overview is of now.
    input: engineSchemas.overview.input.omit({ asOf: true }),
    method: 'overview',
    name: 'overview',
  },
  {
    description:
      "List a project's ready tasks in the order to take them. `project` is the project key, and `limit` caps the list.",
    method: 'next',
    name: 'next',
  },
  {
    description:
      'Read one task, phase, initiative, or project by its id, such as ENG-12 or ENG. The answer has its description and notes. `facets` replaces the usual parts with the ones you name, such as `history`.',
    method: 'getNode',
    name: 'get',
  },
  {
    description:
      'Begin a task: it becomes in progress, and a task that is already started is refused. `harness`, `session`, `host`, and `branch` record where the work happens, so that someone can resume it. Only the ones you send are recorded.',
    method: 'start',
    name: 'start',
  },
  {
    description:
      'Add a note to a task, phase, or initiative. `content` is the note, in Markdown. Notes stay on the record.',
    method: 'annotate',
    name: 'annotate',
  },
];

/** What a client is told when it connects, and needs no other guidance to begin. */
export const MCP_INSTRUCTIONS = [
  'Mimir is a board of projects and the tasks in them.',
  'To begin, call `projects` to list the projects you can reach, then `overview` with a project key to see where that project stands.',
  'Call `next` with the key to list the tasks that are ready.',
  'Read a task with `get` before you start it.',
  'With write access you can also call `start` when you begin a task and `annotate` to leave a note on it.',
  'If a call is refused, the answer says what is wrong and, where it can, what to do next.',
].join(' ');

const isRead = ({ method }: RemoteTool): boolean => engineSchemas[method].kind === 'query';

function listed(tool: RemoteTool): Tool {
  const schema = z.toJSONSchema(tool.input ?? engineSchemas[tool.method].input, { io: 'input' });
  return {
    // Advice to the client. The grant decides what a call may do.
    annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: isRead(tool) },
    description: tool.description,
    inputSchema: ToolSchema.shape.inputSchema.parse(schema),
    name: tool.name,
  };
}

const READS = TOOLS.filter(isRead).map(listed);
const ALL = TOOLS.map(listed);

/** The tools a grant at this level can use. */
export function listTools(access: VerifiedGrant['access']): Tool[] {
  return access === 'write' ? ALL : READS;
}

/** The tool by this name, whatever the grant's level: the Engine refuses what the grant does not allow. */
export function findTool(name: string): RemoteTool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

/**
 * Call a tool, and return the Engine's own answer. MCP's structured content is
 * always an object, so a list answers under the tool's name.
 */
export async function runTool(
  { method, name }: RemoteTool,
  engine: EngineMethods,
  input: unknown,
): Promise<Record<string, unknown>> {
  // Unchecked here on purpose: the Engine parses every input itself.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const output = await engine[method](input as never);
  return Array.isArray(output) ? { [name]: output } : { ...output };
}
