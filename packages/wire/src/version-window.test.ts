import { afterEach, beforeEach, expect, test } from 'bun:test';

import { MIN_CLIENT, MimirError } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import { createTestStore, pairTestDevice, WINDOW_VERSION } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { parse } from 'semver';

import { RemoteEngine } from './client';
import { createEngineHandler } from './server';
import { versionWindow } from './version-window';

const MIN = parse(WINDOW_VERSION);
if (!MIN) {
  throw new Error('WINDOW_VERSION must be SemVer');
}
/** A release of the minimum's own minor, so host and client sit in one window. */
const HOST = `${MIN.major}.${MIN.minor}.${MIN.patch}-next.10`;
/** Just below the minimum client, on the previous minor. */
const BELOW = `${MIN.major}.${MIN.minor - 1}.99`;
/** A prerelease of the minor after the host's. */
const NEWER_MINOR = `${MIN.major}.${MIN.minor + 1}.0-next.1`;
/** A release of the minor after the host's. */
const NEWER_MINOR_RELEASE = `${MIN.major}.${MIN.minor + 1}.0`;
/** A patch release above the minimum, with the `v` prefix and build metadata a tag carries. */
const TAGGED = `v${MIN.major}.${MIN.minor}.${MIN.patch + 1}+build.2`;

let fixture: TestStore;
let authorization: string;
let local: LocalEngine;
beforeEach(async () => {
  fixture = await createTestStore();
  authorization = `Bearer ${await pairTestDevice(fixture.tokens, 'wire-fixture')}`;
  local = new LocalEngine(fixture.store);
});
afterEach(async () => fixture.close());

function client(version: string, stripVersion = false, hostVersion = HOST) {
  const handle = createEngineHandler(() => local, {
    verifyToken: fixture.tokens.verify,
    version: hostVersion,
  });
  return new RemoteEngine({
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (stripVersion) {
        request.headers.delete('x-mimir-version');
      }
      const response = await handle(request);
      return { json: () => response.json(), ok: response.ok };
    },
    headers: { authorization },
    url: 'http://engine.test/trpc',
    version,
  });
}

test('an older client receives the update-this-CLI remedy as a MimirError', async () => {
  const failure: unknown = await client(BELOW)
    .projects({})
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(MimirError);
  expect(failure).toMatchObject({
    code: 'validation',
    hint: 'update this CLI',
  });
  if (!(failure instanceof MimirError)) {
    throw new Error('expected MimirError');
  }
  expect(failure.message).toContain(BELOW);
  expect(failure.message).toContain(MIN_CLIENT);
});

test('a newer minor client receives the update-host-first remedy', async () => {
  const failure: unknown = await client(NEWER_MINOR)
    .projects({})
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(MimirError);
  expect(failure).toMatchObject({ code: 'validation', hint: 'update the host first' });
  if (!(failure instanceof MimirError)) {
    throw new Error('expected MimirError');
  }
  expect(failure.message).toContain(NEWER_MINOR);
  expect(failure.message).toContain(HOST);
});

test('a missing header is refused with the CLI update remedy', async () => {
  const failure: unknown = await client(WINDOW_VERSION, true)
    .projects({})
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(MimirError);
  expect(failure).toMatchObject({ code: 'validation', hint: 'update this CLI' });
});

test.each(['garbage'])('malformed version %s is a domain refusal', async (version) => {
  const failure: unknown = await client(version)
    .projects({})
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(MimirError);
  expect(failure).toMatchObject({ code: 'validation', hint: 'update this CLI' });
});

test.each([TAGGED])('in-window client %s can read and mutate', async (version) => {
  const remote = client(version);
  expect(await remote.projects({})).toEqual([]);
  await remote.create({ key: 'WIN', name: 'In window', type: 'project' });
  expect(await remote.getNode({ id: 'WIN' })).toMatchObject({ title: 'In window' });
});

test('newer major clients are refused even when their minor is lower', async () => {
  const failure: unknown = await client('1.0.0')
    .projects({})
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: 'validation', hint: 'update the host first' });
});

test('refused mutation and console requests stop before input parsing or Engine work', async () => {
  const remote = client(NEWER_MINOR_RELEASE);
  const mutation: unknown = await remote
    .create({ key: 'NO', name: 'Refused', type: 'project' })
    .catch((error: unknown) => error);
  expect(mutation).toMatchObject({ code: 'validation', hint: 'update the host first' });
  expect(await local.projects({})).toEqual([]);
  const consoleRead: unknown = await remote.console
    .overview({ project: '' })
    .catch((error: unknown) => error);
  expect(consoleRead).toBeInstanceOf(MimirError);
  expect(consoleRead).toMatchObject({ code: 'validation', hint: 'update the host first' });
});

test('the async headers hook runs on every call alongside the build version', async () => {
  const handle = createEngineHandler(() => local, {
    verifyToken: fixture.tokens.verify,
    version: WINDOW_VERSION,
  });
  let calls = 0;
  const seen: { device: string | null; version: string | null }[] = [];
  const remote = new RemoteEngine({
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seen.push({
        device: request.headers.get('x-device'),
        version: request.headers.get('x-mimir-version'),
      });
      const response = await handle(request);
      return { json: () => response.json(), ok: response.ok };
    },
    headers: async () => ({
      'X-Mimir-Version': BELOW,
      authorization,
      'x-device': String(++calls),
    }),
    url: 'http://engine.test/trpc',
    version: WINDOW_VERSION,
  });
  await remote.projects({});
  await remote.console.openTasks({ q: '' });
  expect(seen).toEqual([
    { device: '1', version: WINDOW_VERSION },
    { device: '2', version: WINDOW_VERSION },
  ]);
});

test('the window admits an older minor still above the minimum client', async () => {
  expect(
    await client(`${MIN.major}.${MIN.minor}.1`, false, NEWER_MINOR_RELEASE).projects({}),
  ).toEqual([]);
});

test('an invalid host version cannot silently disable the upper bound', () => {
  expect(() =>
    createEngineHandler(() => local, { verifyToken: fixture.tokens.verify, version: 'unknown' }),
  ).toThrow('invalid host version');
});

test.each(['removed procedure', 'changed procedure kind'])(
  'an old client still gets the update remedy for a %s',
  async (scenario) => {
    const handle = createEngineHandler(() => local, {
      verifyToken: fixture.tokens.verify,
      version: WINDOW_VERSION,
    });
    const remote = new RemoteEngine({
      fetch: async (input, init) => {
        const request =
          scenario === 'removed procedure'
            ? new Request(String(input).replace('/projects', '/projectsLegacy'), init)
            : new Request(input, { ...init, body: JSON.stringify({ json: {} }), method: 'POST' });
        const response = await handle(request);
        return { json: () => response.json(), ok: response.ok };
      },
      headers: { authorization },
      url: 'http://engine.test/trpc',
      version: BELOW,
    });
    const error: unknown = await remote.projects({}).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(MimirError);
    expect(error).toMatchObject({ code: 'validation', hint: 'update this CLI' });
  },
);

test.each(['projects,projectsLegacy', 'projects%2CprojectsLegacy'])(
  'an out-of-window HTTP batch %s carries a version refusal per requested procedure',
  async (path) => {
    const handle = createEngineHandler(() => local, {
      verifyToken: fixture.tokens.verify,
      version: WINDOW_VERSION,
    });
    const response = await handle(
      new Request(`http://engine.test/trpc/${path}?batch=1`, {
        headers: { 'x-mimir-version': BELOW },
      }),
    );
    expect(response.status).toBe(400);
    const refusal = {
      error: { json: { data: { mimirError: { code: 'validation', hint: 'update this CLI' } } } },
    };
    expect(await response.json()).toMatchObject([refusal, refusal]);
  },
);

// The pure rule: below the minimum by full SemVer, above the host by major.minor only.
test.each([
  ['0.26.0', '0.26.0', 'inside'],
  ['0.26.0-next', '0.26.0-next.10', 'inside'],
  ['0.26.0-next.2', '0.26.0', 'inside'],
  ['0.26.0-next.11', '0.26.0-next.10', 'inside'],
  ['0.26.99', '0.26.0', 'inside'],
  ['v0.26.1+build.2', '0.26.0', 'inside'],
  ['0.27.1', '0.28.0', 'inside'],
  ['0.25.99', '0.26.0', 'below-minimum'],
  ['0.26.0-alpha.9', '0.26.0', 'below-minimum'],
  ['0.27.0-next.1', '0.26.0', 'above-host'],
  ['0.27.0', '0.26.5', 'above-host'],
  ['1.0.0', '0.26.0', 'above-host'],
  ['1.0.0', '1.0.0-rc.1', 'inside'],
  ['garbage', '0.26.0', 'malformed'],
  ['0.26', '0.26.0', 'malformed'],
  ['0.26.0-next.01', '0.26.0', 'malformed'],
  ['0.26.0, 0.25.0', '0.26.0', 'malformed'],
  ['0.26.0', 'unknown', 'malformed'],
] as const)('client %s against host %s is %s', (version, host, verdict) => {
  expect(versionWindow(version, host, '0.26.0-next')).toBe(verdict);
});

test('the minimum client defaults to the contract constant', () => {
  expect(versionWindow(BELOW, WINDOW_VERSION)).toBe('below-minimum');
  expect(versionWindow(MIN_CLIENT, WINDOW_VERSION)).toBe('inside');
});

// A host's /health minimum is its own text; one that is not SemVer must not throw.
test('a minimum client that is not SemVer is malformed, not a thrown error', () => {
  expect(versionWindow('0.26.0', '0.26.0', 'soon')).toBe('malformed');
});

test('clients that require a merge plan must upgrade before reading local approvals', () => {
  expect(versionWindow('0.37.0-next.2', WINDOW_VERSION)).toBe('below-minimum');
});
