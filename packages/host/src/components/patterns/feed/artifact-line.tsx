import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { idsThatFit, LINE_NAMED, recordsTotal } from '../../../lib/artifacts';
import { cn } from '../../../lib/cn';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The line's records naming the first `named` of `ids`, then how many it hides ("+2"); the total at 0. */
function Records({ ids, named }: { ids: readonly string[]; named: number }) {
  if (named === 0) {
    return recordsTotal(ids.length);
  }
  const more = ids.length - named;
  return (
    <>
      On{' '}
      {ids.slice(0, named).map((id, i) => (
        <span key={id}>
          {i > 0 && ', '}
          <span className="font-mono">{id}</span>
        </span>
      ))}
      {more > 0 && ` +${String(more)}`}
    </>
  );
}

/**
 * An Artifact row's second line (DESIGN.md, Day fold; MMR-910, MMR-1011): the
 * kind as a word, then the records the artifact is on. Beside the whole kind
 * it names as many of the first three IDs as fit and counts only the ones it
 * hides ("On MMR-717 +4"). With no room for one ID it gives the total ("On 5
 * records") and the kind truncates, so a count never stands alone where it
 * reads as the number of records. Only a total wider than the whole line
 * truncates. The kind leaves the line when even its first character and
 * an ellipsis would be clipped.
 *
 * Every wording is laid out in a hidden ruler under the line, so the choice
 * reads widths that do not depend on it and settles in one pass; the ruler is
 * measured again whenever the line or a wording resizes (a window resize, a
 * text-size change, a web font swapping in), before that frame paints. Without layout (a DOM without
 * one) the line names all three.
 */
export function ArtifactLine({ kind, ids }: { kind?: string; ids: readonly string[] }) {
  const line = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const most = Math.min(LINE_NAMED, ids.length);
  const [fit, setFit] = useState({ crowded: false, named: most });
  const hasKind = kind !== undefined;
  useLayoutEffect(() => {
    const element = line.current;
    const measures = ruler.current;
    if (element === null || measures === null) {
      return undefined;
    }
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width === 0) {
        return;
      }
      // The ruler holds the kind, when there is one, the wordings naming one
      // ID up to `most`, then the total and the shortest readable kind.
      const widths = [...measures.children].map((child) => child.getBoundingClientRect().width);
      const first = hasKind ? 1 : 0;
      const kindWidth = hasKind ? (widths[0] ?? 0) : 0;
      const naming = widths.slice(first, first + most);
      const total = widths[first + most] ?? 0;
      const minimum = hasKind ? Math.min(kindWidth, widths[first + most + 1] ?? 0) : 0;
      const gap = hasKind ? Number.parseFloat(getComputedStyle(element).columnGap) || 0 : 0;
      const next = {
        crowded: total + gap + minimum > width,
        named: idsThatFit(naming, width - kindWidth - gap),
      };
      setFit((now) => (now.named === next.named && now.crowded === next.crowded ? now : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    // A resize commits its wording before the frame paints, so the records
    // never draw past the line for a frame.
    const observer = new ResizeObserver(() => {
      flushSync(measure);
    });
    observer.observe(element);
    for (const child of measures.children) {
      observer.observe(child);
    }
    return () => {
      observer.disconnect();
    };
  }, [hasKind, most]);
  const named = Math.min(fit.named, most);
  const crowded = fit.crowded && named === 0;
  return (
    <span ref={line} className="relative flex min-w-0 grow items-baseline gap-2">
      {hasKind && (
        // It gives way before the records do, taking the whole shortfall.
        // An unreadable sliver leaves the layout with its gap, but stays in the row's name.
        <span
          data-slot="artifact-kind"
          className={cn('min-w-0 truncate text-ink', crowded ? 'sr-only' : 'shrink-[1000]')}
        >
          {kind}
        </span>
      )}
      {ids.length > 0 && (
        <>
          {' '}
          <span
            data-slot="artifact-records"
            // The wording was picked to fit; only a total wider than the whole
            // line (a large text size on a narrow phone) truncates.
            className={cn(crowded ? 'min-w-0 truncate' : 'shrink-0')}
          >
            <Records ids={ids} named={named} />
          </span>
          {/* Clipped to no height, so its wider wordings never widen the page. */}
          <span
            ref={ruler}
            aria-hidden
            className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
          >
            {hasKind && <span className="block w-max">{kind}</span>}
            {Array.from({ length: most }, (_, i) => (
              <span key={i} className="block w-max">
                <Records ids={ids} named={i + 1} />
              </span>
            ))}
            <span className="block w-max">{recordsTotal(ids.length)}</span>
            {hasKind && (
              <span className="block w-max">{graphemes.segment(kind).containing(0)?.segment}…</span>
            )}
          </span>
        </>
      )}
    </span>
  );
}
