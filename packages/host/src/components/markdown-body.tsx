import { describeMarkdownExcess, markdownExcess } from '@mimir/helpers';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ComponentProps, MouseEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

import { cn } from '../lib/cn';
import { footnoteIdPrefix, rehypeFootnoteLabel } from '../lib/footnote-ids';
import { isExternalHref } from '../lib/links';
import { clampFit } from '../lib/markdown-clamp';
import type { ClampBox } from '../lib/markdown-clamp';
import { isPlainClick } from '../lib/plain-click';
import { STANDALONE_LINK_CLASS, rehypeStandaloneLinks } from '../lib/standalone-link';

/**
 * Two code treatments, one rule. Fenced blocks are machine ground: the dark well stays dark in
 * BOTH themes (the inversion marks the boundary between UI and record), so
 * they use the fixed machine tokens. Inline code is not a readout: it
 * is coloured monospace text in the dedicated `--color-code` token, so it
 * reads apart from links (accent) and from blocks.
 *
 * Inline code — no pill, no padding, no injected backticks. Its own group so
 * the treatment can be swapped without touching the blocks.
 */
const INLINE_CODE_PROSE = cn(
  'prose-code:font-mono prose-code:text-[max(12px,0.9em)] prose-code:font-normal prose-code:text-code',
  'prose-code:before:content-none prose-code:after:content-none',
  '[--tw-prose-code:var(--color-code)] [--tw-prose-invert-code:var(--color-code)]',
);

/**
 * Fenced code blocks — the same well; they scroll sideways rather than widen
 * the host (the 3-line preview clips them instead, see PREVIEW_COMPONENTS).
 */
const CODE_BLOCK_PROSE = cn(
  // The hairline keeps the well legible against the dark page.
  'prose-pre:border prose-pre:border-line-bright prose-pre:bg-machine prose-pre:text-machine-ink',
  // Inside a block the code sits on the pre's own ground.
  // The block's code keeps the machine ink, never the inline colour.
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-machine-ink [&_pre_code]:text-xs',
  '[--tw-prose-pre-code:var(--color-machine-ink)] [--tw-prose-invert-pre-code:var(--color-machine-ink)]',
  '[--tw-prose-pre-bg:var(--color-machine)] [--tw-prose-invert-pre-bg:var(--color-machine)]',
);

/**
 * Route every variable of the typography plugin's palette through the Meridian
 * tokens, in both its light and `invert` halves, so no element renders in the
 * plugin's default grays. (`kbd-shadows` is an RGB triplet the tokens cannot
 * fill; kbd drops that shadow for a token border instead — see BLOCK_PROSE.)
 */
const INK_PROSE = cn(
  '[--tw-prose-body:var(--color-ink)] [--tw-prose-invert-body:var(--color-ink)]',
  '[--tw-prose-headings:var(--color-ink-bright)] [--tw-prose-invert-headings:var(--color-ink-bright)]',
  '[--tw-prose-lead:var(--color-ink-dim)] [--tw-prose-invert-lead:var(--color-ink-dim)]',
  '[--tw-prose-bold:var(--color-ink-bright)] [--tw-prose-invert-bold:var(--color-ink-bright)]',
  '[--tw-prose-links:var(--color-accent-foreground)] [--tw-prose-invert-links:var(--color-accent-foreground)]',
  '[--tw-prose-counters:var(--color-ink-dim)] [--tw-prose-invert-counters:var(--color-ink-dim)]',
  '[--tw-prose-bullets:var(--color-ink-dim)] [--tw-prose-invert-bullets:var(--color-ink-dim)]',
  '[--tw-prose-hr:var(--color-line-bright)] [--tw-prose-invert-hr:var(--color-line-bright)]',
  '[--tw-prose-quotes:var(--color-ink-dim)] [--tw-prose-invert-quotes:var(--color-ink-dim)]',
  '[--tw-prose-quote-borders:var(--color-ink-faint)] [--tw-prose-invert-quote-borders:var(--color-ink-faint)]',
  '[--tw-prose-captions:var(--color-ink-dim)] [--tw-prose-invert-captions:var(--color-ink-dim)]',
  '[--tw-prose-kbd:var(--color-ink-bright)] [--tw-prose-invert-kbd:var(--color-ink-bright)]',
  '[--tw-prose-th-borders:var(--color-line-bright)] [--tw-prose-invert-th-borders:var(--color-line-bright)]',
  '[--tw-prose-td-borders:var(--color-line)] [--tw-prose-invert-td-borders:var(--color-line)]',
);

/**
 * Body headings sit in a modest ladder below the host's own title, sized in
 * `em` so they follow the text scale: h3 1.2em bold → h4 1.1em → h5 body size
 * → h6 a small dim label. At the default and body sizes the largest (~16px
 * and ~17px) stays under the record title. In a preview's lead (16px) an h3
 * sets ~19px and an h4 ~18px at every width, above the preview panel's 17px
 * title, since only a caller that passes `phoneHeadingSteps` holds them at
 * 16px below 768. Margins are em too, so a
 * heading's spacing tracks its size.
 */
const HEADING_PROSE = cn(
  '[&_:is(h3,h4,h5,h6)]:leading-snug [&_:is(h3,h4,h5,h6)]:mt-[1.5em] [&_:is(h3,h4,h5,h6)]:mb-[0.5em]',
  '[&_h3]:text-[1.2em] [&_h3]:font-bold [&_h3]:tracking-tight',
  '[&_h4]:text-[1.1em] [&_h4]:font-semibold',
  '[&_h5]:text-[1em] [&_h5]:font-semibold [&_h5]:text-ink-bright',
  '[&_h6]:text-[max(12px,0.8em)] [&_h6]:font-semibold [&_h6]:tracking-[0.1em] [&_h6]:text-ink-dim [&_h6]:uppercase',
  // A body that opens with a heading starts flush; the last block adds no tail.
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
);

/**
 * A reading surface's headings on a phone (MMR-815; DESIGN.md, Artifact
 * page), so none competes with the record title above them: a `#` or `##`
 * heading 16 / 24 600 and a `###` 15 / 22 600, the demoted h3, h4, and h5.
 * From 768 the ladder above holds.
 */
const PHONE_HEADING_STEPS = cn(
  // One selector per level: an `:is()` list ties with the ladder's `[&_h3]` and loses on order.
  'max-md:[&_h3]:text-base max-md:[&_h3]:leading-6 max-md:[&_h3]:font-semibold max-md:[&_h3]:tracking-normal',
  'max-md:[&_h4]:text-base max-md:[&_h4]:leading-6 max-md:[&_h4]:font-semibold',
  'max-md:[&_h5]:text-[0.9375rem] max-md:[&_h5]:leading-[1.375rem] max-md:[&_h5]:font-semibold',
);

/**
 * A preview's description in place of the ladder (DESIGN.md, Preview panel,
 * Description headings; MMR-943): past its first paragraph the text is 14 / 23
 * `ink`, so a lead's opening paragraph alone keeps 16 / 25, even under a
 * leading heading, and every heading level is that text at 600 with 20 above,
 * the first heading included, so none rivals the preview's 17 / 600 title. A
 * heading sits on the block it heads. Code blocks keep their own 12 / 20, as
 * on the Work tab.
 */
const PREVIEW_DESCRIPTION_PROSE = cn(
  '[&>:not(p:first-child,:is(h3,h4,h5,h6):first-child+p,pre)]:text-body',
  '[&>:not(p:first-child,:is(h3,h4,h5,h6):first-child+p,pre)]:text-ink',
  '[&_:is(h3,h4,h5,h6)]:text-body [&_:is(h3,h4,h5,h6)]:font-semibold [&_:is(h3,h4,h5,h6)]:text-ink',
  '[&_:is(h3,h4,h5,h6)]:tracking-normal [&_:is(h3,h4,h5,h6)]:normal-case',
  '[&_:is(h3,h4,h5,h6)]:mt-5 [&_:is(h3,h4,h5,h6)]:mb-1 [&_:is(h3,h4,h5,h6)+*]:mt-0',
  '[&>:first-child:not(:is(h3,h4,h5,h6))]:mt-0 [&>:last-child]:mb-0',
);

/**
 * GFM task-list boxes are read-only, and a browser greys a native disabled
 * checkbox past what `accent-color` or `opacity` can undo, so they are drawn
 * here: a hollow ink-dim box, filled with the action token (and its tick) when
 * checked. The tick is an inline SVG, so its colour is a literal pair — dark
 * ink on the dark theme's teal, white on the light theme's slate.
 */
const TASK_BOX_PROSE = cn(
  '[&_input[type=checkbox]]:mr-2 [&_input[type=checkbox]]:size-[1.05em] [&_input[type=checkbox]]:appearance-none',
  '[&_input[type=checkbox]]:rounded-[3px] [&_input[type=checkbox]]:border [&_input[type=checkbox]]:border-ink-dim',
  '[&_input[type=checkbox]]:bg-transparent [&_input[type=checkbox]]:bg-center [&_input[type=checkbox]]:bg-no-repeat',
  '[&_input[type=checkbox]]:align-[-0.2em]',
  '[&_input[type=checkbox]:checked]:border-action [&_input[type=checkbox]:checked]:bg-action',
  '[&_input[type=checkbox]:checked]:bg-[url(data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2016%2016%27%3E%3Cpath%20d=%27M3.5%208.5l3%203%206-6.5%27%20fill=%27none%27%20stroke=%27%2308222a%27%20stroke-width=%272%27%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27/%3E%3C/svg%3E)]',
  // Windows high-contrast mode drops author colours; hand the box back to the native control.
  'forced-colors:[&_input[type=checkbox]]:appearance-auto',
  'light:[&_input[type=checkbox]:checked]:bg-[url(data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2016%2016%27%3E%3Cpath%20d=%27M3.5%208.5l3%203%206-6.5%27%20fill=%27none%27%20stroke=%27%23ffffff%27%20stroke-width=%272%27%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27/%3E%3C/svg%3E)]',
);

/** Everything between the headings and the code: flow, lists, quotes, rules, tables, media. */
const BLOCK_PROSE = cn(
  'break-words',
  'prose-p:my-3 prose-em:italic',
  'prose-a:underline prose-a:decoration-accent-foreground/40 prose-a:underline-offset-2',
  'prose-a:hover:decoration-accent-foreground',
  'prose-ul:my-3 prose-ol:my-3 prose-li:my-1 [&_li>ul]:my-1 [&_li>ol]:my-1',
  // GFM task lists: no bullet, nested ones keep their indent, the box tracks the text.
  '[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-0',
  '[&_.contains-task-list_.contains-task-list]:pl-5',
  TASK_BOX_PROSE,
  // The plugin italicises quotes and injects curly quote marks; neither belongs here.
  'prose-blockquote:border-l-2 prose-blockquote:font-normal prose-blockquote:not-italic',
  '[&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none',
  'prose-hr:my-6',
  'prose-th:font-semibold prose-th:text-ink-bright',
  // The table fills the measure; the wrapper from BODY_COMPONENTS scrolls it.
  // prose-sm sets tables and kbd at 0.857em: a table takes the 13px meta size, and kbd keeps the 12px floor (MMR-718).
  'prose-table:my-0 prose-table:w-full prose-table:text-meta',
  // A footnote marker and a caption carry information too, so they keep the floor.
  '[&_sup]:text-[max(12px,0.75em)] prose-figcaption:text-[max(12px,0.857em)]',
  'prose-img:h-auto prose-img:max-w-full prose-img:rounded',
  'prose-kbd:text-[max(12px,0.857em)] prose-kbd:rounded prose-kbd:border prose-kbd:border-line-bright prose-kbd:shadow-none',
);

/**
 * GFM footnotes close the body as their own section, so the list never reads
 * as part of the last block above it: a `line` hairline 24 below that block,
 * then the "Footnotes" label 16 under it in the small heading's voice (13 / 20,
 * 600, `ink-dim`), and the notes 8 below the label (the list's 4 and its
 * first item's 4). A note followed to by its reference rests clear of a footer
 * below it (its scroll margin) and, taking focus, draws the console's ring.
 */
const FOOTNOTE_PROSE = cn(
  '[&_[data-footnotes]]:mt-6 [&_[data-footnotes]]:border-t [&_[data-footnotes]]:border-line [&_[data-footnotes]]:pt-4',
  '[&_[data-footnote-label]]:my-0 [&_[data-footnote-label]]:text-meta [&_[data-footnote-label]]:leading-5 [&_[data-footnote-label]]:font-semibold',
  '[&_[data-footnote-label]]:tracking-normal [&_[data-footnote-label]]:text-ink-dim',
  '[&_[data-footnotes]>ol]:mt-1',
  '[&_[data-footnotes]_li]:scroll-mb-10 [&_[data-footnotes]_li]:rounded [&_[data-footnotes]_li:focus-visible]:outline-2 [&_[data-footnotes]_li:focus-visible]:outline-offset-2 [&_[data-footnotes]_li:focus-visible]:outline-accent',
);

/**
 * Footnotes as remark-rehype builds them: the label shows (its default is
 * screen-reader only) and carries `data-footnote-label` for FOOTNOTE_PROSE,
 * and the back-reference is "↑" (U+2191), which Instrument Sans draws, rather
 * than the default "↩" (U+21A9): the console's fonts lack that one, so a
 * system draws it from a colour emoji font, even with VS15 asking for text.
 */
const REHYPE_OPTIONS = {
  // A footnote cited more than once keeps the default's superscript count on
  // its later back-references, so each names where it leads.
  footnoteBackContent: (_referenceIndex: number, rereferenceIndex: number) => [
    { type: 'text' as const, value: '\u2191' },
    ...(rereferenceIndex > 1
      ? [
          {
            children: [{ type: 'text' as const, value: String(rereferenceIndex) }],
            properties: {},
            tagName: 'sup',
            type: 'element' as const,
          },
        ]
      : []),
  ],
  footnoteLabelProperties: { dataFootnoteLabel: '' },
} as const;

/**
 * Bodies are user markdown: an unmapped `#`/`##` would render a literal h1/h2
 * that outranks the host surface's own h2 title in the heading outline. Body
 * headings are demoted to start below it (h1→h3, capped at h6), and
 * HEADING_PROSE sizes the demoted levels as a modest ladder.
 */
const BODY_HEADINGS = { h1: 'h3', h2: 'h4', h3: 'h5', h4: 'h6', h5: 'h6', h6: 'h6' } as const;

/** A wide table scrolls inside its wrapper while the table itself fills the measure. */
function ScrollingTable({ node: _node, ...props }: ComponentProps<'table'> & { node?: unknown }) {
  return (
    <div data-md="table" className="my-3 overflow-x-auto">
      <table {...props} />
    </div>
  );
}

/** The preview's table: clipped at the measure, so its wrapper is no scroller to focus. */
function ClippedTable({ node: _node, ...props }: ComponentProps<'table'> & { node?: unknown }) {
  return (
    <div data-md="table" className="my-3 overflow-hidden">
      <table {...props} />
    </div>
  );
}

/**
 * An image as a link to it: opening a record never fetches a remote URL, which
 * would hand the viewer's IP and read time to whoever wrote the image in.
 */
function ImageLink({ src, alt, tabIndex }: ComponentProps<'img'>) {
  const href = typeof src === 'string' ? src : undefined;
  const external = isExternalHref(href);
  return (
    <a
      href={href}
      tabIndex={tabIndex}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
    >
      Image: {alt || 'untitled'}
    </a>
  );
}

/**
 * Follows an in-document link (`#…`: a footnote reference, its ↑, a link to a
 * heading) in place: its target scrolls into view within the nearest scroller
 * and takes focus, and the browser's own jump, which moves through history
 * and so closes an open preview or drawer, never runs. The target is looked
 * up in the link's own body first, since a preview can show a description
 * the page under it shows too. A modified or middle click stays the
 * browser's, so it can open the link in a new tab.
 */
function followInPage(event: MouseEvent<HTMLAnchorElement>): void {
  const link = event.currentTarget;
  const href = link.getAttribute('href') ?? '';
  if (!href.startsWith('#') || event.defaultPrevented || !isPlainClick(event)) {
    return;
  }
  event.preventDefault();
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // A malformed escape names the target as written.
  }
  if (id === '') {
    return;
  }
  const selector = `#${CSS.escape(id)}`;
  const target =
    link.closest('article')?.querySelector<HTMLElement>(selector) ??
    link.ownerDocument.querySelector<HTMLElement>(selector);
  if (target === null) {
    return;
  }
  target.scrollIntoView({ block: 'nearest' });
  if (!target.matches('a[href], button, input, select, textarea, [tabindex]')) {
    // A footnote's item takes focus from script only, so the next Tab starts there.
    target.tabIndex = -1;
  }
  target.focus({ preventScroll: true });
}

/**
 * A link: an external http(s) one opens in a new tab so reading a record never
 * navigates away from the console; an in-document one scrolls to its target
 * in place (`followInPage`); relative and other-scheme links keep the
 * browser's default. A standalone one (`rehypeStandaloneLinks`) takes a
 * phone's 44 target.
 */
function MarkdownLink({
  node: _node,
  children,
  className,
  href,
  onClick,
  ...props
}: ComponentProps<'a'> & { node?: unknown; 'data-standalone'?: boolean }) {
  const external = isExternalHref(href);
  return (
    <a
      {...props}
      className={cn(className, props['data-standalone'] === true && STANDALONE_LINK_CLASS)}
      href={href}
      target={external ? '_blank' : props.target}
      rel={external ? 'noopener noreferrer' : props.rel}
      onClick={(event) => {
        onClick?.(event);
        followInPage(event);
      }}
    >
      {children}
    </a>
  );
}

const BODY_COMPONENTS = {
  ...BODY_HEADINGS,
  a: MarkdownLink,
  img: ImageLink,
  table: ScrollingTable,
};
const DOCUMENT_COMPONENTS = { ...BODY_HEADINGS, a: MarkdownLink, table: ScrollingTable };

/**
 * The 3-line preview has no expander, so a link it clips would still take
 * focus and scroll it; its links stay out of the tab order, and the whole
 * text lives where the preview points (a task's Timeline). A sideways
 * scroller is focusable too, so its code blocks (PREVIEW_CODE_PROSE) and
 * tables clip rather than scroll.
 */
const PREVIEW_COMPONENTS = {
  ...BODY_COMPONENTS,
  a: (props: ComponentProps<typeof MarkdownLink>) => <MarkdownLink {...props} tabIndex={-1} />,
  img: (props: ComponentProps<'img'>) => <ImageLink {...props} tabIndex={-1} />,
  table: ClippedTable,
};

type RemarkPlugins = NonNullable<ComponentProps<typeof ReactMarkdown>['remarkPlugins']>;
type RehypePlugins = NonNullable<ComponentProps<typeof ReactMarkdown>['rehypePlugins']>;

/**
 * Rehype passes over every body: standalone links take a phone's 44 target,
 * and the footnote label takes the body's own id (`rehypeFootnoteLabel`).
 */
function rehypePlugins(prefix: string): RehypePlugins {
  return [rehypeStandaloneLinks, [rehypeFootnoteLabel, { prefix }]];
}

const NO_PLUGINS: RemarkPlugins = [];

/** How a fenced block meets a line too wide for it: the body scrolls it, the preview clips it. */
const BODY_CODE_PROSE = 'prose-pre:overflow-x-auto';
const PREVIEW_CODE_PROSE = 'prose-pre:overflow-hidden';

/**
 * The text scales a host can ask for. `default` is the reading scale;
 * `body` is `text-body`, 14 / 23 at every width, for the task page's prose
 * (its description, a state banner's, a timeline note's); `lead` is a
 * preview's lead, 16 / 25 in `ink-bright` (DESIGN.md, Preview panel);
 * `reading` is Reading prose, 16 / 25 in `ink`, for a record read beside its
 * margin (an artifact from 1024, MMR-979), on the margin grid's 600 measure;
 * a wide table takes its content's width, each cell up to 320, and scrolls.
 */
export type MarkdownSize = 'default' | 'body' | 'lead' | 'reading';

const SIZE_PROSE: Record<MarkdownSize, string> = {
  // A paragraph's last line never holds a single word (DESIGN.md).
  body: 'text-body leading-[1.4375rem] text-pretty',
  default: 'text-[0.84375rem] leading-[1.75] max-md:text-sm',
  lead: 'text-base leading-[1.5625rem] text-pretty',
  // A wide table scrolls in its wrapper rather than crush its columns to a
  // word a line on the reading measure (440 at 1024): it fills the measure at
  // least and otherwise takes its content's width, a cell wrapping past 320.
  reading:
    'text-base leading-[1.5625rem] text-pretty [&_table]:w-max [&_table]:min-w-full [&_:is(td,th)]:max-w-80',
};

/** The lead's prose in `ink-bright`, set after INK_PROSE so it wins. */
const LEAD_INK =
  '[--tw-prose-body:var(--color-ink-bright)] [--tw-prose-invert-body:var(--color-ink-bright)]';

/**
 * Height clamps in line units: `lh` resolves against the article's own
 * line-height, and block children (code, tables) clamp too, which
 * `-webkit-line-clamp` cannot do. Where layout reports line boxes, the clamp
 * moves to the bottom of its last whole line (`--clamp-height`), so block
 * margins never leave a line cut in half (MMR-728), and a body shows whole
 * when its text has no more lines than the clamp and nothing else reaches
 * below them (`clampFit`). The 12-line fold fades
 * that last line only, and only once the content really overflows, so a
 * short body is never dimmed; the 3-line preview ends on whole lines with no
 * fade.
 */
const CLAMP_FADE =
  'data-[overflowing]:[mask-image:linear-gradient(to_bottom,black_calc(100%_-_1lh),transparent)]';
const CLAMP_PROSE: Record<MarkdownClamp, string> = {
  12: cn('max-h-[var(--clamp-height,12lh)] overflow-hidden', CLAMP_FADE),
  3: 'max-h-[var(--clamp-height,3lh)] overflow-hidden',
};

/** What a clamped body measured: whether it overflows, and its rendered line count. */
export type ClampMeasure = { overflowing: boolean; lines: number };

export type MarkdownClamp = 3 | 12;

/**
 * The measured clamp as the `--clamp-height` the clamp class reads: a height,
 * or `none` for a text that fits; undefined leaves its `lh` fallback.
 */
function clampStyle(height: number | 'none' | undefined): CSSProperties | undefined {
  if (height === undefined) {
    return undefined;
  }
  const style: CSSProperties & Record<'--clamp-height', string> = {
    '--clamp-height': height === 'none' ? 'none' : `${String(height)}px`,
  };
  return style;
}

/**
 * The distance from `el`'s top to the bottom of each rendered line of its
 * text, in order, read from the text's boxes and `lineHeight`; undefined where
 * layout reports none (jsdom).
 */
function lineBottoms(el: HTMLElement, lineHeight: number): number[] | undefined {
  const range = el.ownerDocument.createRange();
  // jsdom lays nothing out, and its ranges have no client rects to read.
  if (typeof range.getClientRects !== 'function') {
    return undefined;
  }
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const boxes: { top: number; bottom: number }[] = [];
  // Each standalone link's lowest text box, which its padded target extends.
  const lastOfLink = new Map<Element, { top: number; bottom: number }>();
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    // The whitespace between blocks lays out as no line, but still reports a box.
    if (text.textContent?.trim() === '') {
      continue;
    }
    const link = text.parentElement?.closest('a[data-standalone]') ?? null;
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) {
      if (rect.height > 0 && rect.width > 0) {
        // A text box is its glyphs' height; the line box adds half the leading below.
        const box = {
          bottom: rect.bottom + Math.max(0, lineHeight - rect.height) / 2,
          top: rect.top,
        };
        boxes.push(box);
        const last = link === null ? undefined : lastOfLink.get(link);
        if (link !== null && (last === undefined || box.bottom >= last.bottom)) {
          lastOfLink.set(link, box);
        }
      }
    }
  }
  // A phone pads a standalone link to its 44 target, so its last line ends at the link's bottom.
  for (const [link, box] of lastOfLink) {
    box.bottom = Math.max(box.bottom, link.getBoundingClientRect().bottom);
  }
  boxes.sort((a, b) => a.top - b.top);
  // A box that starts above the current line's bottom shares its line (a code span, a link).
  const bottoms: number[] = [];
  let lineBottom: number | undefined;
  for (const box of boxes) {
    if (lineBottom !== undefined && box.top < lineBottom - 1) {
      lineBottom = Math.max(lineBottom, box.bottom);
      bottoms[bottoms.length - 1] = lineBottom;
    } else {
      lineBottom = box.bottom;
      bottoms.push(lineBottom);
    }
  }
  const top = el.getBoundingClientRect().top;
  return bottoms.map((bottom) => bottom - top);
}

/** The blocks a body draws without text, which the clamp counts as the lines they cover. */
const NON_TEXT_BLOCKS = 'hr, img, video, iframe, svg, canvas';

/** Each non-text block's box, from `el`'s top. */
function nonTextBlocks(el: HTMLElement): ClampBox[] {
  const top = el.getBoundingClientRect().top;
  return [...el.querySelectorAll(NON_TEXT_BLOCKS)].map((block) => {
    const rect = block.getBoundingClientRect();
    return { bottom: rect.bottom - top, top: rect.top - top };
  });
}

/**
 * The distance from `el`'s top to the bottom of its lowest element box. Border
 * boxes leave out margins, so trailing block spacing is not content.
 */
function contentBottom(el: HTMLElement): number {
  const top = el.getBoundingClientRect().top;
  let bottom = top;
  for (const child of el.querySelectorAll('*')) {
    bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
  }
  return bottom - top;
}

/**
 * The console's one markdown renderer — user prose on the Meridian prose
 * scale, with a heading ladder under the host's title, every element on Meridian
 * tokens, and machine-ground code. Shared by every
 * surface that shows authored text (the artifact reader, the direction dialog,
 * node descriptions, notes, and seed bodies) so a record reads the same
 * wherever it is opened. `className` carries the host's measure (the reader
 * pins 620px), never a new palette; `size` picks the text scale.
 *
 * `clamp` limits the rendered height to that many whole lines (the 12-line
 * fold fading its last line when the content overflows), and reports the measure through
 * `onClampMeasure` (stable callback expected) so the host can offer an expander.
 * Omit `clamp` to show the whole body. `data-clamped` marks the clamped state
 * with its line count. The 3-line preview keeps its links out of the tab order.
 *
 * `breaks` keeps single newlines as line breaks. Comment-like fields
 * (descriptions, notes, seed bodies) pass it so authored line breaks survive,
 * the way GitHub renders comments; documents (artifacts, direction) leave it
 * off and follow standard markdown, where a single newline joins the line.
 *
 * `images` loads markdown images. Without it an image renders as a link to its
 * URL, so a body written by an agent cannot make the console fetch a remote
 * address; only the artifact page's reader opts in.
 *
 * `phoneHeadingSteps` sets the headings in PHONE_HEADING_STEPS below 768, for
 * the artifact page's reader; every other body keeps the ladder at every width.
 *
 * `previewDescription` sets a description as the preview panel and the desktop
 * inspectors show it (PREVIEW_DESCRIPTION_PROSE), with no ladder; the record
 * pages keep the ladder.
 *
 * `remarkPlugins` run after the console's own, for a surface that draws on the
 * parsed text (a rule's changed words, `MarkedWording`).
 *
 * A text over the Markdown budget (MMR-993), which writes now refuse but an
 * earlier build stored or a draft may hold, is never parsed: its source shows
 * whole as plain text, its line breaks kept, under a line saying why.
 */
export function MarkdownBody({
  children,
  className,
  size = 'default',
  breaks = false,
  images = false,
  phoneHeadingSteps = false,
  previewDescription = false,
  clamp,
  onClampMeasure,
  remarkPlugins = NO_PLUGINS,
}: {
  children: string;
  className?: string;
  size?: MarkdownSize;
  breaks?: boolean;
  images?: boolean;
  phoneHeadingSteps?: boolean;
  previewDescription?: boolean;
  clamp?: MarkdownClamp;
  onClampMeasure?: (measure: ClampMeasure) => void;
  remarkPlugins?: RemarkPlugins;
}) {
  const ref = useRef<HTMLElement>(null);
  // Each body anchors its own footnotes, so two on one page never share an id (MMR-1008).
  const footnotePrefix = footnoteIdPrefix(useId());
  const remarkRehypeOptions = useMemo(
    () => ({ ...REHYPE_OPTIONS, clobberPrefix: footnotePrefix }),
    [footnotePrefix],
  );
  const rehype = useMemo(() => rehypePlugins(footnotePrefix), [footnotePrefix]);
  const excess = useMemo(() => markdownExcess(children), [children]);
  const bodyComponents = clamp === 3 ? PREVIEW_COMPONENTS : BODY_COMPONENTS;
  const [overflowing, setOverflowing] = useState(false);
  const [clampHeight, setClampHeight] = useState<number | 'none' | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (clamp === undefined || el === null) {
      return undefined;
    }
    const measure = (): void => {
      const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight);
      const bottoms = lineBottoms(el, lineHeight);
      // Where layout reports lines, the text and every box below it decide the
      // fold, so block margins alone never do. Otherwise, measured while
      // clamped: scrollHeight is the full content, clientHeight the clamp.
      const fit =
        bottoms === undefined
          ? undefined
          : clampFit({
              blocks: nonTextBlocks(el),
              bottoms,
              clamp,
              contentHeight: contentBottom(el),
              lineHeight,
            });
      const over = fit?.overflowing ?? el.scrollHeight > el.clientHeight + 1;
      setOverflowing(over);
      setClampHeight(fit?.height);
      // Text lines where layout reports them, so block margins count as none.
      const estimate = lineHeight > 0 ? Math.ceil(el.scrollHeight / lineHeight) : 0;
      onClampMeasure?.({ lines: bottoms?.length ?? estimate, overflowing: over });
    };
    measure();
    // A width change rewraps the text, so the overflow verdict can flip on resize.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
    // The effect measures the DOM `children` renders, so a new text must re-measure.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [children, clamp, onClampMeasure]);
  return (
    <article
      ref={ref}
      data-clamped={clamp}
      data-overflowing={clamp !== undefined && overflowing ? 'true' : undefined}
      className={cn(
        'prose prose-sm dark:prose-invert',
        previewDescription ? PREVIEW_DESCRIPTION_PROSE : HEADING_PROSE,
        phoneHeadingSteps && PHONE_HEADING_STEPS,
        BLOCK_PROSE,
        FOOTNOTE_PROSE,
        SIZE_PROSE[size],
        INK_PROSE,
        size === 'lead' && LEAD_INK,
        INLINE_CODE_PROSE,
        CODE_BLOCK_PROSE,
        clamp === 3 ? PREVIEW_CODE_PROSE : BODY_CODE_PROSE,
        clamp !== undefined && CLAMP_PROSE[clamp],
        className,
      )}
      style={clamp === undefined ? undefined : clampStyle(clampHeight)}
    >
      {excess === undefined ? (
        <ReactMarkdown
          remarkPlugins={[remarkGfm, ...(breaks ? [remarkBreaks] : []), ...remarkPlugins]}
          remarkRehypeOptions={remarkRehypeOptions}
          rehypePlugins={rehype}
          components={images ? DOCUMENT_COMPONENTS : bodyComponents}
        >
          {children}
        </ReactMarkdown>
      ) : (
        <>
          <p className="text-meta text-ink-dim">
            Shown as plain text: it {describeMarkdownExcess(excess)}.
          </p>
          <p className="whitespace-pre-wrap break-words">{children}</p>
        </>
      )}
    </article>
  );
}
