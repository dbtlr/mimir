import { randomUUID } from 'node:crypto';

import { LocalEngine } from '../../core/src/engine';
import { pairingHost } from '../../core/src/testing/pairing-host';
import { createTestStore } from '../../core/src/testing/store';
import { createEngineHandler } from '../../wire/src/server';

/**
 * One isolated board per run. Only this process owns the in-memory SQLite
 * store. The candidate must pair and use the same authenticated wire as a
 * deployed CLI. Advertise the newest build under test across an update.
 */
export async function startBoardHost(version: string) {
  const fixture = await createTestStore();
  try {
    const { store, tokens } = fixture;
    const engine = new LocalEngine(store);
    const handle = createEngineHandler(engine, { verifyToken: tokens.verify, version });
    // Approve only the one device named in this candidate's pair command.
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
    const server = Bun.serve({
      fetch: (request) =>
        new URL(request.url).pathname.startsWith('/trpc/') ? handle(request) : pair(request),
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
      pairArgs: ['pair', server.url.origin, '--device', device],
    };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

export type BoardHost = Awaited<ReturnType<typeof startBoardHost>>;
