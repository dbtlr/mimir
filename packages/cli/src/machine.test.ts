import { expect, test } from 'bun:test';

import { createApp } from './app';
import { boundClone } from './testing/fixture';
import { runArgv } from './testing/run';
import { closedWork } from './testing/work';

test('bind refuses where the context supplies no machine services', async () => {
  const app = createApp({ git: boundClone(undefined), work: closedWork });
  const run = await runArgv(app, ['bind', 'MMR', '-f', 'json']);
  expect(run.exitCode).toBe(2);
  expect(JSON.parse(run.stderr)).toMatchObject({
    error: { code: 'usage', message: 'bind is unavailable in this context' },
  });
});
