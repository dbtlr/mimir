import userEvent from '@testing-library/user-event';
import { onTestFinished } from 'vitest';

/**
 * A user-event session that ends with the test that set it up (MMR-1006).
 *
 * A test that times out keeps running: Vitest stops waiting for it, but a
 * typing sequence it started goes on pressing keys into whatever has focus,
 * including the next test's field. user-event calls `advanceTimers` before
 * each key, so the session checks there, after the pause, and throws once its
 * test has finished; the sequence stops instead of typing on. For real
 * timers only: a fake-timer test passes its own `advanceTimers`.
 */
export function setupUser() {
  let finished = false;
  onTestFinished(() => {
    finished = true;
  });
  return userEvent.setup({
    advanceTimers: async () => {
      // user-event's own pause is a zero-delay timer started beside this one;
      // checking after it is the last moment before the next key.
      // oxlint-disable-next-line promise/avoid-new -- one macrotask, the length of user-event's pause
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      if (finished) {
        throw new Error('this user-event session outlived its test; it stops before the next key');
      }
    },
  });
}

/**
 * Fill a text field in one paste event instead of firing a full synchronous
 * React render per character. Use for ordinary text entry; keep `user.type`
 * when per-keystroke behavior (`{Enter}`, `{Backspace}`, shortcuts) is under test.
 */
export async function fill(
  user: ReturnType<typeof userEvent.setup>,
  element: Element,
  text: string,
) {
  await user.click(element);
  await user.paste(text);
}

/** Convenience wrapper around {@link fill} for tests without a pre-created user session. */
export async function fillField(element: Element, text: string) {
  await fill(userEvent.setup(), element, text);
}
