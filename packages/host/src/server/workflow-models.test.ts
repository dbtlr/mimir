import { describe, expect, it } from 'bun:test';

import { offeredModels } from '../lib/workflow-models';
import { connectedCatalog, reachableSystem, unreachableSystem } from '../test/t3-fixtures';

const provider = (displayName: string, ...ids: string[]) => ({
  displayName,
  models: ids.map((id) => ({ id, label: null, options: [] })),
  providerInstanceId: displayName,
  runtimeModes: [],
});

describe('offeredModels', () => {
  it('offers each exact ID once, with every provider that has it, across systems', () => {
    const catalog = connectedCatalog([
      reachableSystem({ providers: [provider('Codex', 'gpt-6'), provider('Claude', 'opus')] }),
      unreachableSystem(),
      reachableSystem({
        environmentId: 'env-2',
        providers: [provider('Claude Bare', 'opus'), provider('Claude', 'opus', 'Opus')],
      }),
    ]);
    expect(offeredModels(catalog)).toStrictEqual([
      { id: 'gpt-6', providers: ['Codex'] },
      { id: 'opus', providers: ['Claude', 'Claude Bare'] },
      { id: 'Opus', providers: ['Claude'] },
    ]);
  });

  it('offers nothing unless T3 is connected', () => {
    expect(offeredModels({ state: 'unconfigured' })).toBeUndefined();
    expect(offeredModels({ state: 'unreachable' })).toBeUndefined();
  });
});
