import { markdownExcess } from '@mimir/helpers';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** The parser the console renders with and the Markdown budget models (MMR-1029). */
const GFM = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

/**
 * Parse Markdown as the console does, or `undefined` for a text over the
 * Markdown budget (MMR-993), which would take the parser seconds. The budget
 * reads GFM, so every parse must too, or text the budget lets through could
 * nest deeper here (MMR-1029).
 */
export function parseGfm(markdown: string): ReturnType<typeof fromMarkdown> | undefined {
  return markdownExcess(markdown) === undefined ? fromMarkdown(markdown, GFM) : undefined;
}
