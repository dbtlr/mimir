import { afterAll, beforeAll, expect, test } from 'bun:test';

import { consoleSchemas, encodeCaller } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import type { NewAccessGrant } from '@mimir/core';
import {
  createTestStore,
  enableWorkflowForTest,
  pairTestDevice,
  saveWorkflowAsRead,
  WINDOW_VERSION,
  workflowDraft,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { createGrantAccess, grantReadsIn, padProjectIn } from './access-grant';
import type { CredentialKind } from './access-grant';
import { createMcpHandler } from './mcp';
import { call, refusal } from './mcp-fixtures';

/*
 * Workflow settings over the MCP endpoint: every client reads them within its scope, and none
 * finds a way to change them.
 */

let fixture: TestStore;
let operator: LocalEngine;
let reader: Client;
let manager: Client;
let device: Client;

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
  operator = new LocalEngine(fixture.store.withCaller('console'));
  await operator.create({ key: 'ENG', name: 'Engine', type: 'project' });
  await operator.create({ key: 'OTH', name: 'Other', type: 'project' });
  await saveWorkflowAsRead(operator, 'ENG');
  await saveWorkflowAsRead(operator, 'OTH');
  const grant = async (input: NewAccessGrant) =>
    connect((await fixture.accessGrants.create(input)).token);
  reader = await grant({ access: 'read', name: 'reader', projects: ['ENG'] });
  manager = await grant({ access: 'manage', name: 'manager' });
  device = await connect(await pairTestDevice(fixture.tokens, 'laptop'), 'device');
});

afterAll(async () => {
  await Promise.all([reader, manager, device].map((client) => client.close()));
  await fixture.close();
});

test('every client reads the same settings, marked off, and an earlier revision by its number', async () => {
  const view = { id: 'ENG', view: 'workflow' };
  const text = await call(reader, 'get', view);
  expect(text).toStartWith('ENG workflow · off · revision 1 · saved ');
  expect(text).toContain('\nmerge_owner: agent (project)\n');
  for (const client of [manager, device]) {
    expect(await call(client, 'get', view)).toBe(text);
  }
  const defaults = await call(reader, 'get', { ...view, history: true, revision: 0 });
  expect(defaults).toStartWith('ENG workflow · off · revision 0 of 1 · defaults');
  expect(defaults).toContain('\nHistory\nrevision 1: saved ');
});

test('a project outside the grant reads as one that does not exist, and a task has no workflow', async () => {
  const outside = await refusal(reader, 'get', { id: 'OTH', view: 'workflow' });
  const missing = await refusal(reader, 'get', { id: 'NONE', view: 'workflow' });
  expect(outside.code).toBe('not_found');
  expect(outside.message).toBe(missing.message.replace('NONE', 'OTH'));
  expect((await refusal(manager, 'get', { id: 'ENG-1', view: 'workflow' })).code).toBe(
    'validation',
  );
});

test('a manage grant and a paired device are offered no way to change them', async () => {
  const before = await operator.workflow({ history: true, project: 'ENG' });
  for (const client of [manager, device]) {
    const { tools } = await client.listTools();
    for (const { inputSchema, name } of tools) {
      expect(Object.keys(inputSchema.properties ?? {}), name).not.toContain('settings');
    }
    for (const input of [
      { id: 'ENG', settings: workflowDraft() },
      { id: 'ENG', merge_owner: 'operator' },
      { id: 'ENG', workflow: workflowDraft() },
      {
        enabled: true,
        generation: before.generation,
        id: 'ENG',
        revision: before.revision,
        version: before.version,
      },
    ]) {
      expect((await refusal(client, 'edit', input)).code).toBe('validation');
    }
  }
  // The save exists for the console alone, and the grant's Engine has no such method.
  expect(Object.keys(consoleSchemas)).toContain('saveWorkflow');
  expect(Object.keys(consoleSchemas)).toContain('setWorkflowEnabled');
  const authority = createGrantAccess({
    engineFor: (caller) => new LocalEngine(fixture.store.withCaller(encodeCaller(caller))),
    padProject: padProjectIn(fixture.store),
    reads: grantReadsIn(fixture.store),
    verifyDevice: fixture.tokens.verify,
    verifyGrant: fixture.accessGrants.verify,
  });
  const token = await pairTestDevice(fixture.tokens, 'desk');
  const request = new Request('http://host.test/mcp', {
    headers: { authorization: `Bearer ${token}` },
  });
  expect('console' in (await authority(request, 'device')).engine).toBe(false);
  expect(await operator.workflow({ history: true, project: 'ENG' })).toEqual(before);
});

test('a writer starts a shared step and a paired device completes it from the progress read', async () => {
  const project = 'CSV';
  await operator.create({ key: project, name: 'CSV', type: 'project' });
  const initiative = await operator.create({
    parent: project,
    title: 'Import',
    type: 'initiative',
  });
  const phase = await operator.create({ parent: initiative.id, title: 'Read', type: 'phase' });
  const { id } = await operator.deliveryCreate({ phase: phase.id, title: 'Reader' });
  await enableWorkflowForTest(fixture.db, project);
  const { token } = await fixture.accessGrants.create({
    access: 'write',
    name: 'builder',
    projects: [project],
  });
  const writer = await connect(token);
  try {
    const read = { id, view: 'progress' };
    const step = {
      action: 'progress',
      attempt: 'build-1',
      id,
      step: 'implement',
      work_revision: '54b2adc',
    };
    const initial = await call(writer, 'get', read);
    const started = await call(writer, 'note', {
      ...step,
      next: 'Test CSV imports.',
      request_id: 'started-1',
      state: 'started',
      version: /^version: (\S+)$/m.exec(initial)?.[1],
    });
    expect(started).toContain('recorded: 1');
    const handoff = await call(device, 'get', read);
    expect(handoff).toContain('grant:builder');
    expect(handoff).toContain(`get ${id} with view progress and history true`);
    await call(device, 'note', {
      ...step,
      next: 'Review the change.',
      request_id: 'finished-1',
      result: 'commit 54b2adc',
      state: 'completed',
      version: /^version: (\S+)$/m.exec(handoff)?.[1],
    });
    const history = await call(writer, 'get', { ...read, history: true });
    expect(history).toContain('grant:builder');
    expect(history).toContain('device:laptop');
    expect(history).toContain('result: commit 54b2adc');
  } finally {
    await writer.close();
  }
});
