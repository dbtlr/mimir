import { expect } from 'bun:test';

import { createProject } from '../create';
import { createScratchpadService } from '../scratchpads/service';
import type { Store } from '../store';

/** Exercise the same write race under SQLite's write lock and PostgreSQL's serializable retry. */
export async function checkFreezeRetries(store: Store): Promise<void> {
  await createProject(store, { key: 'PAD', name: 'Notes' });
  const service = createScratchpadService(store.scratchpads, store.artifacts, store);
  const pad = await service.create({ project: 'PAD', title: 'Interrupted' });
  const stamp = new Date(Date.parse(pad.updatedAt) + 1).toISOString();
  await store.scratchpads.replace({ ...pad, freezingAt: stamp, updatedAt: stamp }, pad.updatedAt);

  // Both callers have read the same staged version before either can create.
  const both = Promise.withResolvers<void>();
  let reads = 0;
  const retry = createScratchpadService(
    store.scratchpads,
    {
      ...store.artifacts,
      async findBySourceScratch(id) {
        const result = await store.artifacts.findBySourceScratch(id);
        if (++reads === 2) {
          both.resolve();
        }
        await both.promise;
        return result;
      },
    },
    store,
  );
  const freeze = (summary: string) =>
    retry.freeze(pad.id, { expectedUpdatedAt: stamp, summary, tags: [summary] });
  const [first, second] = await Promise.all([freeze('left'), freeze('right')]);
  expect(second).toEqual(first);
  expect(await store.artifacts.listForProject('PAD')).toHaveLength(1);
  expect(await store.scratchpads.load(pad.id)).toBeUndefined();
  expect(await freeze('later')).toEqual(first);
}
