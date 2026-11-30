import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActionMenuEntry } from '../components/patterns/action-menu';
import { RecordMore } from '../components/record-head';
import { stubViewport } from './viewport';

/*
 * A record's More is the ⋯ icon button (MMR-812): named for its record, a 44
 * square on a phone and 36 from md, on the page surface's ink-dim edge, and it
 * opens the record's Action menu.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const entries: ActionMenuEntry[] = [
  { key: 'edit', kind: 'action', label: 'Edit', onSelect: () => undefined },
];

const more = () =>
  render(<RecordMore title="Record pages' More" recordId="MMR-812" entries={entries} />);

const trigger = () => screen.getByRole('button', { name: 'More actions for MMR-812' });

describe('a record’s More', () => {
  it('is an icon button named for its record, with no visible label', () => {
    stubViewport('phone');
    more();

    expect(trigger()).toHaveTextContent('');
    expect(trigger().querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('is a 44 square with a 20 glyph on a phone and a 36 square with an 18 glyph from md', () => {
    stubViewport('phone');
    more();

    expect(trigger()).toHaveClass('size-11', 'md:size-9');
    expect(trigger().querySelector('svg')).toHaveClass('size-5', 'md:size-[18px]');
  });

  it('draws the page surface’s ink-dim edge at the 8 radius', () => {
    stubViewport('phone');
    more();

    expect(trigger()).toHaveClass('inset-ring', 'inset-ring-ink-dim', 'rounded-lg');
    expect(trigger()).not.toHaveClass('md:rounded-md');
  });

  it('opens the Action menu as a bottom sheet headed by the record on a phone', async () => {
    stubViewport('phone');
    more();

    await userEvent.click(trigger());
    const sheet = await screen.findByRole('dialog', { name: "Record pages' More" });
    expect(sheet).toHaveTextContent('MMR-812');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('opens the Action menu anchored to it from md', async () => {
    stubViewport('desktop');
    more();

    await userEvent.click(trigger());
    await expect(screen.findByRole('menuitem', { name: 'Edit' })).resolves.toBeInTheDocument();
  });
});
