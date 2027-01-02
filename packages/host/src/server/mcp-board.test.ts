import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { errorOf } from '@mimir/core/testing';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { call, openMcpHost, refusal } from './mcp-fixtures';

/*
 * The life of a board with nothing but MCP: a client that holds a URL and a
 * token reads each id, number, and timestamp it uses from an earlier answer.
 * What each verb does to a record is proved in core; these prove that an agent
 * can get from one step to the next on text alone.
 */

let mcp: Awaited<ReturnType<typeof openMcpHost>>;
let agent: Client;

beforeAll(async () => {
  mcp = await openMcpHost();
  await mcp.host.engine.create({ key: 'RUN', name: 'Runner', type: 'project' });
  const { token } = await mcp.host.accessGrants.create({
    access: 'write',
    name: 'runner',
    projects: ['RUN'],
  });
  agent = await mcp.connect(token);
});

afterAll(async () => {
  await agent.close();
  await mcp.close();
});

/** The first match of a pattern's group in an answer: how an agent reads a value it needs. */
function read(text: string, pattern: RegExp): string {
  const found = pattern.exec(text)?.[1];
  if (found === undefined) {
    throw new Error(`the answer does not show ${String(pattern)}:\n${text}`);
  }
  return found;
}

/** File an outline of one phase and the named tasks, each waiting on the one before it. */
async function fileOutline(names: string[]) {
  const project = read(await call(agent, 'projects'), /^([A-Z]{2,4}) /m);
  const initiative = read(
    await call(agent, 'create', { parent: project, title: 'Launch', type: 'initiative' }),
    /created (\S+)/,
  );
  const outline = {
    entries: [
      { name: 'phase', title: 'Import', type: 'phase' },
      ...names.map((name, at) => ({
        dependsOn: at === 0 ? [] : [names[at - 1]],
        name,
        parent: 'phase',
        title: `Task ${name}`,
        type: 'task',
      })),
    ],
    parent: initiative,
  };
  const filed = await call(agent, 'create_outline', outline);
  const ids = Object.fromEntries(
    ['phase', ...names].map((name) => [name, read(filed, new RegExp(`${name} = (\\S+)`))]),
  );
  return { ids, initiative, outline, project };
}

const move = (action: string, id: string, more: Record<string, unknown> = {}) =>
  call(agent, 'task_status', { action, id, ...more });

describe('an agent with only MCP', () => {
  test('orients, files a phase, and carries its first task to done', async () => {
    const { ids, initiative, outline, project } = await fileOutline(['first', 'second']);
    const preview = await call(agent, 'create_outline', { ...outline, preview: true });
    expect(preview).toStartWith('preview: 3 records would be filed under initiative');
    expect((await call(agent, 'tree', { id: initiative })).split('\n')).toHaveLength(4);

    expect(await call(agent, 'overview', { project })).toContain(ids.first!);
    const task = read(await call(agent, 'next', { project }), /^(\S+) +\* ready/m);
    expect(task).toBe(ids.first!);

    await move('start', task, { harness: 'codex', session: 's-1' });
    const added = await call(agent, 'note', { action: 'item_add', content: 'Cover it', task });
    const number = Number(read(added, /item (\d+)\. open/));
    expect(await call(agent, 'get', { id: task })).toContain(`${String(number)}. open: Cover it`);
    await call(agent, 'note', { action: 'item_check', number, task });
    await move('submit', task);
    await move('return', task, { reason: 'Cover the empty case' });
    expect(await call(agent, 'get', { id: task })).toMatch(/returned .+Cover the empty case/);
    await move('submit', task);
    expect(await move('done', task)).toContain('v done');

    // The second task waited on the first, so it is what comes next.
    expect(await call(agent, 'next', { project })).toContain(ids.second!);
    await move('abandon', ids.second!, { reason: 'Covered by the first' });
    const finished = await call(agent, 'list', {
      facets: ['abandonReason'],
      kind: 'tasks',
      project,
      status: ['done', 'abandoned'],
    });
    expect(finished).toContain('Covered by the first');
  });

  test('promotes a seed into a task', async () => {
    const { ids, project } = await fileOutline(['base']);
    await call(agent, 'seed', { action: 'create', kind: 'bug', project, title: 'Drops links' });
    const queue = await call(agent, 'list', { kind: 'seeds', project });
    const seed = read(queue, /(RUN-s\d+)/);
    const promoted = await call(agent, 'seed', {
      action: 'promote',
      id: seed,
      parent: ids.phase,
      priority: 'p1',
    });
    const task = read(promoted, /filed task (\S+)/);
    expect(await call(agent, 'get', { id: task })).toContain('Drops links');
    expect(await call(agent, 'get', { id: seed })).toContain(task);
  });

  test('a seed gives each change its reason, without the id of work the grant does not cover', async () => {
    const { engine } = mcp.host;
    await engine.create({ key: 'OTH', name: 'Other', type: 'project' });
    await engine.create({ parent: 'OTH', title: 'Plan', type: 'initiative' });
    await engine.create({ parent: 'OTH-1', title: 'Phase', type: 'phase' });
    await engine.create({ parent: 'OTH-2', title: 'Elsewhere', type: 'task' });
    const { id } = await engine.seedCreate({ kind: 'bug', project: 'RUN', title: 'Slow start' });
    await engine.seedPromote({ id, link: 'OTH-3' });
    await engine.seedReject({ id, reason: 'Duplicate of the login fix' });

    const seed = await call(agent, 'get', { history: true, id });
    expect(seed).toMatch(/\d UTC new -> promoted by console - .*outside this project$/m);
    expect(seed).toMatch(/\d UTC promoted -> rejected by console - Duplicate of the login fix/);
    expect(seed).not.toContain('OTH');
    expect(await call(agent, 'get', { id })).toBe(seed);
    expect(await call(agent, 'get', { history: false, id })).not.toContain('Duplicate');
  });

  test('records a decision, and an overturn reaches the task that relied on it', async () => {
    const { ids, project } = await fileOutline(['relies']);
    await call(agent, 'decision', {
      action: 'decide',
      class: 'architecture',
      options: ['One file', 'Many files'],
      project,
      question: 'How is it stored?',
      recommended: 1,
      tasks: [ids.relies],
    });
    const decision = read(await call(agent, 'list', { kind: 'decisions', project }), /id: (\S+)/);
    const option = Number(read(await call(agent, 'get', { id: decision }), /(\d)\. Many files/));
    await call(agent, 'decision', { action: 'overturn', id: decision, option });
    const task = await call(agent, 'get', { id: ids.relies });
    expect(task).toContain(`${decision} (overturned)`);
    expect(task).toMatch(new RegExp(`annotations[^]*${decision}`));
  });

  test('lands a delivery, which finishes its task', async () => {
    const { ids } = await fileOutline(['ship']);
    const created = await call(agent, 'delivery', {
      action: 'create',
      agreement: 'One branch',
      phase: ids.phase,
      title: 'Ship it',
    });
    const delivery = read(created, /^id: (\S+)/m);
    const deliver = (action: string, more: Record<string, unknown> = {}) =>
      call(agent, 'delivery', { action, id: delivery, ...more });
    await deliver('start');
    const since = read(
      await call(agent, 'get', { id: delivery, since: '2020-01-01T00:00:00Z' }),
      /as_of: (\S+)/,
    );
    for (const action of ['start', 'submit', 'stage']) {
      await move(action, ids.ship!);
    }
    await deliver('limitation', { text: 'Slow on large files' });
    await deliver('submit');
    expect(await deliver('land')).toContain('lifecycle: landed');
    expect(await call(agent, 'get', { id: ids.ship, view: 'status' })).toContain('done');
    expect(await call(agent, 'get', { id: delivery, since })).toContain('milestone -> landed');
  });

  test('keeps a scratchpad by the timestamp each write returns, then freezes it', async () => {
    const { ids, project } = await fileOutline(['notes']);
    const stampOf = (text: string) => read(text, /^updated at {2}(\S+)$/m);
    let pad = await call(agent, 'scratchpad', {
      action: 'create',
      anchors: [ids.notes],
      project,
      title: 'Episode',
    });
    const id = read(pad, /^id {2}(\S+)$/m);
    const stored = await mcp.host.engine.scratchGet({ id });
    expect(stampOf(pad)).toBe(stored.updatedAt.toISOString());

    const write = async (action: string, more: Record<string, unknown>) => {
      pad = await call(agent, 'scratchpad', {
        action,
        expectedUpdatedAt: stampOf(pad),
        id,
        ...more,
      });
      return pad;
    };
    await write('checkpoint', { content: 'Settled the shape' });
    const number = Number(
      read(await write('agenda_add', { content: 'Port it' }), /"number":(\d+)/),
    );
    await write('agenda_complete', { number });
    // A whole read gives the same timestamp as the last write.
    expect(stampOf(await call(agent, 'get', { id }))).toBe(stampOf(pad));
    const artifact = read(await write('freeze', { summary: 'What was settled' }), /as (\S+)/);
    expect(await call(agent, 'get', { id: artifact })).toContain('Settled the shape');
  });

  test('discards a scratchpad after it learns what the refusals ask for', async () => {
    const project = read(await call(agent, 'projects'), /^([A-Z]{2,4}) /m);
    const created = await call(agent, 'scratchpad', {
      action: 'create',
      project,
      title: 'Dead end',
    });
    const id = read(created, /^id {2}(\S+)$/m);
    const stale = read(created, /^updated at {2}(\S+)$/m);
    await call(agent, 'scratchpad', {
      action: 'agenda_add',
      content: 'Never done',
      expectedUpdatedAt: stale,
      id,
    });
    const discard = { action: 'discard', expectedUpdatedAt: stale, id };
    expect(await refusal(agent, 'scratchpad', discard)).toMatchObject({
      hints: ['reload it and retry the mutation'],
    });
    const expectedUpdatedAt = read(await call(agent, 'get', { id }), /^updated at {2}(\S+)$/m);
    const open = await refusal(agent, 'scratchpad', { ...discard, expectedUpdatedAt });
    expect(open).toMatchObject({ hints: ['settle the items or retry with force and a reason'] });
    await call(agent, 'scratchpad', {
      ...discard,
      expectedUpdatedAt,
      force: true,
      reason: 'No use',
    });
    expect(await call(agent, 'get', { id })).toContain('discard reason  No use');
  });
});

describe('a read gives the next step what it needs', () => {
  test('a list and the ready queue carry each facet the call names, whole', async () => {
    const { ids, project } = await fileOutline(['told', 'waits']);
    const id = ids.told!;
    await call(agent, 'edit', { description: 'How to do it.', id });
    await call(agent, 'note', { action: 'annotate', content: 'Tried once; it hung.', id });
    const attached = await call(agent, 'artifact', {
      action: 'attach',
      content: 'The body.',
      links: [id],
      title: 'Findings',
    });
    const artifact = read(attached, /(RUN-a\d+)/);
    const facets = ['annotations', 'artifacts', 'deps', 'description'];
    for (const answer of [
      await call(agent, 'list', { facets, kind: 'tasks', project }),
      await call(agent, 'next', { facets, project }),
      await call(agent, 'get', { facets, id }),
    ]) {
      expect(answer).toContain('How to do it.');
      expect(answer).toContain('Tried once; it hung.');
      expect(answer).toMatch(new RegExp(`artifacts +${artifact} · Findings$`, 'm'));
      expect(answer).toMatch(new RegExp(`blocking +${ids.waits!}`));
    }
    expect(await call(agent, 'get', { id: artifact })).toContain('The body.');
  });

  test('history gives each change its time and reason', async () => {
    const { ids } = await fileOutline(['stuck']);
    await move('block', ids.stuck!, { on: 'others', reason: 'waiting on the vendor' });
    expect(await call(agent, 'get', { facets: ['history'], id: ids.stuck })).toMatch(
      /\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC hold none \S+ blocked by grant:runner \S+ waiting on the vendor$/m,
    );
  });

  test('a delivery shows who can clear its stop, and each event an id to drop repeats by', async () => {
    const { ids } = await fileOutline(['stopped']);
    const created = await call(agent, 'delivery', {
      action: 'create',
      phase: ids.phase,
      title: 'External',
    });
    const id = read(created, /^id: (\S+)/m);
    const stop = { action: 'block', id, on: 'others', reason: 'CI outage' };
    expect(await call(agent, 'delivery', stop)).toContain('block_owner: others');
    await call(agent, 'delivery', { action: 'unblock', id });
    const whole = await call(agent, 'get', { id });
    expect(whole).toMatch(/hold: none .+ stopped \(on others\)/);
    expect(whole).toMatch(/hold: stopped .+ none \(on others\)/);
    const since = await call(agent, 'get', { id, since: '2020-01-01T00:00:00Z' });
    const events = [...since.matchAll(/ \[([^\]\s]+)\]$/gm)].map((match) => match[1]);
    expect(events.length).toBeGreaterThan(1);
    expect(new Set(events).size).toBe(events.length);
  });
});

describe('a refusal an agent recovers from', () => {
  test('shows stored text as it is stored, so an edit or a guard can send it back', async () => {
    const project = read(await call(agent, 'projects'), /^([A-Z]{2,4}) /m);
    const title = String.raw`Strip \x1b[31m from the log`;
    const filed = await call(agent, 'seed', { action: 'create', kind: 'bug', project, title });
    const seed = read(filed, /filed (\S+)/);
    const shown = read(await call(agent, 'get', { id: seed }), /^ {2}title +(.+)$/m);
    expect(shown).toBe(title);
    await call(agent, 'seed', {
      action: 'update',
      expected: { title: shown },
      id: seed,
      title: `${shown}, twice`,
    });
  });

  test('says what a record waits on, not that an edge it never had was removed', async () => {
    const { ids } = await fileOutline(['one']);
    const other = (await fileOutline(['two'])).ids.two;
    await call(agent, 'arrange', { action: 'depend', id: ids.phase, on: [other] });
    const answer = await call(agent, 'arrange', { action: 'undepend', id: ids.one, on: [other] });
    expect(answer).toStartWith(`[ok] ${ids.one} has no dependency of its own on ${other}\n`);
    expect(answer).toMatch(/^ {2}status +~ awaiting$/m);
  });

  test('lists every problem of an outline at once', async () => {
    const { initiative } = await fileOutline(['base']);
    const { code, message } = await refusal(agent, 'create_outline', {
      entries: [
        { name: 'one', priority: 'p9', title: 'One', type: 'task' },
        { dependsOn: ['nobody'], name: 'two', title: 'Two', type: 'task' },
      ],
      parent: initiative,
    });
    expect(code).toBe('validation');
    expect(message).toContain('one: invalid priority: p9; priorities: p0, p1, p2, p3');
    expect(message).toContain('two: no entry is named nobody');
  });

  test('refuses a bare date until the call names a time zone, and prints times in it', async () => {
    const { ids, project } = await fileOutline(['dated']);
    const dated = {
      facets: ['history'],
      filters: [{ field: 'created_at', op: 'at-or-after', value: '2020-01-01' }],
      kind: 'tasks',
      project,
    };
    await move('start', ids.dated!);
    expect(await refusal(agent, 'list', dated)).toMatchObject({
      message: '2020-01-01 is a calendar date with no caller timezone',
    });
    expect(await call(agent, 'list', { ...dated, timeZone: 'Asia/Tokyo' })).toMatch(/GMT\+9|JST/);
    expect(await call(agent, 'get', { facets: ['history'], id: ids.dated })).toContain(' UTC ');
  });

  test('says which values a filter takes when it matches nothing', async () => {
    const answer = await call(agent, 'list', {
      filters: [{ field: 'priority', op: 'eq', value: 'p9' }],
      kind: 'tasks',
      project: 'RUN',
    });
    expect(answer).toBe('0 tasks\n\n[warn] p9 is not a priority\nnote: expected p0, p1, p2, p3');
  });

  test('sends nobody to a thing only the operator can do', async () => {
    const missing = await refusal(agent, 'overview', { project: 'NONE' });
    expect(missing).toEqual({
      code: 'not_found',
      hints: [
        "'projects' lists the keys you can use; creating a project takes the operator, a paired device, or a manage grant",
      ],
      message: "NONE doesn't exist",
    });
    const pinned = await refusal(agent, 'edit', { id: 'RUN', pinned: true });
    expect(pinned.hints).toEqual(['ask the operator to do it, or for a grant with manage access']);
  });
});

/** Every project as the host itself reads it, the archived ones included. */
const everyProject = () => mcp.host.engine.projects({ status: 'all' });
/** Whether a project's brief and its pin are on. */
const switchesOf = async (key: string) => {
  const found = (await everyProject()).find(({ id }) => id === key);
  return [found?.briefed, found?.pinned];
};

describe('an agent that runs the board', () => {
  const settings = {
    briefed: true,
    name: 'Renamed',
    pinned: true,
    remote: 'git.test/fleet',
  };
  let token: string;
  let manager: Client;

  beforeAll(async () => {
    ({ token } = await mcp.host.accessGrants.create({ access: 'manage', name: 'fleet' }));
    manager = await mcp.connect(token);
  });
  afterAll(() => manager.close());

  test('sets a project up, works in it, retires it, and restores it', async () => {
    const created = await call(manager, 'create', {
      key: 'NEW',
      name: 'Set up',
      remote: 'https://git.test/first',
      type: 'project',
    });
    expect(created).toStartWith('[ok] created NEW');
    for (const [field, value] of Object.entries(settings)) {
      await call(manager, 'edit', { [field]: value, id: 'NEW' });
      const edited = (await everyProject()).find(({ id }) => id === 'NEW');
      expect(edited).toMatchObject(field === 'name' ? { title: value } : { [field]: value });
    }
    await call(manager, 'create', { parent: 'NEW', title: 'Plan', type: 'initiative' });
    await call(manager, 'create', { parent: 'NEW-1', title: 'Prerequisite', type: 'task' });
    const { ids } = await fileOutline(['waits']);
    await call(manager, 'arrange', { action: 'depend', id: ids.waits, on: ['NEW-2'] });

    const archive = { action: 'archive', id: 'NEW', reason: 'Handed over' };
    expect(await call(manager, 'task_status', archive)).toBe(
      `[ok] archived NEW\n[warn] released 1 dependent(s): ${ids.waits!}`,
    );
    expect(await call(manager, 'projects', { status: 'archived' })).toContain('NEW');
    expect(await call(manager, 'task_status', { action: 'unarchive', id: 'NEW' })).toBe(
      '[ok] restored NEW',
    );
    expect(await call(manager, 'projects')).toContain('NEW');
    const written = await mcp.host.engine.getNode({ facets: ['history'], id: ids.waits! });
    expect(written.history?.map(({ caller }) => caller)).toEqual(['grant:fleet']);
  });

  test('turns a switch off with false, and an edit of another field leaves both alone', async () => {
    await mcp.host.engine.create({ key: 'SWT', name: 'Switches', type: 'project' });
    await call(manager, 'edit', { briefed: true, id: 'SWT', pinned: true });
    await call(manager, 'edit', { id: 'SWT', name: 'Renamed' });
    expect(await switchesOf('SWT')).toEqual([true, true]);
    await call(manager, 'edit', { id: 'SWT', pinned: false });
    expect(await switchesOf('SWT')).toEqual([true, false]);
    await call(manager, 'edit', { briefed: false, id: 'SWT' });
    expect(await switchesOf('SWT')).toEqual([false, false]);
  });

  test('reads and changes a project that someone else created after its grant', async () => {
    await mcp.host.engine.create({ key: 'LATE', name: 'Late', type: 'project' });
    expect(await call(manager, 'overview', { project: 'LATE' })).toContain('LATE');
    await call(manager, 'create', { parent: 'LATE', title: 'Plan', type: 'initiative' });
    expect(await call(manager, 'tree', { id: 'LATE' })).toContain('Plan');
  });

  test('is still refused the inbox and briefs', async () => {
    const { engine } = await mcp.host.authorizeGrant(
      new Request(mcp.endpoint, { headers: { authorization: `Bearer ${token}` } }),
    );
    for (const [method, run] of [
      ['inbox', () => engine.inbox({})],
      ['latestBrief', () => engine.latestBrief({ project: 'RUN' })],
    ] as const) {
      expect(await errorOf(run())).toMatchObject({
        message: `${method} is not available through an access grant`,
      });
    }
  });

  test('is the only one: a read and a write grant manage no project, and change nothing', async () => {
    await mcp.host.engine.create({ key: 'OLD', name: 'Shelved', type: 'project' });
    await mcp.host.engine.create({ key: 'KEPT', name: 'Kept', type: 'project' });
    const connectAs = async (access: 'read' | 'write') => {
      const grant = { access, name: `${access}s`, projects: ['KEPT', 'OLD'] };
      return mcp.connect((await mcp.host.accessGrants.create(grant)).token);
    };
    const reader = await connectAs('read');
    const writer = await connectAs('write');
    await mcp.host.engine.archive({ id: 'OLD' });
    const before = await everyProject();
    const managing: [string, Record<string, unknown>, string][] = [
      ['create', { key: 'MINE', name: 'Mine', type: 'project' }, 'create a project'],
      ['task_status', { action: 'archive', id: 'KEPT' }, 'archive a project'],
      ['task_status', { action: 'unarchive', id: 'OLD' }, 'restore a project'],
      ...Object.entries(settings).map(
        ([field, value]): [string, Record<string, unknown>, string] => [
          'edit',
          { [field]: value, id: 'KEPT' },
          `change a project's ${field}`,
        ],
      ),
    ];
    for (const [tool, input, act] of managing) {
      expect(await refusal(reader, tool, input)).toEqual({
        code: 'validation',
        hints: ['ask the operator for a grant with manage access'],
        message: 'this access grant is read-only; nothing was written',
      });
      expect(await refusal(writer, tool, input)).toEqual({
        code: 'validation',
        hints: ['ask the operator to do it, or for a grant with manage access'],
        message: `a write grant cannot ${act}`,
      });
    }
    expect(await everyProject()).toEqual(before);
    await reader.close();
    await writer.close();
  });
});

test('edit accepts the task version from get and reports a stale draft', async () => {
  const { ids } = await fileOutline(['draft']);
  const id = ids.draft!;
  const agreement = await call(agent, 'get', { id, view: 'agreement' });
  const expectedVersion = read(agreement, /^version: (\S+)$/m);
  await call(agent, 'edit', { description: 'Reviewed text', expectedVersion, id });
  const stale = await refusal(agent, 'edit', { description: null, expectedVersion, id });
  expect(stale.code).toBe('conflict');
  expect(stale.hints).toContainEqual(expect.stringContaining('reread the agreement'));
});
