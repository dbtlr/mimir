import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SQLITE_FILE } from '@mimir/core';
import { WINDOW_VERSION, writeMigratedSqliteFile } from '@mimir/core/testing';
import { RemoteEngine } from '@mimir/wire/client';
import { z } from 'zod';

import { readHostConfig } from './config';
import { openHost } from './host';

type OpenedHost = Awaited<ReturnType<typeof openHost>>;

async function openSeededHost(onLog?: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'mimir-auth-'));
  await writeMigratedSqliteFile(join(root, SQLITE_FILE));
  const opened = await openHost(
    await readHostConfig({ MIMIR_DATA_DIR: root }),
    WINDOW_VERSION,
    onLog,
  );
  return {
    close: async () => {
      await opened.close();
      await rm(root, { force: true, recursive: true });
    },
    host: opened,
  };
}

let shared: Awaited<ReturnType<typeof openSeededHost>>;
beforeAll(async () => {
  shared = await openSeededHost();
});
afterAll(async () => {
  await shared.close();
});

function remote(target: OpenedHost, authorization?: string, version = WINDOW_VERSION) {
  return new RemoteEngine({
    fetch: async (input, init) => {
      const response = await target.handleTrpc(new Request(input, init));
      return { json: () => response.json(), ok: response.ok };
    },
    headers: authorization === undefined ? {} : { authorization },
    url: 'http://host.test/trpc',
    version,
  });
}

function post(path: string, body: unknown) {
  return new Request(`http://host.test/auth/pairing/${path}`, {
    body: JSON.stringify(body),
    method: 'POST',
  });
}

async function poll(target: OpenedHost, secret: string) {
  return target.handlePairingPoll(post('poll', { poll_secret: secret }));
}

// File a request over HTTP and approve its code on the host, as an operator would.
async function approvedRequest(target: OpenedHost, device: string) {
  const response = await target.handlePairingRequest(post('requests', { device }));
  expect(response.status).toBe(200);
  const request = z
    .object({ poll_secret: z.string(), user_code: z.string() })
    .parse(await response.json());
  expect(await target.tokens.approve(request.user_code)).toMatchObject({ device });
  return request;
}

async function pair(target: OpenedHost, device: string) {
  const response = await poll(target, (await approvedRequest(target, device)).poll_secret);
  expect(response.status).toBe(200);
  return z.object({ status: z.literal('approved'), token: z.string() }).parse(await response.json())
    .token;
}

test.each([
  undefined,
  '',
  'Basic unknown',
  'Bearer',
  'Bearer unknown',
  'Bearer one two',
  'Bearer first, Bearer second',
])(
  'missing, malformed, and unknown credentials (%s) receive the same unauthorized refusal',
  async (authorization) => {
    const failure: unknown = await remote(shared.host, authorization)
      .projects({})
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({
      data: { code: 'UNAUTHORIZED', httpStatus: 401, mimirError: null },
      message: 'unauthorized',
    });
  },
);

test('pairing again rotates a device token and revocation takes effect on the next RemoteEngine call', async () => {
  const lines: string[] = [];
  const isolated = await openSeededHost((line) => lines.push(line));
  try {
    const first = remote(isolated.host, `Bearer ${await pair(isolated.host, 'laptop')}`);
    await first.create({ key: 'AUTH', name: 'Paired device', type: 'project' });
    const token = await pair(isolated.host, 'laptop');
    // The host hands its own log to the pairing routes.
    expect(
      lines
        .filter((line) => line.startsWith('{"event":"pairing_'))
        .map((line) => (JSON.parse(line) as { event: string }).event),
    ).toEqual(['pairing_requested', 'pairing_completed', 'pairing_requested', 'pairing_completed']);
    const second = remote(isolated.host, `bearer ${token}`);
    expect(await second.projects({})).toMatchObject([{ id: 'AUTH' }]);
    expect(await first.projects({}).catch((error: unknown) => error)).toMatchObject({
      data: { httpStatus: 401 },
      message: 'unauthorized',
    });
    await isolated.host.tokens.revoke('laptop');
    expect(await second.projects({}).catch((error: unknown) => error)).toMatchObject({
      data: { httpStatus: 401 },
      message: 'unauthorized',
    });
    // The console's store-owning Engine is independent of transport credentials.
    expect(await isolated.host.engine.console.openTasks({ q: '' })).toBeDefined();
  } finally {
    await isolated.close();
  }
});

test('tokenless writes and console procedures are refused before Engine work or input parsing', async () => {
  const client = remote(shared.host);
  expect(
    await client
      .create({ key: 'NO', name: 'Refused', type: 'project' })
      .catch((error: unknown) => error),
  ).toMatchObject({ message: 'unauthorized' });
  expect(await shared.host.engine.projects({})).toEqual([]);
  expect(
    await client.console.overview({ project: '' }).catch((error: unknown) => error),
  ).toMatchObject({ message: 'unauthorized' });
  expect(
    await remote(shared.host, undefined, '0.25.0')
      .projects({})
      .catch((error: unknown) => error),
  ).toMatchObject({ code: 'validation', hint: 'update this CLI' });
});

test.each(['projects,removed', 'projects%2Cremoved'])(
  'a tokenless batch (%s) refuses every procedure with unauthorized',
  async (path) => {
    const response = await shared.host.handleTrpc(
      new Request(`http://host.test/trpc/${path}?batch=1`, {
        headers: { 'x-mimir-version': WINDOW_VERSION },
      }),
    );
    expect(response.status).toBe(401);
    const failure = {
      error: { json: { data: { code: 'UNAUTHORIZED', httpStatus: 401 }, message: 'unauthorized' } },
    };
    expect(await response.json()).toMatchObject([failure, failure]);
  },
);
