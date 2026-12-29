import { afterAll, beforeAll, expect, test } from 'bun:test';

import { encodeCaller } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import type { NewAccessGrant } from '@mimir/core';
import {
  createTestStore,
  pairTestDevice,
  approveGuidanceChange,
  checkTaskAsRead,
  enableWorkflowForTest,
  WINDOW_VERSION,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { createGrantAccess, grantReadsIn, padProjectIn } from './access-grant';
import type { CredentialKind } from './access-grant';
import { createMcpHandler } from './mcp';
import { call, refusal } from './mcp-fixtures';

/*
 * Guidance over the MCP endpoint, on text alone: what an agent reads in one
 * answer is what its next write sends. The rules of a draft are proved in core,
 * and the text in @mimir/render.
 */

let fixture: TestStore;
let engine: LocalEngine;
let writer: Client;
let manager: Client;
let reader: Client;
let device: Client;

/** A client of the real handler, without a port. */
async function connect(token: string, kind: CredentialKind = 'grant'): Promise<Client> {
  const handle = createMcpHandler({
    authorize: createGrantAccess({
      engineFor: (caller) => new LocalEngine(fixture.store.withCaller(encodeCaller(caller))),
      padProject: padProjectIn(fixture.store),
      reads: grantReadsIn(fixture.store),
      verifyDevice: fixture.tokens.verify,
      verifyGrant: fixture.accessGrants.verify,
    }),
    log: (line) => {
      throw new Error(line);
    },
    version: WINDOW_VERSION,
  });
  const client = new Client({ name: 'agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://host.test/mcp'), {
      fetch: (url, init) => handle(new Request(url, init), kind),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

beforeAll(async () => {
  fixture = await createTestStore();
  engine = new LocalEngine(fixture.store);
  await engine.create({ key: 'ENG', name: 'Engine', type: 'project' });
  const grant = async (input: NewAccessGrant) =>
    connect((await fixture.accessGrants.create(input)).token);
  writer = await grant({ access: 'write', name: 'writer', projects: ['ENG'] });
  manager = await grant({ access: 'manage', name: 'manager' });
  reader = await grant({ access: 'read', name: 'reader', projects: ['ENG'] });
  device = await connect(await pairTestDevice(fixture.tokens, 'laptop'), 'device');
});

afterAll(async () => {
  await Promise.all([writer, manager, reader, device].map((client) => client.close()));
  await fixture.close();
});

const newRule = {
  action: 'add',
  applies_to: 'Every parser',
  kind: 'principle',
  title: 'Keep cells whole',
  why: 'Readers copy them',
  wording: 'Never trim a cell.',
};

/** Open a change that adds one rule, and return both ids as the answer shows them. */
async function openChange(client = writer) {
  const text = await call(client, 'guidance', {
    action: 'open',
    drafts: [newRule],
    project: 'ENG',
    reason: 'Two parsers trimmed',
    session: 's-1',
    title: 'Whole cells',
  });
  const change = /^(ENG-c\d+) · needs a check · revision 1$/m.exec(text)?.[1];
  const rule = /^(ENG-g\d+) · draft · add · edit 1$/m.exec(text)?.[1];
  if (change === undefined || rule === undefined) {
    throw new Error(`the answer does not show both ids:\n${text}`);
  }
  return { change, rule };
}

test('a second session reads the draft and saves over it, and a stale save gets the newer text', async () => {
  const { change, rule } = await openChange();
  expect(await call(writer, 'get', { id: rule })).toContain(`read its draft in ${change}`);

  const save = { action: 'draft', id: change };
  const over = (edit: number, wording: string) => ({ edit, rule, wording });
  const read = await call(writer, 'get', { id: change });
  const edit = Number(/ · edit (\d+)$/m.exec(read)?.[1]);
  const saved = await call(writer, 'guidance', {
    ...save,
    draft: over(edit, 'Keep each cell as it is.'),
    session: 's-2',
  });
  expect(saved).toStartWith(`${change} · needs a check · revision 2\n`);
  expect(saved).toContain('\nsessions: s-1, s-2\n');
  expect(saved).toContain(`\n${rule} · draft · add · edit 2\n`);

  const stale = await refusal(writer, 'guidance', {
    ...save,
    draft: over(edit, 'Trim nothing.'),
    session: 's-1',
  });
  expect(stale.code).toBe('conflict');
  expect(stale.message).toBe(`the draft of ${rule} in ${change} is at edit 2, not 1`);
  expect(stale.hints.join('\n')).toContain('Keep each cell as it is.');

  const unnamed = { ...save, draft: over(2, 'x') };
  expect((await refusal(writer, 'guidance', unnamed)).hints).toEqual(['pass session']);
});

test('a read grant reads a draft and the lists, and is refused the write', async () => {
  const { change, rule } = await openChange();
  const { tools } = await reader.listTools();
  expect(tools.map(({ name }) => name)).not.toContain('guidance');

  expect(await call(reader, 'get', { draft: true, id: rule })).toContain('Never trim a cell.');
  expect(await call(reader, 'get', { id: change })).toContain('Never trim a cell.');
  const list = { project: 'ENG' };
  expect(await call(reader, 'list', { ...list, kind: 'changes' })).toContain(
    `\n${change} · needs a check or an answer`,
  );
  expect(await call(reader, 'list', { ...list, kind: 'rules', state: 'proposed' })).toContain(
    `\n${rule} · proposed`,
  );
  const before = await engine.getGuidanceChange({ history: true, id: change });
  expect(
    await refusal(reader, 'guidance', {
      action: 'draft',
      draft: { edit: 1, rule, title: 'Mine' },
      id: change,
      session: 's-3',
    }),
  ).toMatchObject({ message: 'this access grant is read-only; nothing was written' });
  expect(await engine.getGuidanceChange({ history: true, id: change })).toEqual(before);
});

test('a rule in force is read and listed without the draft a change holds', async () => {
  const { change, rule } = await openChange();
  await approveGuidanceChange(fixture, change);
  await call(writer, 'guidance', {
    action: 'open',
    drafts: [{ action: 'reword', base_version: 1, rule, wording: 'Not yet.' }],
    project: 'ENG',
    reason: 'r',
    session: 's-1',
    title: 't',
  });
  const read = await call(reader, 'get', { id: rule });
  expect(read).toStartWith(`${rule} v1 · in force · principle\n`);
  expect(read).not.toContain('Not yet.');
  const inForce = { kind: 'rules', project: 'ENG' };
  expect(await call(reader, 'list', { ...inForce, ruleKind: 'principle' })).toStartWith(
    '1 rule · guidance number 1\n',
  );
  expect(await call(reader, 'list', { ...inForce, ruleKind: 'branding' })).toBe(
    '0 rules · guidance number 1',
  );
});

test('a second session checks a change, its finding is answered, and it then awaits the operator', async () => {
  const { change } = await openChange();
  const starting = { action: 'start_check', id: change };
  expect(await refusal(writer, 'guidance', { ...starting, session: 's-1' })).toMatchObject({
    code: 'validation',
    message: `session s-1 edited ${change}, so it cannot check it`,
  });
  const started = await call(writer, 'guidance', { ...starting, session: 's-2' });
  expect(started).toStartWith(`${change} · being checked · revision 1\n`);
  const check = Number(/^check (\d+) · of revision 1 · not finished$/m.exec(started)?.[1]);
  const finished = await call(writer, 'guidance', {
    action: 'finish_check',
    cases: [{ as_intended: false, case: 'A blank cell', reading: 'Dropped' }],
    check,
    findings: ['Blank cells are unclear'],
    id: change,
    session: 's-2',
  });
  expect(finished).toStartWith(`${change} · checked, with findings to answer · revision 1\n`);
  expect(finished).toContain('\nfinding 1 (needs an answer): Blank cells are unclear');
  const answered = await call(writer, 'guidance', {
    action: 'answer',
    answer: 'left_open',
    check,
    finding: 1,
    id: change,
    reason: 'A parser never writes one',
    session: 's-1',
  });
  expect(answered).toStartWith(`${change} · awaits the operator's ruling · revision 1\n`);
  expect(answered).toMatch(/answered_at: .* by grant:writer, session s-1/);
  const withdrawing = { action: 'withdraw', id: change, reason: 'Never mind' };
  expect((await refusal(writer, 'guidance', withdrawing)).code).toBe('conflict');
});

test('a check is finished only through the grant or device that started it', async () => {
  const { change } = await openChange();
  const checking = { id: change, session: 'judge-7' };
  await call(manager, 'guidance', { action: 'start_check', ...checking });
  const finish = {
    action: 'finish_check',
    cases: [{ as_intended: true, case: 'A blank cell', reading: 'Kept' }],
    check: 1,
    ...checking,
  };
  for (const client of [writer, device]) {
    expect(await refusal(client, 'guidance', { ...finish, findings: [] })).toMatchObject({
      code: 'validation',
      message: `${change} check 1 was started by grant:manager, session judge-7`,
    });
  }
  expect(await call(manager, 'guidance', { ...finish, findings: ['This disables CI'] })).toContain(
    '\nfinding 1 (needs an answer): This disables CI',
  );
});

test('a reason or a rule that moved since it was read is refused with the newer text', async () => {
  const { change, rule } = await openChange();
  const edit = { action: 'edit_change', id: change, revision: 1, session: 's-1' };
  await call(writer, 'guidance', { ...edit, reason: 'Three parsers trimmed' });
  const reason = await refusal(manager, 'guidance', { ...edit, reason: 'Late' });
  expect(reason).toMatchObject({
    code: 'conflict',
    message: `${change} is at revision 2, not 1: reason edited`,
  });
  expect(reason.hints.join('\n')).toContain('reason: Three parsers trimmed');

  await approveGuidanceChange(fixture, change);
  const reword = (wording: string, base_version: number) => ({
    action: 'open',
    drafts: [{ action: 'reword', base_version, rule, wording }],
    project: 'ENG',
    reason: 'r',
    session: 's-1',
    title: 't',
  });
  const opened = await call(writer, 'guidance', reword('Keep every cell.', 1));
  await approveGuidanceChange(fixture, /^(ENG-c\d+) · /m.exec(opened)?.[1] ?? '');
  const base = await refusal(manager, 'guidance', reword('Late.', 1));
  expect(base).toMatchObject({
    code: 'conflict',
    message: `${rule} is in force at v2, not v1`,
  });
  expect(base.hints.join('\n')).toContain('wording: Keep every cell.');
});

test('no grant and no paired device can rule on a change, and each that writes can withdraw one', async () => {
  for (const client of [writer, manager, device]) {
    const { change } = await openChange(client);
    const closing = { id: change, reason: 'Opened by mistake' };
    for (const action of ['approve', 'send_back', 'decline']) {
      expect(await refusal(client, 'guidance', { action, revision: 1, ...closing })).toEqual({
        code: 'validation',
        hints: [
          'action is one of: answer, check_task, draft, edit_change, edit_rule, finish_check, follow_ups, open, remove, start_check, withdraw',
        ],
        message: `guidance has no action "${action}"`,
      });
    }
    expect((await engine.getGuidanceChange({ id: change })).lifecycle).toBe('open');
    expect(await call(client, 'guidance', { action: 'withdraw', ...closing })).toStartWith(
      `${change} · withdrawn · `,
    );
  }
});

test('a task is checked with the values its read shows, and no client can grant it an exception', async () => {
  const phase = await engine.create({
    parent: (await engine.create({ parent: 'ENG', title: 'Plan', type: 'initiative' })).id,
    title: 'Phase',
    type: 'phase',
  });
  const { id } = await engine.create({
    description: 'Keep each row.',
    parent: phase.id,
    title: 'Read a CSV',
    type: 'task',
  });
  const { change, rule } = await openChange();
  await approveGuidanceChange(fixture, change);

  const starting = { action: 'start', id };
  for (const client of [writer, device]) {
    expect(await refusal(client, 'task_status', starting)).toMatchObject({
      code: 'conflict',
      hints: [expect.stringContaining('check_task over MCP')],
      message: `${id} needs a check against the rules before start: never checked`,
    });
  }
  for (const client of [writer, manager, device]) {
    const read = await call(client, 'get', { id, view: 'guidance' });
    // The words that `text` covers come with it, so nobody has to read the task beside it.
    expect(read).toContain('\ntitle: Read a CSV\ndescription: Keep each row.\n');
    const named = /^guidance_number: (\d+)\ntext: (\S+)$/m.exec(read);
    const values = { guidance_number: Number(named?.[1]), id, text: named?.[2] };
    const checking = { action: 'check_task', ...values, relies_on: [rule], session: 's-3' };
    expect(await call(client, 'guidance', checking)).toStartWith(`${id} · current\n`);
    expect((await refusal(client, 'guidance', { ...checking, text: 'older' })).code).toBe(
      'conflict',
    );
    for (const attempt of [
      { ...checking, action: 'except_task' },
      { ...checking, departs_from: [rule] },
    ]) {
      expect((await refusal(client, 'guidance', attempt)).code).toBe('validation');
    }
  }
  expect(await call(reader, 'get', { id, view: 'guidance' })).toContain(`relies_on: ${rule} v1`);
  // A reader that judges the changes can record nothing and start nothing.
  const judged = { action: 'check_task', guidance_number: 1, id, session: 's-4', text: 'x' };
  expect((await refusal(reader, 'guidance', judged)).code).toBe('validation');
  expect((await refusal(reader, 'task_status', starting)).code).toBe('validation');
  expect(await engine.taskGuidance({ id })).toMatchObject({ checks: 3, exceptions: [] });
  expect(await call(writer, 'task_status', starting)).toContain('in_progress');
});

test('MCP distinguishes a missing approval at start from a warning on accepted work', async () => {
  const key = 'LATE';
  await engine.create({ key, name: 'Closeout', type: 'project' });
  const { id: parent } = await engine.create({ parent: key, title: 'Files', type: 'initiative' });
  const { id } = await engine.create({ parent, title: 'Import', type: 'task' });
  const next = await engine.create({ parent, title: 'Export', type: 'task' });
  await engine.start({ id });
  await engine.submit({ id });
  const { id: phase } = await engine.create({ parent, title: 'Parsers', type: 'phase' });
  const member = await engine.create({ parent: phase, title: 'CSV', type: 'task' });
  const { id: delivery } = await engine.deliveryCreate({ agreement: 'Ship', phase, title: 'CSV' });
  await engine.deliveryStart({ id: delivery });
  await engine.start({ id: member.id });
  await engine.submit({ id: member.id });
  await engine.stage({ id: member.id });
  await engine.deliverySubmit({ id: delivery });
  await enableWorkflowForTest(fixture.db, key);

  const stopped = await refusal(manager, 'task_status', { action: 'start', id: next.id });
  expect(stopped).toMatchObject({
    code: 'conflict',
    hints: [expect.stringContaining(`read the agreement for ${next.id}`)],
    message: expect.stringContaining('missing approval'),
  });
  const done = await call(manager, 'task_status', { action: 'done', id });
  expect(done).toContain(`[warn] agreement mismatch at closeout · missing approval, ${id}`);
  expect(done).toContain(`note: get ${id} with view agreement`);
  const landed = await call(manager, 'delivery', { action: 'land', id: delivery });
  expect(landed).toContain(
    `[warn] agreement mismatch at closeout · missing approval, ${member.id}`,
  );
  expect(landed).toContain(`note: get ${delivery} with view agreement`);
});

test('stage and done over MCP are held by a changed rule, and a landing names what it left', async () => {
  const parent = (await engine.create({ parent: 'ENG', title: 'Accept', type: 'initiative' })).id;
  const phase = (await engine.create({ parent, title: 'Phase', type: 'phase' })).id;
  const { id } = await engine.create({ parent: phase, title: 'Read a TSV', type: 'task' });
  const first = await openChange();
  await approveGuidanceChange(fixture, first.change);
  await checkTaskAsRead(engine, id);
  const { id: delivery } = await engine.deliveryCreate({ agreement: 'a', phase, title: 'Run' });
  await engine.deliveryStart({ id: delivery });
  const move = (action: string) => ({ action, id });
  await call(writer, 'task_status', move('start'));
  await call(writer, 'task_status', move('submit'));
  const second = await openChange();
  await approveGuidanceChange(fixture, second.change);
  const held = (rule: string, verb: string) => ({
    code: 'conflict',
    message: `${id} needs a check against the rules before ${verb}: rules changed since its check: ${rule} new`,
  });
  expect(await refusal(device, 'task_status', move('stage'))).toMatchObject(
    held(second.rule, 'stage'),
  );
  await checkTaskAsRead(engine, id);
  await call(writer, 'task_status', move('stage'));
  const third = await openChange();
  await approveGuidanceChange(fixture, third.change);
  const left = `\nRules no check covered\n${id}: ${third.rule} new\n`;
  expect(await call(reader, 'get', { id: delivery })).toContain(left);
  await engine.deliverySubmit({ id: delivery });
  expect(await call(writer, 'delivery', { action: 'land', id: delivery })).toContain(left);

  const alone = await engine.create({ parent: phase, title: 'Alone', type: 'task' });
  const finishing = { action: 'done', id: alone.id };
  expect((await refusal(writer, 'task_status', finishing)).message).toBe(
    `${alone.id} needs a check against the rules before done: never checked`,
  );
  await checkTaskAsRead(engine, alone.id);
  expect(await call(writer, 'task_status', finishing)).not.toContain('no check covered');
});

test('a check says where it runs, and the work a closed change calls for is linked and unlinked', async () => {
  const { change } = await openChange();
  const started = await call(writer, 'guidance', {
    action: 'start_check',
    harness: 't3',
    host: 'env-1',
    id: change,
    session: 's-2',
  });
  expect(started).toContain('session s-2\nharness: t3\nhost: env-1\n');
  await call(writer, 'guidance', { action: 'withdraw', id: change, reason: 'Not yet' });
  const seed = await engine.seedCreate({ kind: 'idea', project: 'ENG', title: 'Fix the parser' });
  const linking = { action: 'follow_ups', id: change };
  const line = `\nfollow-up: ${seed.id} new Fix the parser\n`;
  expect(await call(writer, 'guidance', { ...linking, follow_ups: [seed.id] })).toContain(line);
  expect(await call(reader, 'get', { id: change })).toContain(line);
  expect(await call(writer, 'guidance', { ...linking, unfollow_ups: [seed.id] })).not.toContain(
    'follow-up:',
  );
});

test('a read grant finds a rule in force by search, and its old wording only in rule_history', async () => {
  const { change, rule } = await openChange();
  await approveGuidanceChange(fixture, change);
  const reword = await call(writer, 'guidance', {
    action: 'open',
    drafts: [{ action: 'reword', base_version: 1, rule, wording: 'Keep the quetzal.' }],
    project: 'ENG',
    reason: 'r',
    session: 's-1',
    title: 't',
  });
  const next = /^(ENG-c\d+) · /m.exec(reword)?.[1] ?? '';
  const asked = { project: 'ENG', query: 'quetzal' };
  expect(await call(reader, 'search', { ...asked, kind: 'rules' })).toContain(
    '\nnothing matched; ',
  );
  expect(await call(reader, 'search', { ...asked, kind: 'rule_history' })).toContain(
    `\n${rule} · draft · principle · Keep cells whole`,
  );
  await approveGuidanceChange(fixture, next);
  expect(await call(reader, 'search', { ...asked, kind: 'rules' })).toContain(
    `\n${rule} v2 · in force · principle · Keep cells whole`,
  );
  expect(await call(reader, 'search', asked)).not.toContain(rule);
});
