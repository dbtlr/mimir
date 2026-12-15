/**
 * A standalone link in rendered prose: one that is the whole of its paragraph,
 * list item, table cell, or reason, so it is not inline and a phone gives it
 * the 44 × 44 target (DESIGN.md, Sizes; MMR-1007). Its box grows by padding
 * around its own line, so the target is the link itself, and the block holding
 * it grows with it rather than letting it overlap a neighbour's. A long one
 * wraps inside its box. It lays out as a block at its own width, not an
 * inline block, so a list marker or a table row's baseline sits on its first
 * line, not its last. From 768 it keeps its text box.
 */
export const STANDALONE_LINK_CLASS =
  'max-md:block max-md:w-fit max-md:min-w-11 max-md:py-[max(0px,calc((44px-1lh)/2))] max-md:wrap-anywhere';

/** The parts of a hast tree the standalone pass reads. */
type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** The blocks whose whole may be one link. */
const LINK_BLOCKS = new Set(['p', 'li', 'td', 'th']);
/** Emphasis that wraps a link without making it part of a sentence. */
const PASS_THROUGH = new Set(['strong', 'em', 'del']);

/** The children that draw something: whitespace between tags draws nothing. */
const drawn = (node: HastNode): HastNode[] =>
  (node.children ?? []).filter((child) => !(child.type === 'text' && child.value?.trim() === ''));

/** The lists a tight list item holds under its own words. */
const NESTED_LISTS = new Set(['ul', 'ol']);

/**
 * The one link a block's children amount to, through emphasis that wraps only
 * it; else none. A list item's nested lists are not its words, so a tight item
 * that is one link over a sub-list still is that link.
 */
function soleLink(block: HastNode): HastNode | undefined {
  const words =
    block.tagName === 'li'
      ? drawn(block).filter((child) => !NESTED_LISTS.has(child.tagName ?? ''))
      : drawn(block);
  const [only, ...rest] = words;
  if (only === undefined || rest.length > 0 || only.type !== 'element') {
    return undefined;
  }
  if (only.tagName === 'a') {
    return only;
  }
  // A loose list's item holds its words in a paragraph, which the walk reaches itself.
  return PASS_THROUGH.has(only.tagName ?? '') ? soleLink(only) : undefined;
}

/** Mark every standalone link in a hast tree with `data-standalone`. */
function markStandaloneLinks(node: HastNode): void {
  if (node.type === 'element' && LINK_BLOCKS.has(node.tagName ?? '')) {
    const link = soleLink(node);
    if (link !== undefined) {
      link.properties = { ...link.properties, dataStandalone: true };
    }
  }
  for (const child of node.children ?? []) {
    markStandaloneLinks(child);
  }
}

/** The rehype plugin that marks a Markdown body's standalone links. */
export function rehypeStandaloneLinks() {
  return (tree: HastNode): void => markStandaloneLinks(tree);
}
