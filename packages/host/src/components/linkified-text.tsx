import { cn } from '../lib/cn';
import { splitLinks } from '../lib/links';
import { STANDALONE_LINK_CLASS } from '../lib/standalone-link';

/**
 * The accent link look, in the surrounding text's own ink (mirrors
 * MarkdownBody's prose-a). A URL has nowhere to break, so it breaks anywhere
 * rather than widen the page past a phone.
 */
const LINK_CLASS =
  'wrap-anywhere underline decoration-accent-foreground/40 underline-offset-2 hover:decoration-accent-foreground';

/**
 * Plain text whose bare http(s) URLs are links that open in a new tab. For a
 * reason shown as its own text node; never inside a BrowserRow, whose stretched
 * link would nest the anchors. With `block`, the text is the whole of its
 * block, so a text that is only a URL is a standalone link and takes a phone's
 * 44 target; a URL inside a sentence stays inline either way.
 */
export function LinkifiedText({ children, block = false }: { children: string; block?: boolean }) {
  const segments = splitLinks(children);
  const standalone =
    block && segments.filter((segment) => segment.value.trim() !== '').length === 1;
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'url' ? (
          <a
            // Segments are positional and never reorder.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            href={segment.value}
            target="_blank"
            rel="noopener noreferrer"
            data-standalone={standalone || undefined}
            className={cn(LINK_CLASS, standalone && STANDALONE_LINK_CLASS)}
          >
            {segment.value}
          </a>
        ) : (
          segment.value
        ),
      )}
    </>
  );
}
