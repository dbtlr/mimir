import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { useScrollCue } from '../components/patterns/scroll-cue';

function Probe() {
  const [shown, setShown] = useState(true);
  const { attach, scrolled, continues } = useScrollCue();
  return (
    <div>
      <button type="button" onClick={() => setShown((was) => !was)}>
        toggle
      </button>
      <output data-testid="cue">
        {`${scrolled ? 'scrolled' : 'top'} ${continues ? 'continues' : 'end'}`}
      </output>
      {shown && (
        <div ref={attach} data-testid="scroller">
          <div>content</div>
        </div>
      )}
    </div>
  );
}

function size(scroller: HTMLElement, height: number, client: number) {
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: height });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: client });
}

describe('useScrollCue', () => {
  it('reads scrolled and continues on a scroll, and resets when the scroller unmounts', () => {
    render(<Probe />);
    const scroller = screen.getByTestId('scroller');
    size(scroller, 500, 200);
    act(() => {
      scroller.scrollTop = 50;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByTestId('cue').textContent).toBe('scrolled continues');

    act(() => {
      scroller.scrollTop = 300;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByTestId('cue').textContent).toBe('scrolled end');

    act(() => {
      screen.getByRole('button', { name: 'toggle' }).click();
    });
    expect(screen.getByTestId('cue').textContent).toBe('top end');
  });
});
