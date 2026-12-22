import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';

import {
  ROW_LIST,
  ROW_LIST_HEADING,
  ROW_TARGET,
  useLeaveFocus,
} from '../components/patterns/leave-focus';

/*
 * The console's one rule for a control that leaves while it holds focus: the caller's
 * finalFocus while it is still there, else
 * the next surviving row's named target, else its first enabled action (a decision row itself), else
 * the list's heading, else the next control, else <main>. These cases prove
 * the choice of landing; the Chromium suites prove focus after a real unmount.
 */

type RowSpec = { id: string; decision?: boolean; firstDisabled?: boolean; target?: boolean };

/** A control that can leave, carrying the shared rule. */
function Leaving({
  label,
  disabled = false,
  finalFocus,
}: {
  label: string;
  disabled?: boolean;
  finalFocus?: () => HTMLElement | null;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useLeaveFocus(ref, finalFocus === undefined ? {} : { finalFocus });
  return (
    <button ref={ref} type="button" disabled={disabled}>
      {label}
    </button>
  );
}

function Row({ row, finalFocus }: { row: RowSpec; finalFocus?: () => HTMLElement | null }) {
  return (
    <li
      data-row-id={row.id}
      data-row-kind={row.decision === true ? 'decision' : undefined}
      tabIndex={-1}
      aria-label={`Row ${row.id}`}
    >
      {row.decision === true ? (
        // A decision's committing chips sit outside its row actions.
        <button type="button">Confirm {row.id}</button>
      ) : (
        <div data-row-actions="">
          <Leaving
            label={`First ${row.id}`}
            disabled={row.firstDisabled === true}
            {...(finalFocus === undefined ? {} : { finalFocus })}
          />
          <Leaving label={`Second ${row.id}`} />
          {row.target === true && (
            <button type="button" {...{ [ROW_TARGET]: '' }}>
              Title {row.id}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function Page({
  rows,
  after = true,
  finalFocus,
}: {
  rows: RowSpec[];
  after?: boolean;
  finalFocus?: () => HTMLElement | null;
}) {
  return (
    <main>
      <section {...{ [ROW_LIST]: '' }}>
        <h2 {...{ [ROW_LIST_HEADING]: '' }}>Rows</h2>
        <ul>
          {rows.map((row) => (
            <Row key={row.id} row={row} {...(finalFocus === undefined ? {} : { finalFocus })} />
          ))}
        </ul>
      </section>
      {after && <button type="button">After the list</button>}
    </main>
  );
}

/** A control that can leave, outside any list. */
function Outside({ shown, next }: { shown: boolean; next: boolean }) {
  return (
    <main>
      {shown && <Leaving label="Leaving" />}
      {next && <button type="button">Next control</button>}
    </main>
  );
}

/** A list whose rows name a place outside it as their finalFocus. */
function Named({ rows, named }: { rows: RowSpec[]; named: boolean }) {
  return (
    <>
      <Page rows={rows} finalFocus={() => document.getElementById('named')} />
      {named && (
        <button id="named" type="button">
          Named
        </button>
      )}
    </>
  );
}

/** Let the rule's microtask run. */
const settle = () => act(async () => {});

const button = (name: string) => screen.getByRole('button', { name });

describe('useLeaveFocus (MMR-788)', () => {
  it("moves focus from a row that left to the next surviving row's first action", async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }, { id: 'c' }]} />);
    button('Second a').focus();
    rerender(<Page rows={[{ id: 'c' }]} />);
    await settle();
    expect(button('First c')).toHaveFocus();
  });

  it("skips the next row's disabled action for its first enabled one", async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { firstDisabled: true, id: 'b' }]} />);
    button('First a').focus();
    rerender(<Page rows={[{ firstDisabled: true, id: 'b' }]} />);
    await settle();
    expect(button('Second b')).toHaveFocus();
  });

  it('lands on the list heading, made focusable, when no row followed', async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }]} />);
    button('First b').focus();
    rerender(<Page rows={[{ id: 'a' }]} />);
    await settle();
    expect(screen.getByRole('heading', { name: 'Rows' })).toHaveFocus();
  });

  it('lands on a decision row itself, never on its chip', async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { decision: true, id: 'q' }]} />);
    button('First a').focus();
    rerender(<Page rows={[{ decision: true, id: 'q' }]} />);
    await settle();
    expect(screen.getByRole('listitem', { name: 'Row q' })).toHaveFocus();
  });

  it("lands on a row's named target, never on its action", async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b', target: true }]} />);
    button('First a').focus();
    rerender(<Page rows={[{ id: 'b', target: true }]} />);
    await settle();
    expect(button('Title b')).toHaveFocus();
  });

  it('outside a list, moves to the next control, else the page main', async () => {
    const { rerender } = render(<Outside shown next />);
    button('Leaving').focus();
    rerender(<Outside shown={false} next />);
    await settle();
    expect(button('Next control')).toHaveFocus();

    rerender(<Outside shown next={false} />);
    button('Leaving').focus();
    rerender(<Outside shown={false} next={false} />);
    await settle();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it("honours the caller's finalFocus while its target is there, and falls back once it is gone", async () => {
    const { rerender } = render(<Named rows={[{ id: 'a' }, { id: 'b' }, { id: 'c' }]} named />);
    button('First a').focus();
    rerender(<Named rows={[{ id: 'b' }, { id: 'c' }]} named />);
    await settle();
    expect(button('Named')).toHaveFocus();

    button('First b').focus();
    rerender(<Named rows={[{ id: 'c' }]} named={false} />);
    await settle();
    expect(button('First c')).toHaveFocus();
  });

  it('hands focus on from a control its own write disabled before its row left', async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }]} />);
    // A browser drops focus to the body as the pending button disables; jsdom keeps it, so blur.
    button('First a').focus();
    rerender(<Page rows={[{ firstDisabled: true, id: 'a' }, { id: 'b' }]} />);
    act(() => {
      button('First a').blur();
    });
    expect(document.body).toHaveFocus();
    rerender(<Page rows={[{ id: 'b' }]} />);
    await settle();
    expect(button('First b')).toHaveFocus();
  });

  it('lands on a row that moved up into the place of the row that left', async () => {
    // A list that shows only its first rows: a hidden one moves up when a shown one leaves.
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }, { id: 'c' }]} />);
    button('First c').focus();
    rerender(<Page rows={[{ id: 'a' }, { id: 'b' }, { id: 'd' }]} />);
    await settle();
    expect(button('First d')).toHaveFocus();
  });

  it('leaves focus that the operator dropped on the page itself where it is', async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }]} />);
    // A click on plain page text drops focus to the body and fires no focusin.
    button('First a').focus();
    act(() => {
      button('First a').blur();
    });
    rerender(<Page rows={[{ id: 'b' }]} />);
    await settle();
    expect(document.body).toHaveFocus();
  });

  it('leaves focus the operator moved elsewhere where it is', async () => {
    const { rerender } = render(<Page rows={[{ id: 'a' }, { id: 'b' }]} />);
    button('First a').focus();
    button('After the list').focus();
    rerender(<Page rows={[{ id: 'b' }]} />);
    await settle();
    expect(button('After the list')).toHaveFocus();
  });
});
