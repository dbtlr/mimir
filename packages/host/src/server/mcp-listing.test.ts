import { describe, expect, test } from 'bun:test';

import { engineSchemas, MimirError, parseEngineInput } from '@mimir/contract';
import type { EngineMethods } from '@mimir/contract';

import { GRANT_RULES } from './access-grant-rules';
import type { EngineMethod } from './access-grant-rules';
import { isReadTool } from './mcp-catalog';
import type { Args } from './mcp-catalog';
import { findTool, listTools } from './mcp-listing';
import { CATALOG } from './mcp-tools';

/*
 * What the catalog promises before any board is involved: which Engine methods
 * it reaches, what it lists, and that its help is true. The calls themselves are
 * proved over HTTP in mcp.test.ts and mcp-board.test.ts.
 */

const operations = CATALOG.flatMap((tool) =>
  Object.entries(tool.operations).map(([name, operation]) => ({ name, operation, tool })),
);
const methods = Object.keys(engineSchemas) as EngineMethod[];
const isReserved = (method: EngineMethod) => 'refused' in GRANT_RULES[method];

/** An Engine that records the call it gets and refuses it, so no answer has to be made up. */
function recordingEngine() {
  const calls: { input: unknown; method: string }[] = [];
  const engine = Object.fromEntries(
    methods.map((method) => [
      method,
      async (input: unknown) => {
        calls.push({ input, method });
        throw new MimirError('validation', 'recorded');
      },
    ]),
  ) as unknown as EngineMethods;
  return { calls, engine };
}

/** Call a tool as a write grant, and return the refusal or the text. */
async function run(name: string, input: Args, engine = recordingEngine().engine) {
  const tool = findTool(name);
  if (tool === undefined) {
    throw new Error(`no tool ${name}`);
  }
  try {
    return await tool({ access: 'write', engine }, input);
  } catch (error) {
    return error as MimirError;
  }
}

const help = async (input: Args = {}) => String(await run('help', input));

describe('the inventory', () => {
  test('every method a grant may use has a tool, and no tool reaches one it may not', () => {
    const reached = new Set(operations.map(({ operation }) => operation.method));
    expect([...reached].toSorted()).toEqual(methods.filter((m) => !isReserved(m)).toSorted());
  });

  test('a read grant is listed the reads and nothing that writes', () => {
    const reads = listTools('read').map(({ name }) => name);
    expect(reads).toEqual([
      'projects',
      'overview',
      'next',
      'list',
      'get',
      'tree',
      'search',
      'help',
    ]);
    const writes = operations.filter(
      ({ operation }) => engineSchemas[operation.method].kind === 'mutation',
    );
    expect(writes.filter(({ tool }) => reads.includes(tool.name))).toEqual([]);
  });

  test('a write grant is listed all nineteen, and each says whether it writes', () => {
    const tools = listTools('write');
    expect(tools).toHaveLength(19);
    for (const { annotations, name } of tools) {
      const tool = CATALOG.find((entry) => entry.name === name);
      expect(annotations).toEqual({
        destructiveHint: false,
        openWorldHint: false,
        readOnlyHint: tool === undefined || isReadTool(tool),
      });
    }
  });

  test('no tool mixes reads and writes', () => {
    for (const { operations: grouped } of CATALOG) {
      const kinds = Object.values(grouped).map(({ method }) => engineSchemas[method].kind);
      expect(new Set(kinds).size).toBe(1);
    }
  });
});

describe('a listed schema', () => {
  test('is one flat object without choices between shapes, and describes every field', () => {
    for (const { inputSchema, name } of listTools('write')) {
      expect(JSON.stringify(inputSchema), name).not.toMatch(/"(?:oneOf|anyOf|allOf|\$ref)"/);
      const selector = CATALOG.find((tool) => tool.name === name)?.selector;
      for (const [field, schema] of Object.entries(inputSchema.properties ?? {})) {
        const described = 'description' in schema || field === selector;
        expect(described, `${name}.${field}`).toBe(true);
      }
    }
  });

  test('holds every field its operations take, and marks what each needs', () => {
    for (const { name, operation, tool } of operations) {
      const listed = listTools('write').find((entry) => entry.name === tool.name)?.inputSchema;
      for (const field of Object.keys(operation.fields)) {
        expect(Object.keys(listed?.properties ?? {}), `${tool.name} ${name}`).toContain(field);
      }
    }
    const status = listTools('write').find(({ name }) => name === 'task_status')?.inputSchema;
    expect(status?.required).toEqual(['action', 'id']);
    expect(status?.properties?.reason).toMatchObject({
      description: 'Why, for the next reader. [abandon, block, park, reopen, return, unqueue*]',
    });
  });
});

describe('a call', () => {
  test('passes the Engine the fields as sent, with instants read and the action gone', async () => {
    const { calls, engine } = recordingEngine();
    await run(
      'scratchpad',
      {
        action: 'checkpoint',
        content: 'x',
        expectedUpdatedAt: '2026-12-22T09:30:00.123Z',
        id: 'p',
      },
      engine,
    );
    await run(
      'note',
      { action: 'item_add', content: 'x', reason: 'not taken', task: 'ENG-1' },
      engine,
    );
    await run('list', { kind: 'decisions', project: 'ENG', timeZone: 'Europe/Oslo' }, engine);
    await run('list', { kind: 'seeds', project: 'ENG', timeZone: 'Europe/Oslo' }, engine);
    await run('get', { id: 'ENG-b1' }, engine);
    expect(calls).toEqual([
      {
        input: { content: 'x', expectedUpdatedAt: new Date('2026-12-22T09:30:00.123Z'), id: 'p' },
        method: 'scratchCheckpoint',
      },
      // The Engine refuses the field in its own words.
      { input: { content: 'x', reason: 'not taken', task: 'ENG-1' }, method: 'itemAdd' },
      // The zone is how the answer prints; only a method that filters by date takes it.
      { input: { project: 'ENG' }, method: 'decisions' },
      { input: { project: 'ENG', timeZone: 'Europe/Oslo' }, method: 'seeds' },
      // A brief is the operator's, so its id goes where any other unknown record does.
      { input: { id: 'ENG-b1' }, method: 'getNode' },
    ]);
  });

  test.each([
    ['note', {}, 'note needs an action'],
    ['note', { action: 'constructor' }, 'note has no action "constructor"'],
    ['list', { kind: 'briefs', project: 'ENG' }, 'list has no kind "briefs"'],
    ['tree', { facets: ['tags'], id: 'ENG' }, 'tree does not take facets'],
    ['get', { content: false, id: 'ENG-a1' }, 'get does not take content'],
    ['get', { id: 'ENG-1', timeZone: 'Mars/Base' }, 'unknown timezone: Mars/Base'],
    ['get', { id: 'ENG-d1', since: '2026-12-22' }, 'invalid instant: 2026-12-22'],
    ['help', { tool: 'archive' }, 'there is no tool named archive to explain'],
    ['help', { action: 'start' }, 'help needs the tool the action is in'],
    ['help', { action: 'archive', tool: 'task_status' }, 'task_status has no action "archive"'],
  ])('%s %j is refused before the Engine, with what it could be', async (name, input, message) => {
    const { calls, engine } = recordingEngine();
    const refused = await run(name, input, engine);
    expect(refused).toMatchObject({ hint: expect.any(String), message });
    expect(calls).toEqual([]);
  });
});

describe('help', () => {
  test('without a tool gives each one a line, and a read grant only its own', async () => {
    const tools = listTools('write').map(({ name }) => name);
    const lines = (await help()).split('\n');
    expect(lines.slice(0, -1).map((line) => line.split(':')[0])).toEqual(tools);
    const engine = recordingEngine().engine;
    const read = await findTool('help')?.({ access: 'read', engine }, {});
    expect(read).not.toContain('task_status:');
  });

  test('gives every operation its fields, what it needs, and an example the contract takes', async () => {
    for (const { name, operation, tool } of operations) {
      const text = await help({ action: name, tool: tool.name });
      for (const [field, { enum: values }] of Object.entries(operation.fields)) {
        if (field !== tool.selector) {
          const need = operation.required.includes(field) ? '*' : '';
          expect(text).toContain(`\n  ${field}${need} (`);
          expect(text).toContain(values?.join(' | ') ?? '');
        }
      }
      const example = JSON.parse(text.split('\nExample: ')[1] ?? '') as Args;
      const { calls, engine } = recordingEngine();
      await run(tool.name, example, engine);
      const [sent] = calls;
      expect(sent?.method, `${tool.name} ${name}`).toBe(operation.method);
      const { input } = engineSchemas[operation.method];
      expect(() => parseEngineInput(input, sent?.input)).not.toThrow();
    }
  });

  test('for a write says that it needs write access', async () => {
    expect(await help({ tool: 'seed' })).toContain('needs a grant with write access');
    expect(await help({ tool: 'list' })).not.toContain('write access');
  });
});
