import { describe, expect, test } from 'bun:test';

import { engineSchemas, MimirError, parseEngineInput } from '@mimir/contract';
import type { EngineMethods } from '@mimir/contract';
import { ACCESS_LEVELS } from '@mimir/core';
import type { AccessLevel } from '@mimir/core';

import type { CredentialKind } from './access-grant';
import { GRANT_RULES, managedPart } from './access-grant-rules';
import type { EngineMethod } from './access-grant-rules';
import { isReadTool, toolFor } from './mcp-catalog';
import type { Args } from './mcp-catalog';
import { findTool, listTools } from './mcp-listing';
import type { JsonSchema } from './mcp-schema';
import { CATALOG } from './mcp-tools';

/*
 * What the catalog promises before any board is involved: which Engine methods
 * it reaches, what it lists, and that its help is true. The calls themselves are
 * proved over HTTP in mcp.test.ts and mcp-board.test.ts.
 */

/** Every operation a level's tools offer. */
const offeredTo = (access: AccessLevel, credentialKind?: CredentialKind) =>
  listTools(access, credentialKind)
    .flatMap(({ name }) => CATALOG.filter((tool) => tool.name === name))
    .map((tool) => toolFor(tool, access))
    .flatMap((tool) =>
      Object.entries(tool.operations).map(([name, operation]) => ({ name, operation, tool })),
    );
const operations = offeredTo('manage', 'device');
const methods = Object.keys(engineSchemas) as EngineMethod[];
const isReserved = (method: EngineMethod) => {
  const rule = GRANT_RULES[method];
  return 'refused' in rule || rule.deviceOnly === true;
};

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

/** Call a tool as a grant at a level, and return the refusal or the text. */
async function run(
  name: string,
  input: Args,
  engine = recordingEngine().engine,
  access: AccessLevel = 'write',
  credentialKind: CredentialKind = 'grant',
) {
  const tool = findTool(name);
  if (tool === undefined) {
    throw new Error(`no tool ${name}`);
  }
  try {
    return await tool({ access, credentialKind, engine }, input);
  } catch (error) {
    return error as MimirError;
  }
}

const help = async (input: Args = {}, access: AccessLevel = 'write') =>
  String(await run('help', input, undefined, access));

/** The fields a level is listed for a tool. */
const listedFields = (access: AccessLevel, name: string) =>
  listTools(access).find((tool) => tool.name === name)?.inputSchema.properties ?? {};

describe('the inventory', () => {
  test.each([...ACCESS_LEVELS])(
    'every method a %s grant may use has a tool, and no tool reaches one it may not',
    (access) => {
      const mayUse = (method: EngineMethod) =>
        !isReserved(method) &&
        (access !== 'read' || engineSchemas[method].kind === 'query') &&
        (access === 'manage' || managedPart(method, {}) === undefined);
      const reached = new Set(offeredTo(access).map(({ operation }) => operation.method));
      expect([...reached].toSorted()).toEqual(methods.filter(mayUse).toSorted());
    },
  );

  test('only a manage grant is shown what manages a project, in the same twenty tools', async () => {
    expect(listTools('manage').map(({ name }) => name)).toEqual(
      listTools('write').map(({ name }) => name),
    );
    const more = (name: string) =>
      Object.keys(listedFields('manage', name)).filter(
        (field) => !Object.hasOwn(listedFields('write', name), field),
      );
    expect(more('create')).toEqual(['key', 'name', 'remote']);
    expect(more('edit')).toEqual(['briefed', 'name', 'pinned', 'remote']);
    expect(listedFields('manage', 'create').type).toMatchObject({
      enum: ['initiative', 'phase', 'project', 'task'],
    });
    expect(listedFields('write', 'create').type).toMatchObject({
      enum: ['initiative', 'phase', 'task'],
    });
    const actions = (access: AccessLevel) =>
      (listedFields(access, 'task_status').action as { enum: string[] }).enum;
    expect(actions('manage').filter((action) => !actions('write').includes(action))).toEqual([
      'archive',
      'unarchive',
    ]);
    const words = async (access: AccessLevel) =>
      [JSON.stringify(listTools(access)), await help({ tool: 'task_status' }, access)].join('\n');
    expect(await words('manage')).toMatch(/unarchive/);
    expect(await words('write')).not.toMatch(/"archive"|unarchive|restore|briefed|pinned/);
    // An action it is not shown is not named to it, though a call still reaches the grant.
    expect(await help({ action: 'archive', tool: 'task_status' })).toContain('has no action');
    expect(await run('task_status', { action: 'nap' })).toMatchObject({
      hint: expect.not.stringContaining('archive'),
    });
    const { calls, engine } = recordingEngine();
    await run('task_status', { action: 'archive', id: 'ENG' }, engine);
    expect(calls).toEqual([{ input: { id: 'ENG' }, method: 'archive' }]);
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

  test('a write grant is listed all twenty, and each says whether it writes', () => {
    const tools = listTools('write');
    expect(tools).toHaveLength(20);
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

describe('the shipped skill', () => {
  test('names every tool, and every action, kind, and type each one takes', async () => {
    const skill = await Bun.file(
      new URL('../../../../skills/mimir/SKILL.md', import.meta.url),
    ).text();
    const rows = [...skill.matchAll(/^\| (`[^|]+) \| (.+) \|$/gm)].map(([, names, words]) => ({
      names: [...(names ?? '').matchAll(/`(\w+)`/g)].map((match) => match[1] ?? ''),
      words: words ?? '',
    }));
    expect(rows.flatMap(({ names }) => names).toSorted()).toEqual(
      listTools('manage', 'device')
        .map(({ name }) => name)
        .toSorted(),
    );
    for (const { name, operations: grouped, selector } of CATALOG) {
      const row = rows.find(({ names }) => names.includes(name))?.words ?? '';
      const unnamed = Object.keys(grouped).filter((each) => !row.includes(`\`${each}\``));
      expect({ name, unnamed: selector === undefined ? [] : unnamed }).toEqual({
        name,
        unnamed: [],
      });
    }
  });
});

describe('a listed schema', () => {
  test('is one flat object without choices between shapes, and describes every field', () => {
    for (const { inputSchema, name } of listTools('manage', 'device')) {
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
      const listed = listTools('manage', 'device').find(
        (entry) => entry.name === tool.name,
      )?.inputSchema;
      for (const field of Object.keys(operation.fields)) {
        expect(Object.keys(listed?.properties ?? {}), `${tool.name} ${name}`).toContain(field);
      }
    }
    const status = listTools('write').find(({ name }) => name === 'task_status')?.inputSchema;
    expect(status?.required).toEqual(['action', 'id']);
    expect(status?.properties?.reason).toMatchObject({
      description:
        'Why, for the next reader. [abandon, block, park, reopen, return, unblock, unqueue*]',
    });
  });
});

describe('the guidance tool', () => {
  test('says when a session and an edit are needed, and describes each field of a draft', () => {
    const fields = listedFields('write', 'guidance') as Record<string, JsonSchema>;
    expect(fields.session?.description).toMatch(
      /^Required.*\[answer, check_task, draft, edit_change, finish_check, open, remove, start_check\]$/,
    );
    for (const draft of [fields.draft, fields.drafts?.items]) {
      const inside = Object.entries(draft?.properties ?? {});
      expect(inside.map(([name]) => name)).toContain('applies_to');
      expect(inside.filter(([, { description }]) => description === undefined)).toEqual([]);
    }
    expect(fields.draft?.properties?.edit?.description).toContain('Required once');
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
    await run('get', { draft: true, id: 'ENG-g1', timeZone: 'Europe/Oslo' }, engine);
    await run('get', { history: true, id: 'ENG-c1' }, engine);
    await run('list', { kind: 'rules', project: 'ENG', ruleKind: 'product' }, engine);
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
      { input: { draft: true, id: 'ENG-g1' }, method: 'getGuidanceRule' },
      { input: { history: true, id: 'ENG-c1' }, method: 'getGuidanceChange' },
      // `kind` picks the list, so a rule's own kind goes by another name.
      { input: { kind: 'product', project: 'ENG' }, method: 'guidanceRules' },
    ]);
  });

  test.each([
    ['note', {}, 'note needs an action'],
    ['note', { action: 'constructor' }, 'note has no action "constructor"'],
    ['list', { kind: 'briefs', project: 'ENG' }, 'list has no kind "briefs"'],
    ['tree', { facets: ['tags'], id: 'ENG' }, 'tree does not take facets'],
    ['get', { content: false, id: 'ENG-a1' }, 'get does not take content'],
    ['guidance', { action: 'decline', id: 'ENG-c1' }, 'guidance has no action "decline"'],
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
      const text = String(
        await run('help', { action: name, tool: tool.name }, undefined, 'manage', 'device'),
      );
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

  test('for a write says that it needs write access, to a reader alone', async () => {
    expect(await help({ tool: 'seed' }, 'read')).toContain('needs a grant with write access');
    expect(await help({ tool: 'list' }, 'read')).not.toContain('write access');
    expect(await help({ tool: 'seed' })).not.toContain('write access');
  });
});
