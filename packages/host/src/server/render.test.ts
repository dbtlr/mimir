import { expect, test } from 'bun:test';

import type { NodeView } from '@mimir/contract';
import { renderRecords } from '@mimir/render';

test('the server renders a task record in the zone it names, without the CLI', () => {
  const task: NodeView = {
    completedAt: '2026-08-05T13:14:00.000Z',
    createdAt: '2026-08-04T10:00:00.000Z',
    id: 'MMR-1',
    parent: null,
    status: 'done',
    title: 'Render on the host',
    type: 'task',
    updatedAt: '2026-08-05T13:14:00.000Z',
  };

  const text = renderRecords(task, { isTTY: false, plain: true, zone: 'America/New_York' });

  expect<string>(text).toBe(
    [
      'MMR-1',
      '  type       task',
      '  status     v done',
      '  title      Render on the host',
      '  completed  2026-08-05 09:14 EDT',
    ].join('\n'),
  );
});
