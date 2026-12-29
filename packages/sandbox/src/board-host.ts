import { randomUUID } from 'node:crypto';

import { encodeCaller } from '../../contract/src/index';
import { LocalEngine } from '../../core/src/engine';
import { pairingHost } from '../../core/src/testing/pairing-host';
import { createTestStore } from '../../core/src/testing/store';
import { createGrantAccess, grantReadsIn, padProjectIn } from '../../host/src/server/access-grant';
import { createMcpHandler } from '../../host/src/server/mcp';
import { createEngineHandler } from '../../wire/src/server';

/**
 * One isolated board per run. Only this process owns the in-memory SQLite
 * store. The candidate must pair and use the same authenticated wire as a
 * deployed CLI. Advertise the newest build under test across an update.
 * `/mcp` and `/device/mcp` are the host's own endpoints: the first answers only a
 * token from `grant`, the second only the paired candidate's.
 */
export async function startBoardHost(version: string, virtualHost?: string) {
  const fixture = await createTestStore();
  try {
    const { accessGrants, store, tokens } = fixture;
    const engine = new LocalEngine(store);
    const handle = createEngineHandler(
      (name) => new LocalEngine(store.withCaller(encodeCaller({ kind: 'device', name }))),
      { verifyToken: tokens.verify, version },
    );
    const handleMcp = createMcpHandler({
      authorize: createGrantAccess({
        engineFor: (client) => new LocalEngine(store.withCaller(encodeCaller(client))),
        padProject: padProjectIn(store),
        reads: grantReadsIn(store),
        verifyDevice: tokens.verify,
        verifyGrant: accessGrants.verify,
      }),
      log: (line) => process.stderr.write(`${line}\n`),
      version,
    });
    const device = randomUUID();
    let paired = false;
    const pair = pairingHost(
      {
        ...tokens,
        request: async (name) => {
          if (paired || name !== device) {
            throw new Error('unexpected sandbox pairing request');
          }
          paired = true;
          const request = await tokens.request(name);
          if ((await tokens.approve(request.user_code)) === null) {
            throw new Error('sandbox pairing request expired before approval');
          }
          return request;
        },
      },
      version,
    );
    const origin = virtualHost === undefined ? undefined : `http://${virtualHost}`;
    const server = Bun.serve({
      fetch: (request) => {
        const url = new URL(request.url);
        if (
          origin !== undefined &&
          (url.origin !== origin || request.headers.get('host') !== virtualHost)
        ) {
          return new Response(null, { status: 403 });
        }
        if (url.pathname === '/mcp') {
          return handleMcp(request, 'grant');
        }
        if (url.pathname === '/device/mcp') {
          return handleMcp(request, 'device');
        }
        return url.pathname.startsWith('/trpc/') ? handle(request) : pair(request);
      },
      hostname: '127.0.0.1',
      port: 0,
    });
    return {
      close: async () => {
        try {
          await server.stop(true);
        } finally {
          await fixture.close();
        }
      },
      engine,
      export: store.export,
      /** Mint a write grant on these projects, and return its token. */
      grant: async (projects: string[]): Promise<string> =>
        (await accessGrants.create({ access: 'write', name: 'eval-agent', projects })).token,
      listener: server.url.origin,
      mcpUrl: `${origin ?? server.url.origin}/mcp`,
      pairArgs: ['pair', origin ?? server.url.origin, '--device', device],
    };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

export type BoardHost = Awaited<ReturnType<typeof startBoardHost>>;
