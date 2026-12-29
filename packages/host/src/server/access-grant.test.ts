import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import {
  encodeCaller,
  engineSchemas,
  FACET_NAMES,
  LIST_FACET_NAMES,
  WRITE_ECHO_FACETS,
} from '@mimir/contract';
import type { EngineMethods } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import {
  createTestStore,
  enableWorkflowForTest,
  errorOf,
  pairTestDevice,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { z } from 'zod';

import { createGrantAccess, grantReadsIn, padProjectIn, UnauthorizedError } from './access-grant';
import type { CredentialKind } from './access-grant';
import { GRANT_RULES } from './access-grant-rules';
import { OUTSIDE_PROJECT, projectScope } from './project-scope';

/*
 * An access grant is a remote client's whole board access. Each case goes
 * through the credential a client presents. ENG and OPS are granted to the
 * writer; every title in OTH says "secret", so no answer may hold that word.
 */

type Method = keyof typeof engineSchemas;
type Call = (input: unknown) => Promise<unknown>;

let fixture: TestStore;
let engine: LocalEngine;
let writer: EngineMethods;
let reader: EngineMethods;
let manager: EngineMethods;
let ids: {
  answer: string;
  artifact: string;
  asked: string;
  change: string;
  delivery: string;
  pad: string;
  rule: string;
  task: string;
};
let foreign: {
  artifact: string;
  change: string;
  decision: string;
  delivery: string;
  pad: string;
  rule: string;
  seed: string;
  task: string;
};

const request = (authorization?: string) =>
  new Request('http://host.test/mcp', {
    headers: authorization === undefined ? {} : { authorization },
  });

function access() {
  return createGrantAccess({
    engineFor: (client) => new LocalEngine(fixture.store.withCaller(encodeCaller(client))),
    padProject: padProjectIn(fixture.store),
    reads: grantReadsIn(fixture.store),
    verifyDevice: fixture.tokens.verify,
    verifyGrant: fixture.accessGrants.verify,
  });
}

const connect = async (token: string, kind: CredentialKind = 'grant') =>
  (await access()(request(`Bearer ${token}`), kind)).engine;

async function grant(name: string, level: 'read' | 'write', projects: string[]) {
  const { token } = await fixture.accessGrants.create({ access: level, name, projects });
  return connect(token);
}

/** Call a method by name, as a transport that dispatches on one does. */
const call = (target: EngineMethods, method: string, input: unknown): Promise<unknown> =>
  (target as unknown as Record<string, Call>)[method]!(input);

const board = async (key: string, prefix: string) => {
  await engine.create({ key, name: `${prefix}board`, type: 'project' });
  await engine.create({ parent: key, title: `${prefix}plan`, type: 'initiative' });
  await engine.create({ parent: `${key}-1`, title: `${prefix}phase`, type: 'phase' });
  const task = async (title: string, upstream?: string) =>
    (
      await engine.create({
        parent: `${key}-2`,
        title: `${prefix}${title}`,
        type: 'task',
        ...(upstream === undefined ? {} : { upstream }),
      })
    ).id;
  return { task };
};

beforeAll(async () => {
  fixture = await createTestStore();
  engine = new LocalEngine(fixture.store);
  const eng = await board('ENG', '');
  await board('OPS', '');
  const oth = await board('OTH', 'secret ');

  const secretTask = await oth.task('blocker');
  const secretDependent = await oth.task('dependent');
  const secretSeed = await engine.seedCreate({
    kind: 'idea',
    project: 'OTH',
    title: 'secret seed',
  });
  const task = await eng.task('Waits elsewhere', secretSeed.id);
  await engine.depend({ id: task, on: [secretTask] });
  await engine.depend({ id: secretDependent, on: [task] });
  const asked = await engine.seedCreate({
    kind: 'idea',
    project: 'ENG',
    requester: 'OTH',
    title: 'Asked for',
  });
  await engine.seedPromote({ id: asked.id, link: secretTask });
  const delivery = await engine.deliveryCreate({ phase: 'ENG-2', tasks: [task], title: 'Attempt' });
  await engine.deliveryUpdate({ follow_ups: [secretSeed.id], id: delivery.id });
  const artifact = await engine.attach({ content: 'Body', links: [task], title: 'Report' });
  const decided = { class: 'other' as const, options: ['A', 'B'], recommended: 1 };
  const answer = await engine.decide({ ...decided, project: 'ENG', question: 'Which?' });
  const guidance = async (project: string, prefix: string) => {
    const text = `${prefix}text`;
    const rule = { applies_to: text, title: text, why: text, wording: text };
    const change = await engine.guidanceOpen({
      drafts: [{ ...rule, action: 'add', kind: 'principle' }],
      project,
      reason: text,
      session: 'fixture',
      title: text,
    });
    return { change: change.id, rule: `${project}-g1` };
  };
  const pad = await engine.scratchCreate({ anchors: [task], project: 'ENG', title: 'Pad' });
  ids = {
    answer: answer.id,
    artifact: artifact.id,
    asked: asked.id,
    delivery: delivery.id,
    pad: pad.id,
    task,
    ...(await guidance('ENG', '')),
  };
  // A seed on another board is the one foreign record a change can name.
  await engine.guidanceFollowUps({ follow_ups: [task, secretSeed.id], id: ids.change });
  foreign = {
    artifact: (await engine.attach({ content: 'secret', project: 'OTH', title: 'secret report' }))
      .id,
    decision: (await engine.decide({ ...decided, project: 'OTH', question: 'secret?' })).id,
    delivery: (await engine.deliveryCreate({ phase: 'OTH-2', title: 'secret attempt' })).id,
    pad: (await engine.scratchCreate({ project: 'OTH', title: 'secret pad' })).id,
    seed: secretSeed.id,
    task: secretTask,
    ...(await guidance('OTH', 'secret ')),
  };
  reader = await grant('reader', 'read', ['ENG']);
  writer = await grant('writer', 'write', ['ENG', 'OPS']);
  const { token } = await fixture.accessGrants.create({ access: 'manage', name: 'manager' });
  manager = await connect(token);
});

afterAll(async () => {
  await fixture.close();
});

/** What a call rejects with; undefined when it completes. */
const rejection = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('a credential', () => {
  test('missing, malformed, wrong, a device’s, revoked, or expired is one refusal', async () => {
    const device = await pairTestDevice(fixture.tokens, 'laptop');
    const revoked = await fixture.accessGrants.create({
      access: 'read',
      name: 'revoked',
      projects: ['ENG'],
    });
    await fixture.accessGrants.revoke('revoked');
    const expiring = await fixture.accessGrants.create({
      access: 'read',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      name: 'expiring',
      projects: ['ENG'],
    });
    const held = await connect(expiring.token);
    try {
      setSystemTime(new Date(Date.now() + 60_000));
      for (const authorization of [
        undefined,
        '',
        expiring.token,
        `Basic ${expiring.token}`,
        'Bearer ',
        'Bearer wrong',
        `Bearer ${device}`,
        `Bearer ${revoked.token}`,
        `Bearer ${expiring.token}`,
      ]) {
        const refused = await rejection(() => access()(request(authorization), 'grant'));
        expect(refused).toBeInstanceOf(UnauthorizedError);
        expect(refused).toEqual(new UnauthorizedError());
      }
      // A client that connected before the expiry is refused on its next call.
      expect(await rejection(() => held.projects({}))).toBeInstanceOf(UnauthorizedError);
    } finally {
      setSystemTime();
    }
  });

  test('a grant revoked between two calls is refused on the second', async () => {
    const held = await grant('session', 'write', ['ENG']);
    expect(await held.projects({})).toHaveLength(1);
    await fixture.accessGrants.revoke('session');
    expect(await rejection(() => held.projects({}))).toBeInstanceOf(UnauthorizedError);
  });
});

/** The methods no grant reaches: the operator's own, and the page a brief is written from. */
const REFUSED = [
  'exceptTask',
  'getBrief',
  'guidanceApprove',
  'guidanceDecline',
  'guidanceSendBack',
  'inbox',
  'inboxDismiss',
  'inboxRead',
  'latestBrief',
  'markBriefRead',
  'packedPage',
  'saveBrief',
];
const methods = Object.keys(engineSchemas) as Method[];
const allowed = methods.filter(
  (method) => !REFUSED.includes(method) && method !== 'recordAgreement',
);

describe('the methods', () => {
  test('every Engine method is classified', () => {
    expect(Object.keys(GRANT_RULES).toSorted()).toEqual(methods.toSorted());
  });

  test('a method with no classification is refused', async () => {
    const rules = GRANT_RULES as Partial<Record<Method, unknown>>;
    const { status } = rules;
    delete rules.status;
    try {
      expect(await errorOf(writer.status({ id: 'ENG' }))).toMatchObject({
        code: 'validation',
        message: 'status is not available through an access grant',
      });
    } finally {
      rules.status = status;
    }
  });

  test.each(REFUSED)('%s is refused at every level that may write', async (method) => {
    for (const target of [writer, manager]) {
      expect(await errorOf(call(target, method, { id: 'ENG-b1', project: 'ENG' }))).toMatchObject({
        code: 'validation',
        hint: expect.stringMatching(/operator/),
        message: `${method} is not available through an access grant`,
      });
    }
  });

  test('the console namespace is not there to call', () => {
    expect(Object.keys(writer).toSorted()).toEqual(methods.toSorted());
    expect('console' in writer).toBe(false);
  });

  test.each(methods.filter((method) => engineSchemas[method].kind === 'mutation'))(
    'a read grant is refused %s, and told why',
    async (method) => {
      expect(await errorOf(call(reader, method, { id: ids.task }))).toMatchObject({
        code: 'validation',
        ...(method === 'recordAgreement'
          ? { hint: expect.stringMatching(/paired device/) }
          : {
              hint: `ask the operator for a grant with ${/archive/.test(method) ? 'manage' : 'write'} access`,
              message: 'this access grant is read-only; nothing was written',
            }),
      });
    },
  );

  test('a write grant that may not create a project is not told whether its key is taken', async () => {
    const refused = await errorOf(writer.create({ key: 'NEW', name: 'New', type: 'project' }));
    expect(await errorOf(writer.create({ key: 'OTH', name: 'New', type: 'project' }))).toEqual(
      refused,
    );
  });
});

/** The input fields that name a project or a record. */
const PROJECT_FIELDS = new Set(['project', 'board', 'requester']);
const RECORD_FIELDS = new Set([
  'anchors',
  'departs_from',
  'delivery',
  'dependsOn',
  'follow_ups',
  'id',
  'ids',
  'link',
  'links',
  'on',
  'parent',
  'phase',
  'ref',
  'relate',
  'related',
  'relies_on',
  'replaces',
  'rule',
  'source',
  'sources',
  'task',
  'tasks',
  'to',
  'unfollow_ups',
  'unrelate',
  'unsource',
  'untasks',
  'upstream',
]);
/** The text fields that name neither; a new text field fails until it is put on one side. */
const PLAIN_FIELDS = new Set(
  (
    'attempt model provider request_id result version work_revision ' +
    'agreement applies_to branch case content description externalRef external_ref field finding findings harness host key ' +
    'name next note option_details options priority q query question reading reason remote session size summary tag tags ' +
    'target text timeZone title untag value why wording workerHarness workerSession'
  ).split(' '),
);
/** `block`'s `on` names who can clear the block, not a record. */
const clearsBlock = (method: Method, field: string) => field === 'on' && /block/i.test(method);
const namesRecord = (method: Method, field: string) =>
  RECORD_FIELDS.has(field) && !clearsBlock(method, field);

/**
 * A text field of an input, where it sits, and whether its schema takes a bare
 * project key alone. A list of text is one field, the list itself.
 */
type TextField = { name: string; path: (number | string)[]; project: boolean };
type Sample = { value: unknown; fields: TextField[] };

/** Every shape an input takes, filled in, with the text fields each one holds. */
function samples(schema: z.core.$ZodType, field: string, method: Method): Sample[] {
  const { def } = (schema as z.core.$ZodTypes)._zod;
  switch (def.type) {
    case 'optional':
    case 'nullable': {
      return samples(def.innerType, field, method);
    }
    case 'object': {
      return Object.entries(def.shape).reduce<Sample[]>(
        (partial, [key, inner]) =>
          partial.flatMap((sofar) =>
            samples(inner, key, method).map((next) => ({
              fields: [
                ...sofar.fields,
                ...next.fields.map((found) => ({ ...found, path: [key, ...found.path] })),
              ],
              value: { ...(sofar.value as object), [key]: next.value },
            })),
          ),
        [{ fields: [], value: {} }],
      );
    }
    case 'array': {
      return samples(def.element, field, method).map(({ fields, value }) => ({
        fields: fields.map((found) => ({
          ...found,
          path: found.path.length === 0 ? [] : [0, ...found.path],
        })),
        value: [value],
      }));
    }
    case 'union': {
      // A status selector is one enum or a list of it; each option of `create` is its own shape.
      return def.options.flatMap((option) => samples(option, field, method));
    }
    case 'string': {
      const project = PROJECT_FIELDS.has(field) || !z.safeParse(schema, ids.task).success;
      const record = namesRecord(method, field) ? ids.task : 'text';
      return [{ fields: [{ name: field, path: [], project }], value: project ? 'ENG' : record }];
    }
    case 'enum': {
      return [{ fields: [], value: Object.values(def.entries)[0] }];
    }
    case 'literal': {
      return [{ fields: [], value: def.values[0] }];
    }
    case 'number': {
      return [{ fields: [], value: 1 }];
    }
    case 'boolean': {
      return [{ fields: [], value: true }];
    }
    case 'date': {
      return [{ fields: [], value: new Date() }];
    }
    default: {
      throw new Error(`no sample for ${field}: ${def.type}`);
    }
  }
}

/** The input with `name` put in the field at `path`, or added to the list there. */
function naming(value: unknown, path: readonly (number | string)[], name: string): unknown {
  const [key, ...rest] = path;
  if (key === undefined) {
    return Array.isArray(value) ? [...(value as unknown[]), name] : name;
  }
  const inner = naming(Reflect.get(value as object, key), rest, name);
  return Array.isArray(value)
    ? (value as unknown[]).with(Number(key), inner)
    : { ...(value as object), [key]: inner };
}

const samplesOf = (method: Method) => samples(engineSchemas[method].input, method, method);

const filterBy = (field: string, op: 'eq' | 'in', value: string) =>
  reader.list({ filters: [{ field, op, value }], project: 'ENG' });

describe('a record outside the grant', () => {
  test.each(allowed)(
    '%s refuses a foreign name in any field, whether or not it exists',
    async (method) => {
      let tried = 0;
      for (const { fields, value } of samplesOf(method)) {
        for (const { name: field, path, project } of fields) {
          const named = PROJECT_FIELDS.has(field) || namesRecord(method, field);
          expect({
            field,
            known: named || clearsBlock(method, field) || PLAIN_FIELDS.has(field),
          }).toEqual({
            field,
            known: true,
          });
          if (!named) {
            continue;
          }
          // A Scratchpad's id is a UUID, with no key to read; its own cases are below.
          if (field === 'id' && method.startsWith('scratch')) {
            continue;
          }
          for (const name of project ? ['OTH', 'ZZZ'] : [foreign.task, 'OTH-999', 'ZZZ-1']) {
            const refused = await errorOf(call(writer, method, naming(value, path, name)));
            expect({ code: refused.code, field, message: refused.message }).toEqual({
              code: 'not_found',
              field,
              message: `${name} doesn't exist`,
            });
            tried += 1;
          }
        }
      }
      if (!['projects', 'projectsByRemote'].includes(method) && !method.startsWith('scratch')) {
        expect(tried).toBeGreaterThan(0);
      }
    },
  );

  test('by any kind of id gets the refusal the Engine gives a missing one', async () => {
    for (const [method, id, missing] of [
      ['getNode', 'OTH', 'ZZZ'],
      ['getNode', foreign.task, 'ENG-999'],
      ['getArtifact', foreign.artifact, 'ENG-a999'],
      ['getSeed', foreign.seed, 'ENG-s999'],
      ['getDelivery', foreign.delivery, 'ENG-d999'],
      ['getDecision', foreign.decision, 'ENG-q999'],
      ['getGuidanceRule', foreign.rule, 'ENG-g999'],
      ['getGuidanceChange', foreign.change, 'ENG-c999'],
      ['done', foreign.task, 'ENG-999'],
      ['annotate', foreign.task, 'ENG-999'],
    ] as const) {
      const input = method === 'annotate' ? { content: 'x' } : {};
      const refused = await errorOf(call(writer, method, { ...input, id }));
      const absent = await errorOf(call(engine, method, { ...input, id: missing }));
      expect([refused.code, refused.message, refused.hint]).toEqual([
        absent.code,
        absent.message.replaceAll(missing, id),
        absent.hint?.replaceAll(missing, id),
      ]);
    }
  });

  test('named by a filter is refused, and one within the grant still filters', async () => {
    expect((await errorOf(filterBy('upstream', 'eq', foreign.seed))).code).toBe('not_found');
    expect((await errorOf(filterBy('id', 'in', `${ids.task}, OTH-3`))).message).toBe(
      "OTH-3 doesn't exist",
    );
    expect((await filterBy('id', 'in', ids.task)).total).toBe(1);
    expect((await filterBy('title', 'eq', 'OTH-3')).total).toBe(0);
  });

  test('a token that is no id at all is refused', async () => {
    for (const id of ['', 'eng-1', `${ids.task} `, 'constructor', ids.pad]) {
      expect((await errorOf(reader.getNode({ id }))).code).toBe('not_found');
    }
  });
});

const freeze = async (project: string) => {
  const pad = await engine.scratchCreate({ project, title: `${project} journal` });
  const input = { expectedUpdatedAt: pad.updatedAt, id: pad.id, summary: 'Done' };
  return { first: await engine.scratchFreeze(input), input };
};

describe('a Scratchpad', () => {
  const MISSING = '00000000-0000-4000-8000-000000000000';
  const padMethods = methods.filter(
    (method) =>
      method.startsWith('scratch') && 'id' in (engineSchemas[method].input as z.ZodObject).shape,
  );

  test('outside the grant reads and refuses as a missing one, in every method that takes one', async () => {
    expect(padMethods).toHaveLength(8);
    for (const method of padMethods) {
      const [sample] = samplesOf(method);
      for (const id of [foreign.pad, MISSING]) {
        const refused = await errorOf(call(writer, method, { ...(sample?.value as object), id }));
        expect([method, refused.code, refused.message, refused.hint]).toEqual([
          method,
          'not_found',
          `${id} doesn't exist`,
          undefined,
        ]);
      }
    }
    // A refusal of the input itself would tell a live foreign pad from a missing one.
    for (const id of [foreign.pad, MISSING]) {
      const blank = writer.scratchFreeze({ expectedUpdatedAt: new Date(), id, summary: ' ' });
      expect((await errorOf(blank)).message).toBe(`${id} doesn't exist`);
    }
    expect((await engine.scratchGet({ id: foreign.pad })).title).toBe('secret pad');
  });

  test('a retried freeze answers the artifact again, within the grant only', async () => {
    const own = await freeze('ENG');
    expect(await writer.scratchFreeze(own.input)).toEqual(own.first);
    const other = await freeze('OTH');
    expect((await errorOf(writer.scratchFreeze(other.input))).message).toBe(
      `${other.input.id} doesn't exist`,
    );
  });

  test('within the grant takes writes', async () => {
    const pad = await writer.scratchCreate({ project: 'ENG', title: 'Notes' });
    const noted = await writer.scratchCheckpoint({
      content: 'Started',
      expectedUpdatedAt: pad.updatedAt,
      id: pad.id,
    });
    expect(noted.journal.map((entry) => entry.content)).toEqual(['Started']);
  });
});

/** One input per query, asking for everything it can return. */
const queries = (): Partial<Record<Method, object>> => ({
  agreement: { history: true, id: ids.task },
  artifacts: { project: 'ENG' },
  decisions: { project: 'ENG' },
  deliveries: { project: 'ENG' },
  deliverySince: { id: ids.delivery, since: new Date(0) },
  getArtifact: { content: true, id: ids.artifact },
  getDecision: { id: ids.answer },
  getDelivery: { id: ids.delivery },
  getGuidanceChange: { history: true, id: ids.change },
  getGuidanceRule: { draft: true, history: true, id: ids.rule },
  getNode: { facets: FACET_NAMES, id: ids.task },
  getSeed: { content: true, id: ids.asked },
  guidanceChanges: { lifecycle: 'all', project: 'ENG' },
  guidanceRules: { project: 'ENG', state: 'all' },
  guidanceSearch: { history: true, project: 'ENG', query: 'text' },
  list: { facets: LIST_FACET_NAMES, project: 'ENG', status: 'all' },
  next: { delivery: ids.delivery, project: 'ENG', within: true },
  overview: { asOf: new Date(Date.now() + 400 * 24 * 60 * 60 * 1000), project: 'ENG' },
  progress: { history: true, id: ids.task },
  projects: { facets: FACET_NAMES },
  projectsByRemote: { remote: 'https://git.test/shared' },
  scratchGet: { id: ids.pad },
  scratchList: { project: 'ENG' },
  search: { project: 'ENG', query: ids.task },
  seeds: { project: 'ENG', status: 'all' },
  status: { id: ids.task },
  taskGuidance: { history: true, id: ids.task },
  tree: { facets: FACET_NAMES, id: 'ENG' },
  workflow: { history: true, project: 'ENG' },
});

const search = (query: string, limit?: number) =>
  reader.search({ project: 'ENG', query, ...(limit === undefined ? {} : { limit }) });

/** What the Engine itself answers for a node just written. */
const echo = async (id: string) => {
  const {
    decisions: _,
    items: __,
    ...node
  } = await engine.getNode({ facets: [...WRITE_ECHO_FACETS], id });
  return node;
};

describe('a read', () => {
  test('answers every query, and none shows a record outside the grant', async () => {
    for (const id of ['ENG', 'OTH']) {
      await engine.updateProject({ id, remote: 'https://git.test/shared' });
    }
    const inputs = queries();
    expect(Object.keys(inputs).toSorted()).toEqual(
      allowed.filter((method) => engineSchemas[method].kind === 'query').toSorted(),
    );
    for (const [method, input] of Object.entries(inputs)) {
      const raw = JSON.stringify(await call(engine, method, input));
      const answer = JSON.stringify(await call(reader, method, input));
      expect({ method, shown: /secret|OTH/.exec(answer)?.[0] }).toEqual({
        method,
        shown: undefined,
      });
      // The marker stands wherever the Engine's own answer names the other board.
      const dropped = ['projects', 'projectsByRemote', 'search'].includes(method);
      expect({ method, redacted: answer.includes(OUTSIDE_PROJECT) }).toEqual({
        method,
        redacted: raw.includes('OTH') && !dropped,
      });
      if (!raw.includes('OTH')) {
        expect(answer).toBe(raw);
      }
    }
  });

  test('keeps a redacted reference in its place', async () => {
    const node = await reader.getNode({ facets: ['deps', 'history'], id: ids.task });
    expect(node.status).toBe('awaiting');
    expect(node.upstream).toBe(OUTSIDE_PROJECT);
    expect(node.deps).toEqual({
      awaitingOn: [{ id: OUTSIDE_PROJECT }],
      blocking: [{ id: OUTSIDE_PROJECT }],
      dependsOn: [{ id: OUTSIDE_PROJECT }],
    });
    expect(node.history?.find((entry) => entry.kind === 'dependency')?.to).toBe(OUTSIDE_PROJECT);
    const [waiting] = (await reader.next({ delivery: ids.delivery, project: 'ENG', within: true }))
      .items;
    expect(waiting?.ignoredWaits).toEqual([OUTSIDE_PROJECT]);
    const delivery = await reader.getDelivery({ id: ids.delivery });
    expect(delivery.follow_ups).toMatchObject([
      { id: OUTSIDE_PROJECT, status: OUTSIDE_PROJECT, title: OUTSIDE_PROJECT },
    ]);
  });

  test('a guidance change hides a foreign follow-up, in the change and on both sides of its log', async () => {
    const { change } = ids;
    await engine.guidanceFollowUps({ id: change, unfollow_ups: [ids.task] });
    await engine.guidanceFollowUps({ follow_ups: [ids.task], id: change });
    const answer = await reader.getGuidanceChange({ history: true, id: change });
    expect(answer.follow_ups).toEqual([
      { id: ids.task, status: 'awaiting', title: 'Waits elsewhere' },
      { id: OUTSIDE_PROJECT, status: OUTSIDE_PROJECT, title: OUTSIDE_PROJECT },
    ]);
    const both = JSON.stringify({ follow_ups: [ids.task, OUTSIDE_PROJECT] });
    const foreignOnly = JSON.stringify({ follow_ups: [OUTSIDE_PROJECT] });
    expect(
      answer.history?.slice(-2).map(({ from_value, to_value }) => [from_value, to_value]),
    ).toEqual([
      [both, foreignOnly],
      [foreignOnly, both],
    ]);
    // Every method that answers with a change goes through the same redaction.
    const raw = await engine.getGuidanceChange({ history: true, id: change });
    const scope = projectScope((key) => key === 'ENG');
    const answering = allowed.filter(
      (method) => engineSchemas[method].output === engineSchemas.getGuidanceChange.output,
    );
    expect(answering).toContain('guidanceStartCheck');
    for (const method of answering) {
      const { redact } = GRANT_RULES[method] as {
        redact: (within: typeof scope, output: unknown) => unknown;
      };
      expect(redact(scope, raw), method).toEqual(answer);
    }
  });

  test('a reference between two granted projects is shown', async () => {
    const [from, to] = [
      await writer.create({ parent: 'ENG-2', title: 'Caller', type: 'task' }),
      await writer.create({ parent: 'OPS-2', title: 'Callee', type: 'task' }),
    ];
    const waiting = await writer.depend({ id: from.id, on: [to.id] });
    expect(waiting).toEqual(await echo(from.id));
    const { deps } = await writer.getNode({ id: from.id });
    expect(deps?.dependsOn).toMatchObject([{ id: to.id, title: 'Callee' }]);
  });

  test('a list of projects holds the granted ones', async () => {
    expect((await reader.projects({})).map((project) => project.id)).toEqual(['ENG']);
    expect((await writer.projects({ status: 'all' })).map((project) => project.id)).toEqual([
      'ENG',
      'OPS',
    ]);
  });

  test('search never tells a foreign record from a missing one', async () => {
    for (const [present, missing] of [
      [foreign.task, 'OTH-999'],
      [foreign.seed.toLowerCase(), 'oth-s999'],
      ['OTH', 'ZZZ'],
    ] as const) {
      expect(await search(present)).toEqual(await search(missing));
    }
    // The task links to records on both boards; only its own board's are returned or counted.
    const hits = await search(ids.task);
    expect(hits.items.map((hit) => hit.project)).toEqual(hits.items.map(() => 'ENG'));
    expect(hits.items.length).toBeGreaterThan(1);
    expect(hits.total).toBe(hits.items.length);
    expect(await search(ids.task, 1)).toEqual({
      ...hits,
      items: hits.items.slice(0, 1),
      returned: 1,
    });
    expect((await errorOf(search('plan', 0))).code).toBe('validation');
  });

  test('an id search keeps the project’s own links when another board has newer ones', async () => {
    const { id } = await engine.create({ parent: 'ENG-2', title: 'Waited on', type: 'task' });
    const report = await engine.attach({ content: 'Body', links: [id], title: 'Findings' });
    const before = await search(id);
    expect(before.items.map((hit) => hit.id).toSorted()).toEqual(
      [id, 'ENG-2', report.id].toSorted(),
    );
    for (let n = 1; n <= 9; n++) {
      const dependent = await engine.create({
        parent: 'OTH-2',
        title: `secret wait ${String(n)}`,
        type: 'task',
      });
      await engine.depend({ id: dependent.id, on: [id] });
    }
    expect(await search(id)).toEqual(before);
  });
});

describe('a write', () => {
  test('stores the grant in history and answers what the Engine reads back', async () => {
    const task = await writer.create({ parent: 'ENG-2', title: 'Remote work', type: 'task' });
    // The caller's own handles are stored as sent; the grant adds none.
    const started = await writer.start({ harness: 'codex', id: task.id, session: 's-1' });
    expect(started).toMatchObject({ harness: 'codex', host: null, session: 's-1' });
    expect(started).toEqual(await echo(task.id));
    const { history } = await engine.getNode({ facets: ['history'], id: task.id });
    expect(history?.map((entry) => entry.caller)).toEqual(['grant:writer']);
    const seed = await writer.seedCreate({ kind: 'bug', project: 'OPS', title: 'Broken' });
    await writer.seedReject({ id: seed.id, reason: 'Fixed' });
    expect((await engine.getSeed({ id: seed.id })).history.map((entry) => entry.caller)).toEqual([
      'grant:writer',
    ]);
  });

  test('a grant drafts guidance as itself and names its session', async () => {
    const drafting = { id: ids.change, session: 's-1' };
    const draft = { edit: 1, rule: ids.rule, title: 'Remote words' };
    await writer.guidanceDraft({ ...drafting, draft });
    const { history } = await engine.getGuidanceChange({ history: true, id: ids.change });
    expect(history?.at(-1)).toMatchObject({ caller: 'grant:writer', session: 's-1' });
  });

  test('an outline is filed under the grant, across the projects it holds', async () => {
    const callee = await writer.create({ parent: 'OPS-2', title: 'Callee', type: 'task' });
    const outline = {
      entries: [
        { name: 'phase', title: 'Remote phase', type: 'phase' as const },
        {
          dependsOn: [callee.id],
          name: 'task',
          parent: 'phase',
          title: 'Remote task',
          type: 'task' as const,
        },
      ],
      parent: 'ENG-1',
    };
    const filed = await writer.createOutline(outline);
    const [, task] = filed.entries;
    expect(task?.dependsOn).toEqual([{ id: callee.id, name: null, title: 'Callee' }]);
    const { history } = await engine.getNode({ facets: ['history'], id: task?.id ?? '' });
    expect(history?.map((entry) => entry.caller)).toEqual(['grant:writer']);
  });

  test('an outline cannot probe another board by naming an entry after its record', async () => {
    const refusals = [];
    for (const name of [foreign.task, 'OTH-999']) {
      const { code, message } = await errorOf(
        writer.createOutline({
          entries: [
            { name, title: 'Decoy', type: 'task' },
            { dependsOn: [name], name: 'probe', title: 'Probe', type: 'task' },
          ],
          parent: 'ENG-1',
        }),
      );
      refusals.push({ code, message: message.replaceAll(name, 'ID') });
    }
    expect(refusals[0]).toEqual(refusals[1]);
    expect(refusals[0]?.message).toContain('entry 1 ("ID")');
  });

  test('a blank requester files the seed as the board’s own', async () => {
    const seed = await writer.seedCreate({
      kind: 'idea',
      project: 'ENG',
      requester: '',
      title: 'Self-filed',
    });
    expect(seed.requester).toBeNull();
  });

  test('an echo redacts another board as a read does', async () => {
    const seed = await writer.seedPromote({ id: ids.asked, parent: 'ENG-2' });
    expect(seed.seed.requester).toBe(OUTSIDE_PROJECT);
    expect(seed.seed.spawned).toEqual([OUTSIDE_PROJECT, seed.spawnedId]);
    const parked = await writer.park({ id: ids.task });
    expect(parked).toMatchObject({ upstream: OUTSIDE_PROJECT });
    expect(await writer.unpark({ id: ids.task })).toMatchObject({ upstream: OUTSIDE_PROJECT });
    const spare = await writer.seedCreate({ kind: 'idea', project: 'ENG', title: 'Spare' });
    expect(await writer.park({ id: spare.id })).toMatchObject({
      id: spare.id,
      lifecycle: 'parked',
    });
  });

  test('a write that echoes another board’s record redacts it', async () => {
    const id = ids.delivery;
    const echoes = [
      await writer.deliveryLimitation({ id, text: 'Slow on large boards' }),
      await writer.deliveryDecline({ finding: 'Rename it', id, reason: 'Later' }),
      await writer.deliveryUpdate({ agreement: 'Ship it', id }),
      await writer.annotate({ content: 'Noted', id: ids.task }),
      await writer.groom({ ids: [ids.task], state: 'groomed' }),
      await writer.seedUpdate({ id: ids.asked, title: 'Asked for again' }),
    ];
    for (const echoed of echoes) {
      expect(JSON.stringify(echoed)).toContain(OUTSIDE_PROJECT);
      expect(JSON.stringify(echoed)).not.toMatch(/secret|OTH/);
    }
  });
});

describe('a write with effects on another board', () => {
  test('triage reports and notes a foreign seed’s end without its id or reason', async () => {
    const seed = await engine.seedCreate({ kind: 'bug', project: 'OTH', title: 'secret bug' });
    const task = await engine.create({
      parent: 'ENG-2',
      title: 'Waits for a fix',
      type: 'task',
      upstream: seed.id,
    });
    await engine.update({ delivery: ids.delivery, id: task.id });
    await engine.seedResolve({ id: seed.id, reason: 'secret reason' });
    const own = await engine.seedCreate({ kind: 'bug', project: 'ENG', title: 'Own bug' });
    const near = await engine.create({
      parent: 'ENG-2',
      title: 'Waits nearby',
      type: 'task',
      upstream: own.id,
    });
    await engine.seedReject({ id: own.id, reason: 'Not a bug' });

    const report = await writer.triage({ board: 'ENG' });
    expect(report.upstreamResolutions).toMatchObject([
      { annotated: true, reason: OUTSIDE_PROJECT, task: task.id, upstream: OUTSIDE_PROJECT },
      { annotated: true, reason: 'Not a bug', task: near.id, upstream: own.id },
    ]);
    const facets = ['annotations' as const];
    const marked = `upstream ${OUTSIDE_PROJECT} resolved`;
    const read = await reader.getNode({ facets, id: task.id });
    expect(read.annotations?.map((entry) => entry.content)).toEqual([marked]);
    const nearby = await reader.getNode({ facets, id: near.id });
    expect(nearby.annotations?.map((entry) => entry.content)).toEqual([
      `upstream ${own.id} rejected: Not a bug`,
    ]);
    const since = await reader.deliverySince({ id: ids.delivery, since: new Date(0) });
    const noted = since.events.find((event) => event.kind === 'note' && event.record === task.id);
    expect(noted?.text).toBe(marked);
    expect(JSON.stringify([report, since, await reader.tree({ facets, id: 'ENG' })])).not.toMatch(
      /secret|OTH/,
    );
  });

  test('a note that only reads like triage’s, and names no seed, is shown as written', async () => {
    const content = 'upstream gateway resolved: restart completed';
    await writer.annotate({ content, id: ids.task });
    const read = await reader.getNode({ facets: ['annotations'], id: ids.task });
    expect(read.annotations?.map((entry) => entry.content)).toContain(content);
  });

  test('a triage failure is reported without the fault’s own words', async () => {
    const faulty: EngineMethods = Object.assign(new LocalEngine(fixture.store), {
      triage: async () => ({
        board: 'ENG',
        dryRun: false,
        failures: [{ message: 'secret row OTH-s1 is unreadable', task: 'ENG-3' }],
        parked: 0,
        readyToResolve: [],
        untriaged: [],
        upstreamResolutions: [],
      }),
    });
    const { token } = await fixture.accessGrants.create({
      access: 'write',
      name: 'triager',
      projects: ['ENG'],
    });
    const authorize = createGrantAccess({
      engineFor: () => faulty,
      padProject: padProjectIn(fixture.store),
      reads: grantReadsIn(fixture.store),
      verifyDevice: fixture.tokens.verify,
      verifyGrant: fixture.accessGrants.verify,
    });
    const { engine: held } = await authorize(request(`Bearer ${token}`), 'grant');
    expect((await held.triage({ board: 'ENG' })).failures).toEqual([
      { message: 'triage could not finish this task', task: 'ENG-3' },
    ]);
  });

  test("edits a project's description and direction", async () => {
    await engine.create({ key: 'EDT', name: 'Editing', type: 'project' });
    const editor = await grant('editor', 'write', ['EDT']);
    const edited = await editor.updateProject({
      description: 'What the board is for',
      id: 'EDT',
      next: 'Where it is headed',
    });
    expect(edited.description).toBe('What the board is for');
  });
});

describe('a manage grant', () => {
  test('reads every project whole, an archived one and one created after it included', async () => {
    const facets = [...FACET_NAMES];
    expect(await manager.getNode({ facets, id: ids.task })).toEqual(
      await engine.getNode({ facets, id: ids.task }),
    );
    await engine.create({ key: 'AFT', name: 'After', type: 'project' });
    await engine.archive({ id: 'AFT' });
    const all = { status: 'all' } as const;
    expect(await manager.projects(all)).toEqual(await engine.projects(all));
    expect((await manager.projects(all)).map(({ id }) => id)).toContain('AFT');
    expect((await manager.scratchGet({ id: foreign.pad })).title).toBe('secret pad');
  });

  test('is refused a missing project or record as every other grant is', async () => {
    for (const id of ['ZZZ', 'ZZZ-1', 'ENG-999']) {
      const { code, hint, message } = await errorOf(manager.getNode({ id }));
      const { code: _, ...other } = await errorOf(writer.getNode({ id }));
      expect({ code, hint, message }).toMatchObject({
        code: 'not_found',
        hint: other.hint,
        message: `${id} doesn't exist`,
      });
    }
  });
});

describe('a paired device', () => {
  test('has what a manage grant has, and writes under its own name whatever a grant is called', async () => {
    const token = await pairTestDevice(fixture.tokens, 'manager');
    const device = await connect(token, 'device');
    const all = { status: 'all' } as const;
    expect(await device.projects(all)).toEqual(await manager.projects(all));
    for (const method of REFUSED) {
      const input = { id: 'ENG-b1', project: 'ENG' };
      expect(await errorOf(call(device, method, input))).toEqual(
        await errorOf(call(manager, method, input)),
      );
    }

    await device.create({ key: 'DEV', name: 'From a device', type: 'project' });
    await device.create({ parent: 'DEV', title: 'Plan', type: 'initiative' });
    const task = await device.create({ parent: 'DEV-1', title: 'Work', type: 'task' });
    await device.start({ id: task.id });
    await manager.submit({ id: task.id });
    const { history } = await engine.getNode({ facets: ['history'], id: task.id });
    expect(history?.map(({ caller }) => caller)).toEqual(['device:manager', 'grant:manager']);
  });

  test('is refused on its next call once it is unpaired', async () => {
    const held = await connect(await pairTestDevice(fixture.tokens, 'session'), 'device');
    await held.projects({});
    await fixture.tokens.revoke('session');
    expect(await rejection(() => held.projects({}))).toBeInstanceOf(UnauthorizedError);
  });
});

const phase = async (project: string, title: string) =>
  (await engine.create({ parent: `${project}-1`, title, type: 'phase' })).id;
const task = async (parent: string, title: string) =>
  (await engine.create({ parent, title, type: 'task' })).id;

describe('a refusal that names a record on another board', () => {
  const HIDDEN_HINT =
    'the loop runs through a record outside this project; the operator, a paired device, or a manage grant can remove the dependency';
  let held: string;
  let heldTask: string;
  let waiting: string;
  let waitingTask: string;
  let empty: string;
  let other: string;
  let otherTask: string;
  let movable: string;

  beforeAll(async () => {
    held = await phase('ENG', 'Held');
    heldTask = await task(held, 'Held work');
    waiting = await phase('ENG', 'Waiting');
    waitingTask = await task(waiting, 'Waiting work');
    empty = await phase('ENG', 'Empty');
    movable = await task('ENG-1', 'Movable');
    other = await phase('OTH', 'secret phase');
    otherTask = await task(other, 'secret work');
    await engine.depend({ id: waiting, on: [other] });
    await engine.depend({ id: other, on: [held, empty] });
    await engine.depend({ id: empty, on: [otherTask] });
    await engine.depend({ id: movable, on: [otherTask] });
  });

  const HERE = OUTSIDE_PROJECT;
  const under = () => `a task under ${empty} would make a loop: it waits on`;
  const refused: [string, () => [Method, object], () => { hint: string; message: string }][] = [
    [
      'depend',
      () => ['depend', { id: heldTask, on: [waitingTask] }],
      () => ({
        hint: HIDDEN_HINT,
        message: `dependency would make a loop: ${heldTask} waits on ${waitingTask}, which waits on ${HERE} through ${waiting}, which holds ${HERE}, which waits on ${held} through ${HERE}, which holds ${heldTask}`,
      }),
    ],
    [
      'move',
      () => ['move', { id: movable, to: held }],
      () => ({
        hint: HIDDEN_HINT,
        message: `move would make a loop: ${movable} waits on ${HERE}, which waits on ${held} through ${HERE}, which holds ${movable}`,
      }),
    ],
    [
      'create',
      () => ['create', { parent: empty, title: 'x', type: 'task' }],
      () => ({
        hint: HIDDEN_HINT,
        message: `${under()} ${HERE} through ${empty}, which waits on ${empty} through ${HERE}, which holds it`,
      }),
    ],
    [
      'createOutline',
      () => [
        'createOutline',
        { entries: [{ name: 'a', title: 'A', type: 'task' }], parent: empty },
      ],
      () => ({
        hint: 'fix every problem and send the outline again; nothing was written',
        message: `the outline has 1 problem:\nthe outline's parent: ${under()} ${HERE} through ${empty}, which waits on ${empty} through ${HERE}, which holds it; ${HIDDEN_HINT}`,
      }),
    ],
  ];

  test.each(refused)(
    '%s hides it from a write grant, and writes nothing',
    async (_, sent, words) => {
      const [method, input] = sent();
      const before = await fixture.store.export();
      const { code, hint, message } = await errorOf(call(writer, method, input));
      expect({ code, hint, message }).toEqual({ code: 'validation', ...words() });
      expect(await fixture.store.export()).toEqual({
        ...before,
        exported_at: expect.anything(),
      });
    },
  );

  test('a seed promoted into the loop is refused in the same words', async () => {
    const seed = await engine.seedCreate({ kind: 'idea', project: 'ENG', title: 'Into the loop' });
    const { hint, message } = await errorOf(
      writer.seedPromote({ id: seed.id, parent: empty, title: 'x' }),
    );
    expect({ hint, message }).toEqual({
      hint: HIDDEN_HINT,
      message: `${under()} ${HERE} through ${empty}, which waits on ${empty} through ${HERE}, which holds it`,
    });
    expect((await engine.getSeed({ id: seed.id })).lifecycle).toBe('new');
  });

  test('a loop between an outline’s own entries is no other board’s, whatever else is wrong with it', async () => {
    const { message } = await errorOf(
      writer.createOutline({
        entries: [
          { name: 'p', title: 'P', type: 'phase' },
          { dependsOn: ['p'], name: 'q', title: 'Q', type: 'phase' },
          { dependsOn: ['b'], name: 'a', parent: 'p', title: 'A', type: 'task' },
          { name: 'b', parent: 'q', title: 'B', type: 'task' },
        ],
        parent: 'ENG-2',
      }),
    );
    expect(message).toBe(
      "the outline has 3 problems:\np: a phase's parent must be an initiative, not a phase\nq: a phase's parent must be an initiative, not a phase\na: dependency would make a loop: a waits on b, which waits on p through q, which holds a; remove the dependency of q on p first",
    );
  });

  test('a manage grant and a paired device are told every record', async () => {
    const device = await connect(await pairTestDevice(fixture.tokens, 'loops'), 'device');
    for (const whole of [manager, device]) {
      const { hint, message } = await errorOf(whole.depend({ id: heldTask, on: [waitingTask] }));
      expect({ hint, message }).toEqual({
        hint: `remove the dependency of ${waiting} on ${other} first`,
        message: `dependency would make a loop: ${heldTask} waits on ${waitingTask}, which waits on ${other} through ${waiting}, which holds ${otherTask}, which waits on ${held} through ${other}, which holds ${heldTask}`,
      });
    }
  });

  test('a loop within the grant keeps its words', async () => {
    const first = await phase('OPS', 'First');
    const firstTask = await task(first, 'First work');
    const second = await phase('ENG', 'Second');
    const secondTask = await task(second, 'Second work');
    await engine.depend({ id: second, on: [first] });
    const { hint, message } = await errorOf(writer.depend({ id: firstTask, on: [secondTask] }));
    expect({ hint, message }).toEqual({
      hint: `remove the dependency of ${second} on ${first} first`,
      message: `dependency would make a loop: ${firstTask} waits on ${secondTask}, which waits on ${first} through ${second}, which holds ${firstTask}`,
    });
  });
});

test('agreement terms are readable in scope, but even a manage grant cannot record an answer', async () => {
  const paired = await connect(await pairTestDevice(fixture.tokens, 'operator-laptop'), 'device');
  const { id } = await paired.create({ parent: 'ENG-2', title: 'Present terms', type: 'task' });
  const { version } = await reader.agreement({ id });
  const input = {
    action: 'approve',
    members: [{ id, version }],
    method: 'squash',
    reply: 'Yes',
    target: 'main',
    terms: 'Check the output',
  } as const;
  for (const target of [reader, writer, manager]) {
    expect(
      await errorOf(target.recordAgreement({ ...input, members: [...input.members] })),
    ).toMatchObject({ code: 'validation', hint: expect.stringMatching(/paired device/) });
  }
  expect((await reader.agreement({ id })).status.state).toBe('missing');
  const saved = await paired.recordAgreement({ ...input, members: [...input.members] });
  expect(saved.agreement?.caller).toBe('device:operator-laptop');
  expect(await reader.agreement({ id })).toEqual(saved);
  expect(await errorOf(reader.agreement({ id: foreign.task }))).toMatchObject({
    code: 'not_found',
  });
});

test('progress grants are scoped to the subject and can never record an approval', async () => {
  const { id } = await engine.create({ parent: 'ENG-2', title: 'Share findings', type: 'task' });
  await enableWorkflowForTest(fixture.db, 'ENG');
  const { version } = await reader.progress({ id });
  const input = {
    attempt: 'thread-99',
    id,
    next: 'Run review',
    request_id: 'review',
    state: 'started' as const,
    step: 'review' as const,
    version,
    work_revision: 'sha-a',
  };
  expect((await errorOf(writer.recordProgress({ ...input, id: foreign.task }))).code).toBe(
    'not_found',
  );
  expect((await errorOf(reader.progress({ id: foreign.task }))).code).toBe('not_found');
  const saved = await writer.recordProgress(input);
  expect(saved.step?.caller).toBe('grant:writer');
  expect((await reader.progress({ id })).step).toEqual(saved.step);
  expect((await reader.agreement({ id })).status.state).toBe('missing');
});
