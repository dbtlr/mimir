import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';

import { RunStrip } from '../components/patterns/run-strip';
import type { RunStripSegment } from '../components/patterns/run-strip';

/*
 * The run strip (ADR 0019, MMR-816): the time line over its bar, and the
 * members line over the distribution and its legend in words.
 */

const seg = (key: string, count: number): RunStripSegment => ({
  count,
  hue: `bg-status-${key}`,
  key,
  label: key,
});

test('the members line reads its words, and the legend names every status with members, none at zero', () => {
  render(
    <RunStrip
      time={{ aside: 'Started 13:02', figure: '38 min', words: 'of 4 h' }}
      members={{
        figure: '6 of 15',
        segments: [seg('done', 6), seg('staged', 3), seg('review', 0), seg('ready', 6)],
        words: 'done',
      }}
    />,
  );
  const strip = screen.getByRole('group', { name: 'Run progress' });
  expect(strip).toHaveTextContent('38 min of 4 h');
  expect(strip).toHaveTextContent('Started 13:02');
  expect(strip).toHaveTextContent('6 of 15 done');
  const legend = within(strip).getByRole('list', { name: 'Members by status' });
  expect(
    within(legend)
      .getAllByRole('listitem')
      .map((li) => li.textContent),
  ).toEqual(['6 done', '3 staged', '6 ready']);
  const bar = strip.querySelector('[data-slot="segment-bar"]');
  expect([...(bar?.children ?? [])].map((s) => s.getAttribute('data-segment'))).toEqual([
    'done',
    'staged',
    'ready',
  ]);
});

test('the time bar fills its share in its hue, never past whole', () => {
  const { container, rerender } = render(
    <RunStrip
      time={{ bar: { hue: 'bg-status-parked', share: 0.25 }, figure: '1 h', words: 'of 4 h' }}
      members={{ figure: '0 of 1', segments: [seg('ready', 1)], words: 'done' }}
    />,
  );
  const fill = () => container.querySelector<HTMLElement>('[data-slot="time-bar"] > div');
  expect(fill()).toHaveClass('bg-status-parked');
  expect(fill()?.style.width).toBe('25%');
  rerender(
    <RunStrip
      time={{ bar: { hue: 'bg-x', share: 1.25 }, figure: '5 h', words: 'of 4 h, 1 h over' }}
      members={{ figure: '0 of 1', segments: [seg('ready', 1)], words: 'done' }}
    />,
  );
  expect(fill()?.style.width).toBe('100%');
});

test('with no budget there is no time bar, and with no members the line says so over an empty track', () => {
  const { container } = render(
    <RunStrip
      time={{ figure: '38 min', words: 'elapsed, no time budget' }}
      members={{ figure: 'No tasks', segments: [], words: 'in this run yet' }}
    />,
  );
  expect(container.querySelector('[data-slot="time-bar"]')).toBeNull();
  expect(screen.getByRole('group')).toHaveTextContent('No tasks in this run yet');
  expect(screen.queryByRole('list')).toBeNull();
  expect(container.querySelector('[data-slot="segment-bar"]')?.children).toHaveLength(0);
});
