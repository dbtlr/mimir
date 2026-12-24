import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { RowGroup } from '../components/patterns/feed/row-group';
import { renderInRouter } from './router';

/*
 * A Row group's door that takes a press (MMR-1108). Its whole name, layout,
 * looks, and focus are proved in Chromium (e2e/content-sheet-and-doors.test.ts):
 * the parts of its detail are spaced by CSS, which jsdom does not read.
 */

test('a pressable door is a button that says it opens a dialog, and a plain row beside it keeps its slot', async () => {
  const onPress = vi.fn<() => void>();
  await renderInRouter(
    <RowGroup
      label="Changed rules"
      rows={[
        {
          count: 1,
          detail: { id: 'MMR-g5', text: 'This task relies on it', word: 'Reworded' },
          name: 'One board across clients',
          onPress,
          shows: { kind: 'none' },
        },
        { count: 2, name: 'Doctor findings' },
      ]}
    />,
  );
  const door = screen.getByRole('button', { name: /^One board across clients/u });
  expect(door).toHaveAttribute('aria-haspopup', 'dialog');
  await userEvent.click(door);
  expect(onPress).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('[data-slot="row-chevron-slot"]')).toHaveLength(1);
});
