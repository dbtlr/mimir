import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FormSheet } from '../components/patterns/form-sheet';
import { RecordSwitcher, RecordSwitcherItem } from '../components/patterns/record-picker';

/*
 * The pinned header's scroll cue (DESIGN.md, Sheets; MMR-938): once its body
 * has scrolled, the head's closing hairline steps from `line` to `ink-ghost`
 * in dark and `line-bright` in light, beside its shadow. jsdom sees no colour,
 * so these read the scrolled head's state and the rule it carries; the
 * computed colours are proved in Chromium (e2e/scroll-cue-and-preview-headings).
 */

const STEPPED_RULE = [
  'data-scrolled:border-ink-ghost',
  'light:data-scrolled:border-line-bright',
  'data-scrolled:elevation-edge',
];

/** Scrolls `scroller` down from its top, as a wheel would. */
function scrollDown(scroller: HTMLElement) {
  scroller.scrollTop = 40;
  fireEvent.scroll(scroller);
}

describe('a scrolled pinned header steps its hairline', () => {
  it('the switcher draws the rule at the foot of its head, never on the search box', () => {
    render(
      <RecordSwitcher
        value="AUR"
        onPick={() => undefined}
        open
        onOpenChange={() => undefined}
        query=""
        onQueryChange={() => undefined}
        searchLabel="Search projects"
        listLabel="Projects"
        button="Aurora"
      >
        {['AUR', 'BCN', 'CTR', 'DLT'].map((key) => (
          <RecordSwitcherItem key={key} value={key} label={key}>
            {key}
          </RecordSwitcherItem>
        ))}
      </RecordSwitcher>,
    );
    const search = screen.getByRole('combobox', { name: 'Search projects' });
    const list = screen.getByRole('listbox', { name: 'Projects' });
    const head = search.parentElement;

    expect(head).not.toHaveAttribute('data-scrolled');
    scrollDown(list.parentElement!);

    expect(head).toHaveAttribute('data-scrolled');
    expect(head).toHaveClass(...STEPPED_RULE);
    // The search box keeps its own edge; the rule sits 8 below it, at the head's foot.
    expect(search).not.toHaveAttribute('data-scrolled');
    expect(head).toHaveClass('pb-2', 'border-b', 'border-transparent');
  });

  it('the Form sheet’s header steps its hairline once the body scrolls', () => {
    render(
      <FormSheet
        open
        onClose={() => undefined}
        title="File a seed"
        commitLabel="File seed"
        onCommit={() => undefined}
      >
        <input aria-label="Title" />
      </FormSheet>,
    );
    const header = document.querySelector<HTMLElement>('[data-slot="form-sheet-header"]')!;
    const body = document.querySelector<HTMLElement>('[data-slot="form-sheet-body"]')!;

    scrollDown(body);

    expect(header).toHaveAttribute('data-scrolled');
    expect(header).toHaveClass('border-line', ...STEPPED_RULE);
  });
});
