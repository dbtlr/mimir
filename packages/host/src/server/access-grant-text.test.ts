import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { archiveProject, createProject } from '@mimir/core';
import { createTestStore, errorOf } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { HostFaultError } from '../api/errors';
import {
  accessGrantsValue,
  createFailure,
  GRANT_TERMS,
  grantLife,
  grantMark,
  grantWaits,
  newGrantInput,
} from '../lib/access-grants';
import type { GrantDraft } from '../lib/access-grants';
import { connectText, isLoopbackOrigin, TOKEN_HEADER } from '../lib/connect-agent';
import { createGrantHandlers } from './console-grants';
import type { ListedGrant } from './console-grants';

/* The console's pure wording for access grants (src/lib), and the refusals it reads from a real store. */

const ZONE = 'Europe/Oslo';
const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const [NEVER, , NINETY] = GRANT_TERMS;

const grant = (facts: Partial<Pick<ListedGrant, 'expires_at' | 'last_used_at'>>): ListedGrant => ({
  access: 'read',
  expires_at: null,
  last_used_at: null,
  name: 'judge',
  projects: ['MMR'],
  ...facts,
});

describe('what a row says', () => {
  test.each([
    ['never used', {}, 'Never used.', 'Doesn’t expire.', 'ring'],
    [
      'in use, with an end next year',
      { expires_at: '2027-03-22T12:00:00.000Z', last_used_at: '2026-12-22T11:56:00.000Z' },
      'Used 4m ago.',
      'Expires 22 March 2027.',
      'solid',
    ],
    [
      'last used weeks ago',
      { last_used_at: '2026-11-12T09:00:00.000Z' },
      'Used 12 November.',
      'Doesn’t expire.',
      'solid',
    ],
    [
      'expired the day it was last used',
      { expires_at: '2026-12-18T20:00:00.000Z', last_used_at: '2026-12-18T07:00:00.000Z' },
      '18 December.',
      'Last used that day.',
      'dash',
    ],
    [
      // 23:30 UTC is already the 18th in Oslo, so the two are one day there.
      'expired, its days read in the reader’s zone',
      { expires_at: '2026-12-18T20:00:00.000Z', last_used_at: '2026-12-17T23:30:00.000Z' },
      '18 December.',
      'Last used that day.',
      'dash',
    ],
    [
      'expired at this instant, never used',
      { expires_at: '2026-12-22T12:00:00.000Z' },
      '22 December.',
      'Never used.',
      'dash',
    ],
  ])('%s', (_name, facts, first, second, shape) => {
    const row = grant(facts);
    expect(grantLife(row, ZONE, NOW)).toEqual({ expired: shape === 'dash', first, second });
    expect(grantMark(row, NOW).shape).toBe(shape as never);
  });

  test('the Settings index counts the grants that work, and the expired only when none does', () => {
    const live = grant({});
    const expired = grant({ expires_at: '2026-12-18T20:00:00.000Z' });
    expect(accessGrantsValue([], NOW)).toBe('None');
    expect(accessGrantsValue([live, live, expired], NOW)).toBe('2 active');
    expect(accessGrantsValue([expired], NOW)).toBe('1 expired');
  });
});

describe('what the form sends', () => {
  const draft: GrantDraft = { access: 'write', name: 'builder', projects: ['MMR'], term: NINETY };

  test('the projects of a read or write grant, and the end of its term', () => {
    expect(newGrantInput(draft, NOW)).toEqual({
      access: 'write',
      expiresAt: '2027-03-22T12:00:00.000Z',
      name: 'builder',
      projects: ['MMR'],
    });
  });

  test('no projects for manage, though the form still holds them', () => {
    expect(newGrantInput({ ...draft, access: 'manage', term: NEVER }, NOW)).toEqual({
      access: 'manage',
      name: 'builder',
    });
  });

  test('it waits for a name, and for a project unless the level covers them all', () => {
    expect(grantWaits(draft)).toBe(false);
    expect(grantWaits({ ...draft, name: ' ' })).toBe(true);
    expect(grantWaits({ ...draft, projects: [] })).toBe(true);
    expect(grantWaits({ ...draft, access: 'manage', projects: [] })).toBe(false);
  });
});

describe('what a failed create says', () => {
  let fixture: TestStore;
  let create: (input: Partial<GrantDraft>) => Promise<unknown>;
  beforeAll(async () => {
    fixture = await createTestStore();
    await createProject(fixture.store, { key: 'ENG', name: 'Engine' });
    await createProject(fixture.store, { key: 'OLD', name: 'Shelved' });
    await archiveProject(fixture.store, 'OLD');
    const { createGrant } = createGrantHandlers(fixture.accessGrants);
    create = (input) =>
      createGrant(
        newGrantInput(
          { access: 'read', name: 'judge', projects: ['ENG'], term: NEVER, ...input },
          Date.now(),
        ),
      );
    await create({});
  });
  afterAll(async () => fixture.close());

  test.each([
    [
      'a name already used',
      {},
      'name',
      'Not created: the name judge is already taken. Choose another name; the name of a revoked grant is not reused.',
    ],
    [
      'a name the store cannot take',
      { name: 'a\u0007b' },
      'name',
      'Not created: the grant name must be 1 to 128 characters without control or invisible characters. Name the grant with printable text.',
    ],
    [
      'an archived project',
      { name: 'second', projects: ['OLD'] },
      'projects',
      'Not created: project OLD is archived — no changes are allowed.',
    ],
    [
      'a project that is gone',
      { name: 'third', projects: ['NOPE'] },
      'projects',
      "Not created: NOPE doesn't exist.",
    ],
  ] as const)('%s shows at its field, in the store’s words', async (_case, input, at, message) => {
    expect(createFailure(await errorOf(create(input)))).toEqual({ at, message });
  });

  test('an answer that never came says the grant may exist', () => {
    for (const lost of [new TypeError('Failed to fetch'), new HostFaultError()]) {
      expect(createFailure(lost)).toMatchObject({
        at: 'footer',
        message: expect.stringContaining('may be on the list without its token'),
      });
    }
  });
});

/** The guide's shell blocks as one line each, its line continuations joined. */
const guideCommands = async () => {
  const guide = await Bun.file(
    new URL('../../../../docs/guides/remote-mcp.md', import.meta.url),
  ).text();
  return [...guide.matchAll(/```(?:sh|text)\n([\s\S]*?)```/g)].map(([, block = '']) =>
    block.replaceAll(/\s*\\\n\s*/g, ' ').trim(),
  );
};

describe('how an agent connects', () => {
  test('with the commands the guide gives, at this console’s address', async () => {
    const commands = await guideCommands();
    expect(commands).toContain(connectText('claude', 'https://mimir.example.com'));
    expect(commands).toContain(connectText('codex', 'https://mimir.example.com'));
    expect(connectText('other', 'https://mimir.example.com')).toBe('https://mimir.example.com/mcp');
    expect(commands).toContain(TOKEN_HEADER);
  });

  test('a loopback address is known for one', () => {
    for (const origin of ['http://localhost:64647', 'http://127.0.0.1:1', 'http://[::1]:64647']) {
      expect(isLoopbackOrigin(origin)).toBe(true);
    }
    expect(isLoopbackOrigin('https://mimir.example.com')).toBe(false);
  });
});
