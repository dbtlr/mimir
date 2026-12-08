import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FeedCard } from '../components/patterns/feed/card';
import { CardGrid } from '../components/patterns/feed/card-grid';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import {
  PreviewPanel,
  PreviewRelation,
  headerPins,
} from '../components/patterns/feed/preview-panel';
import type {
  Preview,
  PreviewAbout,
  PreviewProse,
  PreviewRecord,
  PreviewUpdate,
} from '../components/patterns/feed/preview-panel';
import { ActionButton } from '../components/ui/action-button';
import { nodeLink, recordLink } from '../lib/record-url';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';
import type { Viewport } from './viewport';

/*
 * The preview panel (ADR 0019, MMR-720 and MMR-873 refinements): a feed card's
 * tap opens its preview, a modal drawer over a scrim of its own from `md` up
 * and a modal bottom sheet below. Layout, ink, motion, the inert page, and
 * where a press lands are a real browser's to check (e2e/preview-drawer.test.ts);
 * jsdom has none.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const answered = vi.fn();
// The panel's action hands on the card's own button; this one moves focus to it, as a next surface's opener would.
const handedOn = vi.fn((button: HTMLElement | null) => {
  button?.focus();
});

const PREVIEWS: Record<string, Preview> = {
  'HUGI-15': {
    action: { label: 'Answer', name: 'Answer HUGI-15', onAction: handedOn },
    facts: [
      { label: 'Parent', value: 'Hugi 0.4: run logs' },
      { label: 'Size', value: 'Medium' },
    ],
    id: 'HUGI-15',
    lead: <span>Ready</span>,
    open: nodeLink('HUGI-15'),
    reason: 'Needs an answer before it can start.',
    text: 'Keep every lane’s log for 14 days.',
    title: 'Keep run logs and make them readable',
  },
  'MMR-709': {
    facts: [{ label: 'Harness', value: 'Claude Code' }],
    id: 'MMR-709',
    lead: <span>In progress</span>,
    open: nodeLink('MMR-709'),
    title: 'Send an encrypted Web Push',
  },
  'MMR-715': {
    id: 'MMR-715',
    lead: <span>Under review</span>,
    open: nodeLink('MMR-715'),
    title: 'Mobile top bar',
  },
};

/** The sample feed; `gone` is a record that has left it, whose card has no preview any more. */
function Feed({ gone }: { gone?: string }) {
  return (
    <FeedPreview preview={(key) => (key === gone ? undefined : PREVIEWS[key])}>
      <CardGrid>
        <FeedCard
          previewKey="HUGI-15"
          lead={<span>Ready</span>}
          id="HUGI-15"
          title="Keep run logs and make them readable"
          action={
            <ActionButton variant="formOutline" aria-label="Answer HUGI-15" onClick={answered}>
              Answer
            </ActionButton>
          }
        />
        <FeedCard
          previewKey="MMR-709"
          lead={<span>In progress</span>}
          id="MMR-709"
          title="Send an encrypted Web Push"
        />
        <FeedCard
          previewKey="MMR-715"
          lead={<span>Under review</span>}
          id="MMR-715"
          title="Mobile top bar"
        />
      </CardGrid>
    </FeedPreview>
  );
}

/** HUGI-15's card alone, its preview's second fact holding a control. */
function FeedWithControlFact() {
  const preview: Preview = {
    facts: [
      { label: 'Parent', value: 'Hugi 0.4: run logs' },
      { label: 'Branch', value: <button type="button">Copy the branch</button> },
    ],
    id: 'HUGI-15',
    lead: <span>Ready</span>,
    open: nodeLink('HUGI-15'),
    reason: 'Needs an answer before it can start.',
    text: 'Keep every lane’s log for 14 days.',
    title: 'Keep run logs and make them readable',
  };
  return (
    <FeedPreview preview={() => preview}>
      <FeedCard
        previewKey="HUGI-15"
        lead={<span>Ready</span>}
        id="HUGI-15"
        title="Keep run logs and make them readable"
      />
    </FeedPreview>
  );
}

/** A ResizeObserver jsdom lacks: `resize(element)` runs the observers watching `element`. */
function stubResizeObserver() {
  const watching = new Map<Element, Set<() => void>>();
  class FakeResizeObserver {
    readonly #report: () => void;
    readonly #targets = new Set<Element>();
    constructor(report: () => void) {
      this.#report = report;
    }
    observe(target: Element) {
      this.#targets.add(target);
      watching.set(target, (watching.get(target) ?? new Set()).add(this.#report));
    }
    unobserve(target: Element) {
      watching.get(target)?.delete(this.#report);
    }
    disconnect() {
      for (const target of this.#targets) {
        watching.get(target)?.delete(this.#report);
      }
    }
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return (element: Element) => {
    act(() => {
      for (const report of watching.get(element) ?? []) {
        report();
      }
    });
  };
}

async function renderFeed(viewport: Viewport = 'desktop', ui = <Feed />) {
  stubViewport(viewport);
  answered.mockClear();
  handedOn.mockClear();
  return renderInRouter(ui);
}

const card = (title: string) => screen.getByRole('button', { name: title });
const panel = () => screen.getByRole('dialog');
const panelTitle = () => within(panel()).getByRole('heading', { level: 2 });
const body = () => panel().querySelector<HTMLElement>('[data-slot="preview-body"]');
const scrim = () => document.querySelector<HTMLElement>('[data-slot="drawer-backdrop"]');
const fallback = () => screen.getByRole('button', { name: 'Fallback' });

describe('feed card as the preview’s opener', () => {
  it('is a button that announces a dialog, named by its title and described by its status line', async () => {
    await renderFeed();
    const opener = card('Keep run logs and make them readable');
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    expect(opener).toHaveAccessibleDescription('Ready HUGI-15');
    // The card is not a link; from 768 up only its ID is (MMR-873).
    expect(opener.closest('a')).toBeNull();
  });

  it('keeps its own button a separate target that runs its action without opening the preview', async () => {
    await renderFeed();
    await userEvent.click(screen.getByRole('button', { name: 'Answer HUGI-15' }));
    expect(answered).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('preview drawer: open and close', () => {
  it('opens on the card’s tap, names the dialog by the record, and moves focus to its title', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    expect(panel()).toHaveAccessibleName('Keep run logs and make them readable');
    expect(panelTitle()).toHaveFocus();
    expect(within(panel()).getByText('Needs an answer before it can start.')).toBeVisible();
    expect(card('Keep run logs and make them readable')).toHaveAttribute('aria-expanded', 'true');
  });

  it('is modal from md up, over a scrim of its own: well-950 at 45%, unblurred, below the top bar', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    expect(panel()).toHaveAttribute('aria-modal', 'true');
    expect(scrim()?.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'md:top-(--top-bar-height)',
        'md:bg-well-950/45',
        'md:backdrop-blur-none',
      ]),
    );
  });

  it('is 520 wide from md up, from the top bar’s measured bottom', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    expect(panel().className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'data-[side=right]:w-[min(100vw,520px)]',
        'data-[side=right]:mt-(--top-bar-height)',
      ]),
    );
  });

  it('closes on a press on its scrim, and focus returns to the card', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    const pressed = scrim();
    if (pressed === null) {
      throw new Error('no scrim');
    }
    await userEvent.click(pressed);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(card('Send an encrypted Web Push')).toHaveFocus();
    expect(card('Send an encrypted Web Push')).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes as the page navigates', async () => {
    const { router } = await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    await act(async () => {
      await router.navigate({ params: { key: 'MMR' }, to: '/p/$key' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Close returns focus to the card that opened it', async () => {
    await renderFeed();
    await userEvent.click(card('Mobile top bar'));
    await userEvent.click(within(panel()).getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(card('Mobile top bar')).toHaveFocus();
  });

  it('Escape closes it, and focus returns to the card', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(card('Send an encrypted Web Push')).toHaveFocus();
  });

  it('lets go of the selection when the selected card’s record leaves the feed', async () => {
    const { rerender } = await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    rerender(<Feed gone="MMR-709" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(card('Send an encrypted Web Push')).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(card('Mobile top bar'));
    expect(panel()).toHaveAccessibleName('Mobile top bar');
  });
});

describe('preview drawer: a task card with no reason', () => {
  it('opens its body on the facts, with no reason and no hairline above them', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    expect(panel().querySelector('[data-slot="preview-reason"]')).toBeNull();
    const facts = within(panel()).getByRole('term').closest('dl');
    expect(facts).toBe(body()?.querySelector('dl:first-child'));
    expect(within(panel()).getByRole('definition')).toHaveTextContent('Claude Code');
  });
});

/** The card for MMR-709 in the feed section named `name`. */
const inSection = (name: string) =>
  within(screen.getByRole('region', { name })).getByRole('button', {
    name: 'Send an encrypted Web Push',
  });

/** MMR-709 in Needs you (while `both`) and in In flight, in one feed. */
function Sections({ both }: { both: boolean }) {
  return (
    <FeedPreview preview={(key) => PREVIEWS[key]}>
      {both ? (
        <section aria-label="Needs you">
          <FeedCard
            previewKey="MMR-709"
            lead={<span>In progress</span>}
            title="Send an encrypted Web Push"
          />
        </section>
      ) : null}
      <section aria-label="In flight">
        <FeedCard
          previewKey="MMR-709"
          lead={<span>In progress</span>}
          title="Send an encrypted Web Push"
        />
      </section>
    </FeedPreview>
  );
}

describe('preview drawer: the selected card', () => {
  it('marks the selected card and gives it the accent edge, and only that card', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    const selected = card('Send an encrypted Web Push').closest('[data-slot="feed-card"]');
    const other = card('Mobile top bar').closest('[data-slot="feed-card"]');
    expect(selected).toHaveAttribute('data-selected');
    expect(selected?.className.split(/\s+/)).toContain('data-selected:border-accent');
    expect(other).not.toHaveAttribute('data-selected');
  });

  it('tells apart two cards for one record in two sections, and closing returns focus to the one that opened it', async () => {
    stubViewport('desktop');
    await renderInRouter(<Sections both />);
    await userEvent.click(inSection('In flight'));
    expect(inSection('In flight')).toHaveAttribute('aria-expanded', 'true');
    expect(inSection('Needs you')).toHaveAttribute('aria-expanded', 'false');
    expect(inSection('In flight').closest('[data-slot="feed-card"]')).toHaveAttribute(
      'data-selected',
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(inSection('In flight')).toHaveFocus();
  });

  it('closes when the selected copy of a card leaves, though another copy of its record stays', async () => {
    stubViewport('desktop');
    const { rerender } = await renderInRouter(<Sections both />);
    await userEvent.click(inSection('Needs you'));
    expect(panel()).toHaveAccessibleName('Send an encrypted Web Push');
    rerender(<Sections both={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(inSection('In flight')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('preview drawer: tab order', () => {
  it('Close follows the title, and Tab holds to the drawer: from the last control it wraps to Close', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    const close = within(panel()).getByRole('button', { name: 'Close preview' });
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab();
    expect(within(panel()).getByRole('link', { name: 'Open HUGI-15' })).toHaveFocus();
    await userEvent.tab();
    expect(within(panel()).getByRole('button', { name: 'Answer HUGI-15' })).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
  });

  it('Shift+Tab from Close reaches the drawer’s last control, not the page', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    within(panel()).getByRole('button', { name: 'Close preview' }).focus();
    await userEvent.tab({ shift: true });
    expect(within(panel()).getByRole('button', { name: 'Answer HUGI-15' })).toHaveFocus();
  });

  it('steps through the body between Close and Open while it overflows, and passes it by once it fits', async () => {
    const resize = stubResizeObserver();
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    if (element === null) {
      throw new Error('no body');
    }
    const close = within(panel()).getByRole('button', { name: 'Close preview' });
    const open = within(panel()).getByRole('link', { name: 'Open HUGI-15' });
    layOutCappedBody(element);
    resize(element);
    expect(element).toHaveAttribute('tabindex', '0');
    expect(element).toHaveAccessibleName('Details');
    expect(element.className.split(/\s+/)).toContain('focus-visible:outline-accent');
    close.focus();
    await userEvent.tab();
    expect(element).toHaveFocus();
    await userEvent.tab();
    expect(open).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(element).toHaveFocus();
    layOutCappedBody(element, 200);
    resize(element);
    expect(element).not.toHaveAttribute('tabindex');
    close.focus();
    await userEvent.tab();
    expect(open).toHaveFocus();
    vi.restoreAllMocks();
  });
});

/** A delivery's bundle and a project's, whose headers name no record. */
const BUNDLES: Record<string, Preview> = {
  'loom-cli': {
    lead: <span>Decisions</span>,
    open: recordLink({ id: 'LM', kind: 'project' }),
    reason: 'This project has 2 provisional decisions.',
    title: 'Loom CLI',
  },
  'web-push': {
    lead: <span>Decisions</span>,
    open: nodeLink('MMR-706'),
    openId: 'MMR-706',
    reason: 'This delivery has 12 provisional decisions.',
    title: 'Web Push notifications',
  },
};

describe('preview panel footer', () => {
  it('names Open by where it leads when the header names no record: a delivery’s ID, else nothing more', async () => {
    stubViewport('desktop');
    await renderInRouter(
      <FeedPreview preview={(key) => BUNDLES[key]}>
        <FeedCard
          previewKey="web-push"
          lead={<span>Decisions</span>}
          title="Web Push notifications"
        />
        <FeedCard previewKey="loom-cli" lead={<span>Decisions</span>} title="Loom CLI" />
      </FeedPreview>,
    );
    await userEvent.click(card('Web Push notifications'));
    expect(within(panel()).getByRole('link', { name: 'Open MMR-706' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(card('Loom CLI'));
    expect(within(panel()).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/p/LM');
  });

  it('is Open, always an outline, then the card’s action as the one solid button', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    const open = within(panel()).getByRole('link', { name: 'Open HUGI-15' });
    expect(open).toHaveAttribute('href', '/p/HUGI/15');
    expect(open.className.split(/\s+/)).toContain('inset-ring-ink-faint');
    const action = within(panel()).getByRole('button', { name: 'Answer HUGI-15' });
    expect(action.className.split(/\s+/)).toContain('bg-action');
    expect(open.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('on a phone, closes for the card’s action with focus on the card’s own button', async () => {
    await renderFeed('phone');
    // The feature moves nothing itself: the sheet lands focus on the next surface's opener.
    handedOn.mockReturnValueOnce(undefined);
    await userEvent.click(card('Keep run logs and make them readable'));
    const footer = within(panel()).getByRole('button', { name: 'Answer HUGI-15' });
    await userEvent.click(footer);
    expect(screen.queryByRole('dialog')).toBeNull();
    const own = screen.getByRole('button', { name: 'Answer HUGI-15' });
    expect(handedOn).toHaveBeenCalledExactlyOnceWith(own, footer);
    expect(own).toHaveFocus();
  });

  it('closes for the card’s action and hands it the card’s own button, where focus can land', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    const footer = within(panel()).getByRole('button', { name: 'Answer HUGI-15' });
    await userEvent.click(footer);
    expect(screen.queryByRole('dialog')).toBeNull();
    const own = screen.getByRole('button', { name: 'Answer HUGI-15' });
    expect(handedOn).toHaveBeenCalledExactlyOnceWith(own, footer);
    expect(own).toHaveFocus();
    expect(answered).not.toHaveBeenCalled();
  });

  it('returns focus to the fallback, not the nearest control, when the card’s action leaves the page inert', async () => {
    const preview: Preview = {
      ...PREVIEWS['MMR-709']!,
      // A next surface makes the page under it inert, the card's buttons included.
      action: {
        label: 'Answer',
        onAction: (own) => own?.closest('[data-slot="feed-preview"]')?.setAttribute('inert', ''),
      },
    };
    await renderFeed(
      'desktop',
      <>
        <button type="button">Fallback</button>
        <FeedPreview preview={() => preview} fallbackFocus={fallback}>
          <FeedCard
            previewKey="MMR-709"
            lead={<span>In progress</span>}
            title="Send an encrypted Web Push"
            action={<ActionButton>Answer</ActionButton>}
          />
        </FeedPreview>
        <button type="button">Nearest</button>
      </>,
    );
    await userEvent.click(card('Send an encrypted Web Push'));
    await userEvent.click(within(panel()).getByRole('button', { name: 'Answer' }));
    expect(fallback()).toHaveFocus();
  });

  it('used directly, closes as its action runs, then runs the action once', async () => {
    stubViewport('desktop');
    const calls: string[] = [];
    const preview: Preview = {
      ...PREVIEWS['MMR-709']!,
      action: {
        label: 'Answer',
        onAction: (button) => {
          calls.push(button === null ? 'action, no card button' : 'action, a card button');
        },
      },
    };
    await renderInRouter(
      <PreviewPanel
        open
        onClose={() => {
          calls.push('close');
        }}
        preview={preview}
        shownKey="MMR-709"
      />,
    );
    await userEvent.click(within(panel()).getByRole('button', { name: 'Answer' }));
    expect(calls).toEqual(['close', 'action, no card button']);
  });

  it('is Open alone when the card has no action', async () => {
    await renderFeed();
    await userEvent.click(card('Send an encrypted Web Push'));
    const footer = panel().querySelector('[data-slot="preview-footer"]');
    expect(footer).not.toBeNull();
    if (footer === null) {
      return;
    }
    expect(within(footer as HTMLElement).getAllByRole('link')).toHaveLength(1);
    expect(within(footer as HTMLElement).queryByRole('button')).toBeNull();
  });

  it('lists the facts as a definition list', async () => {
    await renderFeed();
    await userEvent.click(card('Keep run logs and make them readable'));
    const terms = within(panel()).getAllByRole('term');
    expect(terms.map((term) => term.textContent)).toEqual(['Parent', 'Size']);
    expect(
      within(panel())
        .getAllByRole('definition')
        .map((value) => value.textContent),
    ).toEqual(['Hugi 0.4: run logs', 'Medium']);
  });
});

/** A rect 300 wide at `top`, for a layout jsdom lacks. */
const rectAt = (top: number, height: number) =>
  DOMRect.fromRect({ height, width: 300, x: 0, y: top });

/**
 * HUGI-15's capped body, laid out as jsdom cannot: 200 tall at 100, the reason
 * 24–99 and its text 111–157, 12 below it, the fact list from 177 (its hairline
 * 177–178), and the two facts at 198–220 and 234–256, in the body's scroll
 * space, over `scrollHeight` of content; a control in a fact lays out as the
 * fact. The reason and its text rest as one block, so the rests are 0, 178
 * (the hairline hidden, the first fact 20 below the header), and 220.
 */
function layOutCappedBody(element: HTMLElement, scrollHeight = 420) {
  const prose = element.querySelector('[data-slot="preview-prose"]');
  const list = element.querySelector('dl');
  const facts = [...element.querySelectorAll('[data-slot="preview-fact"]')];
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: 200 });
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight });
  const at = (top: number, height: number) => rectAt(100 + top - element.scrollTop, height);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function layout(
    this: HTMLElement,
  ) {
    if (this === element) {
      return rectAt(100, 200);
    }
    if (this === prose) {
      return at(24, 133);
    }
    if (this === list) {
      return at(177, 79);
    }
    const fact = facts.findIndex((each) => each.contains(this));
    return fact === -1 ? DOMRect.fromRect() : at(198 + fact * 36, 22);
  });
  element.style.paddingTop = '24px';
}

describe('preview panel on a phone', () => {
  it.each([
    [false, 'scroll-snap'],
    [true, 'pointer'],
  ] as const)(
    'on a touch screen with reduced motion %s, moves the sheet by the %s driver',
    async (reduced, driver) => {
      await renderFeed('phone');
      // A touch screen 390 wide, as the drawer reads one; reduced motion matches only when asked.
      vi.stubGlobal('matchMedia', (query: string) => ({
        addEventListener: () => undefined,
        matches:
          /pointer:\s*coarse|hover:\s*none/.test(query) ||
          (reduced && query.includes('prefers-reduced-motion')),
        media: query,
        removeEventListener: () => undefined,
      }));
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
      // The scroll-snap driver watches its snap points with one; jsdom has none.
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return [];
          }
        },
      );
      try {
        await userEvent.click(card('Send an encrypted Web Push'));
        expect(panel()).toHaveAttribute('data-driver', driver);
      } finally {
        Reflect.deleteProperty(navigator, 'maxTouchPoints');
      }
    },
  );

  it('is a modal bottom sheet', async () => {
    await renderFeed('phone');
    await userEvent.click(card('Send an encrypted Web Push'));
    expect(panel()).toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector('[data-slot="drawer-backdrop"]')).not.toBeNull();
    expect(panelTitle()).toHaveFocus();
  });

  it('cues a body that runs on under the footer with a brighter footer hairline, in both themes', async () => {
    await renderFeed('phone');
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    const footer = panel().querySelector('[data-slot="preview-footer"]');
    if (element === null || footer === null) {
      throw new Error('no body or footer');
    }
    layOutCappedBody(element);
    fireEvent.scroll(element);
    expect(footer).toHaveAttribute('data-continues');
    // `ink-ghost` in dark, where `line-bright` is about 1.4:1 on `well-850`; `line-bright` in light.
    expect(footer.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'data-continues:border-ink-ghost',
        'light:data-continues:border-line-bright',
      ]),
    );
    element.scrollTop = 220;
    fireEvent.scroll(element);
    expect(footer).not.toHaveAttribute('data-continues');
    vi.restoreAllMocks();
  });

  it('puts an overflowing body in the sheet’s tab order, after Close and before Open', async () => {
    const resize = stubResizeObserver();
    await renderFeed('phone');
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    if (element === null) {
      throw new Error('no body');
    }
    expect(element).not.toHaveAttribute('tabindex');
    layOutCappedBody(element);
    resize(element);
    within(panel()).getByRole('button', { name: 'Close preview' }).focus();
    await userEvent.tab();
    expect(element).toHaveFocus();
    await userEvent.tab();
    expect(within(panel()).getByRole('link', { name: 'Open HUGI-15' })).toHaveFocus();
    vi.restoreAllMocks();
  });

  it('leaves a capped body’s scroll where the operator stops it, between rests', async () => {
    await renderFeed('phone');
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    if (element === null) {
      throw new Error('no body');
    }
    layOutCappedBody(element);
    const scrollTo = vi.fn();
    element.scrollTo = scrollTo;
    // 50 is no rest: the reason and its text are cut under the header.
    element.scrollTop = 50;
    fireEvent.scroll(element);
    fireEvent(element, new Event('scrollend'));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(element.scrollTop).toBe(50);
    vi.restoreAllMocks();
  });

  it('adds no room past its padding: the end of a capped body’s scroll is a rest', async () => {
    const resize = stubResizeObserver();
    await renderFeed('phone');
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    if (element === null) {
      throw new Error('no body');
    }
    // The natural end at 200 cuts the first fact (198–220) under the header, and stays the end.
    layOutCappedBody(element, 400);
    resize(element);
    expect(element.style.paddingBottom).toBe('');
    vi.restoreAllMocks();
  });

  it('scrolls a control that takes focus below the fold to the rest that shows it whole', async () => {
    await renderFeed('phone', <FeedWithControlFact />);
    await userEvent.click(card('Keep run logs and make them readable'));
    const element = body();
    if (element === null) {
      throw new Error('no body');
    }
    layOutCappedBody(element);
    const copy = within(element).getByRole('button', { name: 'Copy the branch' });
    // The second fact, 234–256, lies past the 200 tall body; 178 shows it whole, the nearest rest that does.
    fireEvent.keyDown(element, { key: 'Tab' });
    act(() => {
      copy.focus();
    });
    expect(element.scrollTop).toBe(178);
    vi.restoreAllMocks();
  });
});

/*
 * When the header unpins (DESIGN.md, Preview panel, Height; MMR-762): the
 * header stays pinned while everything fits or while it leaves the body its
 * least, its padding and two lines of the lead (56 + 50 on a phone). Past
 * that it scrolls with the body. e2e/preview-panel.test.ts proves the layout.
 */
describe('the preview header’s pin', () => {
  const minBody = 106;

  it('stays pinned while the header and body fit the room', () => {
    expect(headerPins({ body: 100, header: 300, minBody, room: 400 })).toBe(true);
  });

  it('stays pinned while it leaves an overflowing body its least', () => {
    expect(headerPins({ body: 600, header: 200, minBody, room: 306 })).toBe(true);
  });

  it('unpins when, pinned, it would leave an overflowing body less than its least', () => {
    expect(headerPins({ body: 600, header: 201, minBody, room: 306 })).toBe(false);
  });

  it('unpins when the header alone outgrows the room', () => {
    expect(headerPins({ body: 600, header: 500, minBody, room: 240 })).toBe(false);
  });
});

/*
 * A task's record in its preview (ADR 0019, MMR-873 refinement; DESIGN.md,
 * Preview panel, Blocks): the feature reads it and hands each state to the
 * panel's blocks. Which block leads, and what loading and a failed read show.
 */

const UPDATES: PreviewUpdate[] = [
  { detail: <span>Main claude-code/abc</span>, key: 'started', label: 'Started', time: '9m' },
  { detail: <span>Ruling: a new record.</span>, key: 'note', label: 'Note', time: '22m' },
  { key: 'created', label: 'Created', time: '1d' },
];

/** About's paragraph, which says the size the panel asked for. */
const opening = (prose: PreviewProse) => <p data-prose={prose}>The configuration walk.</p>;

const ABOUT: PreviewAbout = {
  opening,
  rest: <p>Found by the blind auditor.</p>,
  summary: 'A relative ceiling resolves against the handle.',
};

/** A task's preview whose record is `record`, with a reason when `reason` is given. */
function taskPreview(record: PreviewRecord, reason?: string): Preview {
  return {
    action: { label: 'Answer', name: 'Answer LM-708', onAction: handedOn },
    facts: [{ label: 'Size', value: 'Small' }],
    id: 'LM-708',
    lead: <span>In progress</span>,
    open: nodeLink('LM-708'),
    ...(reason === undefined ? {} : { reason }),
    record: (blocks) => blocks(record),
    title: 'A handle’s relative ceiling',
  };
}

async function openRecord(record: PreviewRecord, reason?: string) {
  await renderFeed(
    'desktop',
    <FeedPreview preview={() => taskPreview(record, reason)}>
      <FeedCard
        previewKey="LM-708"
        lead={<span>In progress</span>}
        title="A handle’s relative ceiling"
      />
    </FeedPreview>,
  );
  await userEvent.click(card('A handle’s relative ceiling'));
}

/** The body's blocks in order, by their slot. */
const blocks = () =>
  [...(body()?.querySelectorAll('[data-preview-block]') ?? [])].map(
    (block) => block.getAttribute('data-slot') ?? block.tagName.toLowerCase(),
  );

/** The text the body leads with, the one marked as the lead. */
const lead = () => body()?.querySelector('[data-lead]');

describe('preview drawer: a task’s record', () => {
  it('leads with the reason when the card has one, then the updates, About under its heading, and the facts', async () => {
    await openRecord({ about: ABOUT, state: 'read', updates: UPDATES }, 'Blocked on you.');
    expect(blocks()).toStrictEqual(['preview-prose', 'preview-updates', 'preview-about', 'dl']);
    expect(lead()).toHaveTextContent('Blocked on you.');
    expect(
      within(panel()).getByRole('heading', { level: 3, name: 'About this task' }),
    ).toBeVisible();
  });

  it('shows the note the read gives after a reason too: the read alone decides whether a reason leaves it out', async () => {
    await openRecord(
      { about: ABOUT, note: { age: '9m ago', body: 'Kept.' }, state: 'read', updates: UPDATES },
      'Blocked on you.',
    );
    expect(blocks()).toStrictEqual([
      'preview-prose',
      'preview-note',
      'preview-updates',
      'preview-about',
      'dl',
    ]);
  });

  it('leads with the newest note in full, under "Note" and its age, when no reason does', async () => {
    await openRecord({
      about: ABOUT,
      note: { age: '9m ago', body: <p>Task agreement, confirmed.</p> },
      state: 'read',
      updates: UPDATES,
    });
    expect(blocks()).toStrictEqual(['preview-note', 'preview-updates', 'preview-about', 'dl']);
    expect(lead()).toHaveTextContent('Task agreement, confirmed.');
    const note = within(panel()).getByRole('heading', { level: 3, name: 'Note' });
    expect(note.parentElement).toHaveTextContent('Note9m ago');
    expect(
      within(panel()).getByRole('heading', { level: 3, name: 'About this task' }),
    ).toBeVisible();
  });

  it('with no reason and no note, leads with About without its heading, its summary at the lead’s size, then the updates', async () => {
    await openRecord({ about: ABOUT, state: 'read', updates: UPDATES });
    expect(blocks()).toStrictEqual(['preview-about', 'preview-updates', 'dl']);
    expect(lead()).toHaveTextContent('A relative ceiling resolves against the handle.');
    expect(lead()?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['text-base', 'leading-[1.5625rem]', 'text-ink-bright']),
    );
    expect(within(panel()).queryByRole('heading', { level: 3 })).toBeNull();
    expect(body()?.querySelector('[data-prose]')).toHaveAttribute('data-prose', 'body');
  });

  it('with no summary either, sets the description’s first paragraph as the lead', async () => {
    await openRecord({ about: { opening }, state: 'read', updates: [] });
    expect(blocks()).toStrictEqual(['preview-about', 'dl']);
    expect(lead()).toHaveTextContent('The configuration walk.');
    expect(body()?.querySelector('[data-prose]')).toHaveAttribute('data-prose', 'lead');
  });

  it('under its heading, sets a summary alone and a paragraph alone at the body’s size', async () => {
    await openRecord({ about: { summary: 'Only a summary.' }, state: 'read', updates: [] }, 'Why.');
    expect(within(panel()).getByText('Only a summary.').className.split(/\s+/)).toEqual(
      expect.arrayContaining(['text-body', 'text-ink-bright']),
    );
  });

  it('leaves out every empty part: no updates, no About, no facts', async () => {
    await renderFeed(
      'desktop',
      <FeedPreview
        preview={() => ({
          ...taskPreview({ about: {}, state: 'read', updates: [] }),
          facts: [],
        })}
      >
        <FeedCard
          previewKey="LM-708"
          lead={<span>In progress</span>}
          title="A handle’s relative ceiling"
        />
      </FeedPreview>,
    );
    await userEvent.click(card('A handle’s relative ceiling'));
    expect(blocks()).toStrictEqual([]);
  });

  it('lists each update on one line: its time, then the timeline’s label, then its detail', async () => {
    await openRecord({ state: 'read', updates: UPDATES });
    const rows = within(
      within(panel()).getByRole('list', { name: 'Earlier updates' }),
    ).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      '9mStarted Main claude-code/abc',
      '22mNote Ruling: a new record.',
      '1dCreated',
    ]);
    const words = rows[0]?.querySelector('time')?.nextElementSibling;
    expect(words?.className.split(/\s+/)).toContain('truncate');
  });

  it('opens the rest of the description in place and closes it again', async () => {
    await openRecord({ about: ABOUT, state: 'read', updates: [] }, 'Why.');
    const more = within(panel()).getByRole('button', { name: 'Show the full description' });
    const rest = () => within(panel()).queryByText('Found by the blind auditor.');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    // The rest is not rendered until it opens, so a closed preview never parses it.
    expect(rest()).toBeNull();
    await userEvent.click(more);
    expect(more).toHaveAccessibleName('Show less');
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(rest()).toBeVisible();
    expect(more).toHaveFocus();
    await userEvent.click(more);
    expect(more).toHaveAccessibleName('Show the full description');
    expect(rest()).toBeNull();
  });

  it('keeps an opened description open when the task’s first note arrives', async () => {
    // A flag the test flips from outside the tree: the drawer is modal, so no control beside it can.
    const watchers = new Set<() => void>();
    let arrived = false;
    const watch = (watcher: () => void) => {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    };
    const addNote = () => {
      arrived = true;
      for (const watcher of watchers) {
        watcher();
      }
    };
    function Live() {
      const noted = useSyncExternalStore(watch, () => arrived);
      const record: PreviewRecord = {
        about: ABOUT,
        state: 'read',
        updates: UPDATES,
        ...(noted ? { note: { age: 'now', body: 'Kept.' } } : {}),
      };
      return (
        <FeedPreview preview={() => taskPreview(record)}>
          <FeedCard
            previewKey="LM-708"
            lead={<span>In progress</span>}
            title="A handle’s relative ceiling"
          />
        </FeedPreview>
      );
    }
    await renderFeed('desktop', <Live />);
    await userEvent.click(card('A handle’s relative ceiling'));
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Show the full description' }),
    );
    expect(blocks().slice(0, 2)).toStrictEqual(['preview-about', 'preview-updates']);
    // The note leads now, and About moves below the updates without remounting.
    act(() => {
      addNote();
    });
    expect(blocks().slice(0, 3)).toStrictEqual([
      'preview-note',
      'preview-updates',
      'preview-about',
    ]);
    expect(within(panel()).getByRole('button', { name: 'Show less' })).toBeVisible();
    expect(within(panel()).getByText('Found by the blind auditor.')).toBeVisible();
  });

  it('has no disclosure when the description has nothing more', async () => {
    await openRecord({ about: { opening }, state: 'read', updates: [] });
    expect(within(panel()).queryByRole('button', { name: /description/ })).toBeNull();
  });

  it('puts the disclosure in the tab order between Close and Open', async () => {
    await openRecord({ about: ABOUT, state: 'read', updates: [] });
    await userEvent.tab();
    expect(within(panel()).getByRole('button', { name: 'Close preview' })).toHaveFocus();
    await userEvent.tab();
    expect(
      within(panel()).getByRole('button', { name: 'Show the full description' }),
    ).toHaveFocus();
    await userEvent.tab();
    expect(within(panel()).getByRole('link', { name: 'Open LM-708' })).toHaveFocus();
  });

  it('while loading, shows the reason, a skeleton for the rest, and the footer', async () => {
    await openRecord({ state: 'loading' }, 'Blocked on you.');
    expect(blocks()).toStrictEqual(['preview-prose', 'preview-loading']);
    expect(within(panel()).getByRole('status')).toHaveTextContent('Loading this task’s details.');
    // A 10-tall label line, then three 14-tall text lines.
    const bars = [...within(panel()).getByRole('status').querySelectorAll('[aria-hidden]')];
    expect(bars.map((bar) => /\bh-[\d.]+\b/u.exec(bar.className)?.[0])).toStrictEqual([
      'h-2.5',
      'h-3.5',
      'h-3.5',
      'h-3.5',
    ]);
    // The Skeleton's line variant draws them; the panel sets no fill of its own (MMR-912).
    expect(bars.map((bar) => bar.getAttribute('data-variant'))).toStrictEqual([
      'line',
      'line',
      'line',
      'line',
    ]);
    expect(within(panel()).queryByRole('term')).toBeNull();
    expect(within(panel()).getByRole('link', { name: 'Open LM-708' })).toBeVisible();
    expect(within(panel()).getByRole('button', { name: 'Answer LM-708' })).toBeVisible();
  });

  it('when the read failed, says so, that Open still works, and reads again on Try again', async () => {
    const retry = vi.fn();
    await openRecord({ retry, state: 'failed' });
    expect(blocks()).toStrictEqual(['preview-failed']);
    const failed = within(panel()).getByText('This task’s details did not load.');
    expect(failed.className.split(/\s+/)).toContain('text-status-blocked-foreground');
    expect(within(panel()).getByText('Open still leads to its page.')).toBeVisible();
    expect(within(panel()).queryByRole('term')).toBeNull();
    await userEvent.tab();
    await userEvent.tab();
    const again = within(panel()).getByRole('button', { name: 'Try again' });
    expect(again).toHaveFocus();
    await userEvent.click(again);
    expect(retry).toHaveBeenCalledOnce();
    expect(within(panel()).getByRole('link', { name: 'Open LM-708' })).toBeVisible();
  });

  it('puts a failed read after the reason', async () => {
    await openRecord({ retry: vi.fn(), state: 'failed' }, 'Blocked on you.');
    expect(blocks()).toStrictEqual(['preview-prose', 'preview-failed']);
  });
});

describe('preview drawer: a relation', () => {
  it('hangs a wrapped title under its own first character, with the ID’s space kept for the reader', async () => {
    await renderFeed(
      'desktop',
      <FeedPreview
        preview={() => ({
          ...PREVIEWS['MMR-709'],
          facts: [{ label: 'Depends on', value: <PreviewRelation id="MMR-862" title="A run" /> }],
          id: 'MMR-709',
          lead: <span>In progress</span>,
          open: nodeLink('MMR-709'),
          title: 'Send an encrypted Web Push',
        })}
      >
        <FeedCard
          previewKey="MMR-709"
          lead={<span>In progress</span>}
          title="Send an encrypted Web Push"
        />
      </FeedPreview>,
    );
    await userEvent.click(card('Send an encrypted Web Push'));
    const relation = within(panel()).getByRole('definition').firstElementChild;
    expect(relation).toHaveTextContent('MMR-862 A run');
    expect(relation?.className.split(/\s+/)).toContain('flex');
    expect(relation?.lastElementChild?.className.split(/\s+/)).toContain('min-w-0');
  });
});
