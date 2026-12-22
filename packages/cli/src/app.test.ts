import { expect, test } from 'bun:test';

import { assertAssembles } from '@loomcli/testing';

import { createApp } from './app';
import { boundClone } from './testing/fixture';
import { engineWork } from './testing/work';

test('the CLI assembles without reaching the board', () => {
  let asked = false;
  assertAssembles(
    createApp({
      git: boundClone('MMR'),
      work: engineWork(() => {
        asked = true;
        return Promise.reject(new Error('assembly must not reach the board'));
      }),
    }),
  );
  expect(asked).toBe(false);
});
