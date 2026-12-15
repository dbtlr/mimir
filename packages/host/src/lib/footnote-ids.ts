/**
 * Footnote ids local to one Markdown body (MMR-1008). A page can show several
 * bodies at once, such as a task preview's leading note above its
 * description, and each numbers its footnotes from 1. With one shared prefix,
 * both would render `fn-1` and `footnote-label`, so a reference, its "↑", or
 * its `aria-describedby` could name the other body's note. Each body takes
 * its own prefix instead: remark-rehype applies it to the notes and
 * references (`clobberPrefix`), and `rehypeFootnoteLabel` applies it to the
 * label, whose id remark-rehype leaves fixed.
 */

/** The parts of a hast tree the label pass reads. */
type HastNode = {
  type: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** The id remark-rehype gives every body's footnote label. */
const LABEL_ID = 'footnote-label';

/**
 * A body's id prefix from its React id, kept to characters a URL fragment and
 * an id selector take as written. `user-content-` marks the ids as authored
 * content, as remark-rehype's default does, so none can clobber a console id.
 */
export function footnoteIdPrefix(instanceId: string): string {
  return `user-content-${instanceId.replaceAll(/[^\w-]/g, '_')}-`;
}

/** Give the label and every IDREF that names it the body's prefix. */
function scopeLabel(node: HastNode, prefix: string): void {
  const properties = node.properties;
  if (properties !== undefined) {
    if (properties.id === LABEL_ID && properties.dataFootnoteLabel !== undefined) {
      properties.id = prefix + LABEL_ID;
    }
    const describedBy = properties.ariaDescribedBy;
    if (Array.isArray(describedBy)) {
      properties.ariaDescribedBy = describedBy.map((id: unknown) =>
        id === LABEL_ID ? prefix + LABEL_ID : id,
      );
    }
  }
  for (const child of node.children ?? []) {
    scopeLabel(child, prefix);
  }
}

/** The rehype plugin that gives a body's footnote label its own id. */
export function rehypeFootnoteLabel({ prefix }: { prefix: string }) {
  return (tree: HastNode): void => scopeLabel(tree, prefix);
}
