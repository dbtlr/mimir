import { render, screen, waitFor } from '@testing-library/react';
import { expect, onTestFinished, test, vi } from 'vitest';

import { setupUser } from './user-session';

test('stops before a key reaches the next case', async () => {
  render(<input aria-label="First" />);
  const first = screen.getByLabelText<HTMLInputElement>('First');

  // Vitest runs these hooks in reverse order. Focus the next field as soon
  // as the session ends, without depending on a second test running.
  onTestFinished(async () => {
    const next = document.createElement('input');
    const key = vi.fn();
    next.addEventListener('keydown', key);
    document.body.append(next);
    try {
      next.focus();
      await expect(typing).rejects.toThrow(/outlived its test/);
      expect(key).not.toHaveBeenCalled();
      expect(next).toHaveValue('');
    } finally {
      next.remove();
    }
  });

  // A timeout stops waiting for the test while user-event is still typing.
  const typing = setupUser().type(first, 'x'.repeat(200));
  await waitFor(() => {
    expect(first.value).not.toBe('');
  });
});
