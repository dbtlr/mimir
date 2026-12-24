import { expect, test } from 'bun:test';

import type { Kysely } from 'kysely';

import { LocalEngine } from '../engine';
import { sqliteDialect } from '../store-sqlite/dialect';
import { sqliteInstance } from '../testing/conformance';
import { approveGuidanceChange, checkTaskAsRead } from '../testing/guidance';
import { addingRule } from '../testing/guidance-board';
import { documentSource } from '../transfer-source';
import type { DB } from './schema';
import { createSqlStore } from './store';

/** What a read of the board's tasks returns, and how many statements it ran. */
async function listed(db: Kysely<DB>) {
  let queries = 0;
  const counted = db.withPlugin({
    transformQuery: ({ node }) => node,
    // Once for each statement that ran; a nested select is part of its statement.
    transformResult: ({ result }) => {
      queries += 1;
      return Promise.resolve(result);
    },
  });
  const engine = new LocalEngine(createSqlStore(counted, sqliteDialect));
  const { items } = await engine.list({ project: 'GDN' });
  return { queries, states: items.map(({ guidance }) => guidance?.state) };
}

test('a list derives how 200 tasks stand in as many queries as for one', async () => {
  const small = await sqliteInstance();
  const large = await sqliteInstance();
  try {
    const e = new LocalEngine(small.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'GDN-1', title: 'Task', type: 'task' });
    await e.guidanceOpen({
      drafts: [addingRule('one'), addingRule('two')],
      project: 'GDN',
      reason: 'r',
      session: 's',
      title: 't',
    });
    await approveGuidanceChange(small, 'GDN-c1');
    await checkTaskAsRead(e, 'GDN-2');
    // The board's projects, nodes, edges, two kinds of tag, and deliveries, then the settled
    // versions, the retirements, and the latest checks.
    expect(await listed(small.db)).toEqual({ queries: 9, states: ['current'] });

    const { nodes, task_checks: checks, ...document } = await small.store.export();
    const copies = Array.from({ length: 199 }, (_, index) => index + 3);
    const task = nodes.find(({ id }) => id === 'GDN-2');
    const [check] = checks;
    if (task === undefined || check === undefined) {
      throw new Error('the board has one checked task');
    }
    await large.store.import(
      documentSource({
        ...document,
        nodes: [
          ...nodes,
          ...copies.map((seq) =>
            Object.assign(structuredClone(task), { id: `GDN-${String(seq)}`, seq }),
          ),
        ],
        task_checks: [
          check,
          ...copies.map((seq) =>
            Object.assign(structuredClone(check), { task: `GDN-${String(seq)}` }),
          ),
        ],
      }),
      { dryRun: false, mode: 'fresh' },
    );
    expect(await listed(large.db)).toEqual({
      queries: 9,
      states: Array.from({ length: 200 }, () => 'current'),
    });
  } finally {
    await small.close();
    await large.close();
  }
});
