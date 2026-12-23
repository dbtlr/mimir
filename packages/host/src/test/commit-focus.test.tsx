import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Reason } from '../components/patterns/reason';

/*
 * Where focus rests after a dialog's commit is refused. That a refusal gives
 * focus back to the commit needs a browser, which moves it to the dialog when
 * the commit disables: `e2e/desktop-workflows.test.ts` proves it.
 */

describe('focus after a refused commit', () => {
  it('stays on the control the operator moved to while the write ran', async () => {
    const write = Promise.withResolvers<void>();
    render(
      <Reason
        open
        onClose={() => {}}
        title="Send back"
        commits={[{ label: 'Confirm', onCommit: () => write.promise }]}
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    confirm.focus();
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    const reason = screen.getByRole('textbox');
    reason.focus();

    await act(async () => {
      write.reject(new Error('refused'));
      await write.promise.catch(() => {});
    });
    expect(confirm).toBeEnabled();
    expect(reason).toHaveFocus();
  });
});
