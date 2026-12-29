import { markdownExcess } from '@mimir/helpers';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

import { diffWords } from './word-diff';
import type { DiffSpan, DiffWord } from './word-diff';

/*
 * Changed words, marked in a rule's rendered Markdown (DESIGN.md, Changed
 * words). The comparison reads both texts as parsed trees and marks the words
 * inside them, never the source, so a mark can no more break a list, a link,
 * or a code block than a highlighter can. A word whose formatting changed, such
 * as a link that now leads elsewhere, counts as changed.
 */

/** A mark on a run of words. `late` is a word edited after the check read the text. */
export type WordMark = 'added' | 'removed' | 'late';

/** The parts of an mdast tree this module reads and writes. */
type MdNode = {
  type: string;
  value?: string;
  depth?: number;
  url?: string;
  title?: string | null;
  alt?: string | null;
  lang?: string | null;
  identifier?: string;
  ordered?: boolean | null;
  start?: number | null;
  children?: MdNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
    hChildren?: MdElement[];
  };
};

/** The hast a node renders as, where mdast cannot say it. */
type MdElement =
  | { type: 'text'; value: string }
  | {
      type: 'element';
      tagName: string;
      properties: Record<string, unknown>;
      children: MdElement[];
    };

type Word = DiffWord & {
  /** The node whose value holds the word. */
  leaf: MdNode;
  /** Where the word sits in that value. */
  from: number;
  to: number;
  /** The leaf's ancestors, the root first. */
  path: readonly MdNode[];
  /** The paragraph, heading, cell, or code block that holds it. */
  block: MdNode;
};

/** The blocks whose words read as one line of prose. */
const BLOCKS = new Set(['paragraph', 'heading', 'tableCell', 'code', 'html']);
/** Blocks shown whole or not at all: half a table or half a snippet misleads. */
const WHOLE = new Set(['code', 'table']);
/** Inline nodes whose kind is part of a word. */
const INLINE = new Set(['strong', 'emphasis', 'delete', 'link']);
/** Leaves that are one word however long their text is. */
const ATOMS = new Set(['footnoteReference', 'image']);
const TEXTS = new Set(['text', 'inlineCode', 'code', 'html']);

/** A word as it reads; an image reads as its alternative text, and a footnote's number as it was written. */
const textOf = ({ from, leaf, to }: Word): string => {
  if (leaf.type === 'footnoteReference') {
    return `[^${leaf.identifier ?? ''}]`;
  }
  return ATOMS.has(leaf.type) ? (leaf.alt ?? '') : (leaf.value ?? '').slice(from, to);
};

export const SENTENCE_END = /[.!?:;…]["'”’)\]]*$/u;

const childrenOf = (node: MdNode): MdNode[] => node.children ?? [];

// `MdNode` is mdast's own nodes with every field optional, so each of them is one.
const parse = (text: string): MdNode =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as MdNode;

const RESOLVED: Partial<Record<string, string>> = {
  imageReference: 'image',
  linkReference: 'link',
};

/** Gives each reference link and image its address, which the other text may define otherwise. */
function resolveReferences(root: MdNode): void {
  const definitions = new Map<string | undefined, MdNode>();
  const walk = (node: MdNode, each: (node: MdNode) => void) => {
    each(node);
    for (const child of childrenOf(node)) {
      walk(child, each);
    }
  };
  walk(root, (node) => {
    // The first definition of a name is the one that holds.
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
  });
  walk(root, (node) => {
    const type = RESOLVED[node.type];
    const definition = definitions.get(node.identifier);
    if (type !== undefined && definition !== undefined) {
      Object.assign(node, { title: definition.title, type, url: definition.url });
    }
  });
}

/** Every word of a tree, in reading order. */
function wordsOf(root: MdNode): Word[] {
  resolveReferences(root);
  const words: Word[] = [];
  const visit = (node: MdNode, path: readonly MdNode[], block: MdNode, format: string) => {
    const inner = BLOCKS.has(node.type) ? node : block;
    if (ATOMS.has(node.type)) {
      const key = `${format}\u0000${node.type}\u0000${node.url ?? node.identifier ?? ''}\u0000${node.alt ?? ''}`;
      // A footnote's number closes the sentence it follows.
      const last = words.at(-1);
      const ends = node.type === 'footnoteReference' && last?.block === block && last.ends;
      if (ends) {
        last.ends = false;
      }
      words.push({ block, ends, from: 0, key, leaf: node, path, to: 0 });
      return;
    }
    let kind = format;
    if (INLINE.has(node.type) || node.type === 'inlineCode' || node.type === 'code') {
      kind = `${format}\u0000${node.type}${node.url ?? ''}`;
    } else if (node.type === 'heading') {
      kind = `heading${String(node.depth)}`;
    }
    if (TEXTS.has(node.type)) {
      for (const match of (node.value ?? '').matchAll(/\S+/gu)) {
        const [text] = match;
        words.push({
          block: inner,
          ends: SENTENCE_END.test(text),
          from: match.index,
          key: `${text}\u0000${kind}`,
          leaf: node,
          path,
          to: match.index + text.length,
        });
      }
      return;
    }
    for (const child of childrenOf(node)) {
      visit(child, [...path, node], inner, kind);
    }
  };
  visit(root, [], root, '');
  for (const [index, word] of words.entries()) {
    word.ends ||= words[index + 1]?.block !== word.block;
  }
  return words;
}

/** How one word is drawn. */
type Drawn = {
  mark?: WordMark | undefined;
  hidden?: boolean;
  /** Text put against the word when what stood there is cut: "… " or " …". */
  lead?: string | undefined;
  trail?: string | undefined;
  /** Nodes put before or after the word: the words removed at that place. */
  ahead?: MdNode[];
  behind?: MdNode[];
};

/** The words that open and close each mark for a screen reader. */
export type MarkSpeech = Record<WordMark, { start: string; end: string }>;

/** How each mark is announced around its words, since most screen readers do not announce `ins` and `del`. */
export const SPOKEN: MarkSpeech = {
  added: { end: 'end of added', start: 'added' },
  late: { end: 'end of edit', start: 'edited after the check' },
  removed: { end: 'end of removed', start: 'removed' },
};

const TAG: Record<WordMark, 'ins' | 'del'> = { added: 'ins', late: 'ins', removed: 'del' };

export type MarkClasses = Record<WordMark, string>;

const textNode = (value: string): MdNode => ({ type: 'text', value });
const textElement = (value: string): MdElement => ({ type: 'text', value });

const markProperties = (mark: WordMark, classes: MarkClasses) => ({
  className: classes[mark].split(' '),
  dataMark: mark,
});

/** Text only a screen reader gets, and only it: a copied passage leaves it out. */
const SPOKEN_PROPERTIES = { className: ['sr-only', 'select-none'] };

const spokenNode = (value: string): MdNode => ({
  children: [textNode(value)],
  data: { hName: 'span', hProperties: SPOKEN_PROPERTIES },
  type: 'spokenMark',
});

/** A node as the element it renders to, its line breaks and indentation kept. */
const asElement = (node: MdNode): MdElement =>
  node.children === undefined
    ? textElement(node.value ?? node.alt ?? '')
    : {
        children: node.children.map(asElement),
        properties: node.data?.hProperties ?? {},
        tagName: node.data?.hName ?? 'span',
        type: 'element',
      };

/** A stretch of one leaf's text under one mark, or none. */
type Piece = { text: string; mark: WordMark | undefined; opens: boolean; closes: boolean };

/** Redraws a tree's leaves from how each of their words is drawn. */
class Redraw {
  private readonly byLeaf = new Map<MdNode, number[]>();
  /** For a leaf of white space alone, the word after it. */
  private readonly next = new Map<MdNode, number>();
  /** The first and last word of each link. */
  private readonly linkEnds = new Map<MdNode, { first: number; last: number }>();
  private readonly words: readonly Word[];
  private readonly drawn: readonly Drawn[];
  private readonly classes: MarkClasses;
  private readonly spoken: MarkSpeech;

  constructor(
    root: MdNode,
    words: readonly Word[],
    drawn: readonly Drawn[],
    { classes, spoken = SPOKEN }: { classes: MarkClasses; spoken?: MarkSpeech | undefined },
  ) {
    this.words = words;
    this.drawn = drawn;
    this.classes = classes;
    this.spoken = spoken;
    for (const [index, word] of words.entries()) {
      const held = this.byLeaf.get(word.leaf);
      if (held === undefined) {
        this.byLeaf.set(word.leaf, [index]);
      } else {
        held.push(index);
      }
      const link = word.path.find((node) => node.type === 'link');
      if (link !== undefined) {
        const first = this.linkEnds.get(link)?.first ?? index;
        this.linkEnds.set(link, { first, last: index });
      }
    }
    this.placeSpaces(root, { word: 0 });
  }

  private placeSpaces(node: MdNode, seen: { word: number }): void {
    const held = this.byLeaf.get(node);
    if (held !== undefined) {
      seen.word = (held.at(-1) ?? 0) + 1;
    } else if (node.type === 'text') {
      this.next.set(node, seen.word);
    }
    for (const child of childrenOf(node)) {
      this.placeSpaces(child, seen);
    }
  }

  /** Whether two words that follow each other sit in one run under one mark. */
  private joined(left: number, right: number): boolean {
    const [a, b] = [this.drawn[left], this.drawn[right]];
    return (
      a?.mark !== undefined &&
      a.mark === b?.mark &&
      a.hidden !== true &&
      b.hidden !== true &&
      b.ahead === undefined &&
      a.behind === undefined &&
      this.words[left]?.block === this.words[right]?.block
    );
  }

  /** Whether the space between two words that follow each other still stands. */
  private spaced(left: number, right: number): boolean {
    const [a, b] = [this.drawn[left], this.drawn[right]];
    return (
      (a === undefined || (a.hidden !== true && a.trail === undefined)) &&
      (b === undefined || (b.hidden !== true && b.lead === undefined))
    );
  }

  /** A leaf's text as marked pieces, with the nodes to put between them. */
  private pieces(leaf: MdNode, held: readonly number[]): (Piece | MdNode[])[] {
    const value = leaf.value ?? '';
    const out: (Piece | MdNode[])[] = [];
    const add = (text: string, mark?: WordMark, edge?: { opens: boolean; closes: boolean }) => {
      const last = out.at(-1);
      if (last !== undefined && !Array.isArray(last) && last.mark === mark && !last.closes) {
        last.text += text;
        last.closes = edge?.closes ?? false;
      } else if (text !== '') {
        out.push({ closes: edge?.closes ?? false, mark, opens: edge?.opens ?? false, text });
      }
    };
    let cursor = 0;
    for (const index of held) {
      const word = this.words[index];
      const drawn = this.drawn[index] ?? {};
      if (word === undefined) {
        continue;
      }
      const joinsBack = this.joined(index - 1, index);
      const space = value.slice(cursor, word.from);
      if (this.spaced(index - 1, index)) {
        add(space, joinsBack ? drawn.mark : undefined);
      }
      cursor = word.to;
      if (drawn.hidden === true) {
        continue;
      }
      if (drawn.lead !== undefined) {
        add(drawn.lead);
      }
      if (drawn.ahead !== undefined) {
        out.push(drawn.ahead);
      }
      add(value.slice(word.from, word.to), drawn.mark, {
        closes: drawn.mark !== undefined && !this.joined(index, index + 1),
        opens: drawn.mark !== undefined && !joinsBack,
      });
      if (drawn.behind !== undefined) {
        out.push(drawn.behind);
      }
      if (drawn.trail !== undefined) {
        add(drawn.trail);
      }
    }
    const last = held.at(-1) ?? 0;
    if (this.spaced(last, last + 1)) {
      add(value.slice(cursor), this.joined(last, last + 1) ? this.drawn[last]?.mark : undefined);
    }
    return out;
  }

  /** Wraps what a piece draws in its mark, with the words that announce it. */
  private marked(piece: Piece, content: MdNode): MdNode {
    if (piece.mark === undefined) {
      return content;
    }
    const { start, end } = this.spoken[piece.mark];
    return {
      children: [
        ...(piece.opens ? [spokenNode(`${start} `)] : []),
        content,
        ...(piece.closes ? [spokenNode(` ${end}`)] : []),
      ],
      data: { hName: TAG[piece.mark], hProperties: markProperties(piece.mark, this.classes) },
      type: 'wordMark',
    };
  }

  /** A code block, drawn as the elements it renders to, so its spacing survives. */
  private codeBlock(leaf: MdNode, held: readonly number[]): MdNode {
    const inner = this.pieces(leaf, held)
      .flatMap((piece) => (Array.isArray(piece) ? piece : this.marked(piece, textNode(piece.text))))
      .map(asElement);
    const code: MdElement = {
      children: [...inner, textElement('\n')],
      properties: leaf.lang == null ? {} : { className: [`language-${leaf.lang}`] },
      tagName: 'code',
      type: 'element',
    };
    return { data: { hChildren: [code], hName: 'pre' }, type: 'markedCode' };
  }

  private leaf(leaf: MdNode, held: readonly number[]): MdNode[] {
    if (leaf.type === 'code') {
      return [this.codeBlock(leaf, held)];
    }
    if (ATOMS.has(leaf.type)) {
      const index = held[0] ?? 0;
      const drawn = this.drawn[index] ?? {};
      const piece = { closes: true, mark: drawn.mark, opens: true, text: '' };
      return [
        ...(drawn.lead === undefined ? [] : [textNode(drawn.lead)]),
        ...(drawn.ahead ?? []),
        this.marked(piece, leaf),
        ...(drawn.behind ?? []),
        ...(drawn.trail === undefined ? [] : [textNode(drawn.trail)]),
      ];
    }
    const inline = leaf.type === 'inlineCode';
    return this.pieces(leaf, held).flatMap((piece) => {
      if (Array.isArray(piece)) {
        return piece;
      }
      // Space and an ellipsis stand outside code, which never says them.
      const bare = piece.mark === undefined && (piece.text.trim() === '' || piece.text === ' …');
      return this.marked(
        piece,
        inline && !bare ? { type: 'inlineCode', value: piece.text } : textNode(piece.text),
      );
    });
  }

  /**
   * Takes what stands before a link's first word and after its last one out of
   * the link, so removed words never read as part of its label.
   */
  private besideLink(link: MdNode): { ahead: MdNode[]; behind: MdNode[] } {
    const ends = this.linkEnds.get(link);
    const first = ends === undefined ? undefined : this.drawn[ends.first];
    const last = ends === undefined ? undefined : this.drawn[ends.last];
    const out: { ahead: MdNode[]; behind: MdNode[] } = { ahead: [], behind: [] };
    // Emptied, not unset: the word still parts from its neighbor there.
    if (first?.ahead !== undefined && first.hidden !== true) {
      out.ahead = [...(first.lead === undefined ? [] : [textNode(first.lead)]), ...first.ahead];
      first.ahead = [];
      first.lead = first.lead === undefined ? undefined : '';
    }
    if (last?.behind !== undefined && last.hidden !== true) {
      out.behind = [...last.behind, ...(last.trail === undefined ? [] : [textNode(last.trail)])];
      last.behind = [];
      last.trail = last.trail === undefined ? undefined : '';
    }
    return out;
  }

  private isHidden(index: number): boolean {
    return this.drawn[index]?.hidden === true;
  }

  /** The node redrawn: itself with new children, several nodes, or none once all of it is cut. */
  redraw(node: MdNode): MdNode[] {
    const held = this.byLeaf.get(node);
    if (held !== undefined) {
      return held.every((index) => this.isHidden(index)) ? [] : this.leaf(node, held);
    }
    const next = this.next.get(node);
    if (next !== undefined) {
      return this.spaced(next - 1, next) ? [node] : [];
    }
    if (node.children === undefined || node.children.length === 0) {
      return [node];
    }
    const { ahead, behind } = this.besideLink(node);
    const start = node.type === 'list' && node.ordered === true ? (node.start ?? 1) : undefined;
    const children = node.children.flatMap((child, at) => {
      const drawn = this.redraw(child);
      if (start !== undefined) {
        // A cut list keeps each item's own number.
        for (const item of drawn) {
          item.data = {
            ...item.data,
            hProperties: { ...item.data?.hProperties, value: start + at },
          };
        }
      }
      return drawn;
    });
    if (children.length === 0) {
      return [];
    }
    node.children = children;
    return [...ahead, node, ...behind];
  }
}

/** The sentence around a word, and how far from it the quotation may start or end. */
const NEAR_WORDS = 12;
const CONTEXT_WORDS = 8;
/** Fewer unchanged words than this are quoted rather than cut. */
const SHORTEST_CUT = 6;

/** The words around the changes that a quotation keeps: to the ends of their sentences, or a few words of a long one. */
function quoted(words: readonly Word[], anchors: readonly number[]): boolean[] {
  const shown = words.map(() => false);
  const reach = (from: number, step: 1 | -1): number => {
    let at = from;
    for (let count = 0; count <= NEAR_WORDS; count += 1) {
      const next = at + step;
      const ended = step === 1 ? words[at]?.ends === true : words[next]?.ends !== false;
      if (ended || words[next] === undefined) {
        return at;
      }
      at = next;
    }
    return from + step * CONTEXT_WORDS;
  };
  for (const anchor of anchors) {
    shown.fill(true, Math.max(0, reach(anchor, -1)), reach(anchor, 1) + 1);
  }
  // A table or a code block that shows a word shows whole.
  const wholeOf = (word: Word | undefined) =>
    word === undefined ? undefined : [...word.path, word.leaf].find((node) => WHOLE.has(node.type));
  const whole = new Set(
    words.flatMap((word, index) => (shown[index] ? (wholeOf(word) ?? []) : [])),
  );
  for (const [index, word] of words.entries()) {
    const unit = wholeOf(word);
    shown[index] ||= unit !== undefined && whole.has(unit);
  }
  let from = 0;
  while (from < words.length) {
    let to = from;
    while (to < words.length && !shown[to]) {
      to += 1;
    }
    if (to - from < SHORTEST_CUT) {
      shown.fill(true, from, to);
    }
    from = Math.max(to, from) + 1;
  }
  return shown;
}

/** Cuts what a quotation leaves out, with "…" where it was. */
function cutTo(shown: readonly boolean[], words: readonly Word[], drawn: Drawn[]): void {
  const prose = (index: number) => {
    const word = words[index];
    return word !== undefined && ![...word.path, word.leaf].some((node) => WHOLE.has(node.type));
  };
  let from = 0;
  while (from < words.length) {
    if (shown[from]) {
      from += 1;
      continue;
    }
    let to = from;
    while (to < words.length && !shown[to]) {
      drawn[to] = { ...drawn[to], hidden: true };
      to += 1;
    }
    const left = drawn[from - 1];
    const right = drawn[to];
    const inBlock = words[from - 1]?.block === words[to]?.block;
    const headCut = words[to - 1]?.block === words[to]?.block;
    if (left !== undefined && prose(from - 1)) {
      left.trail = ' …';
    }
    if (right !== undefined && prose(to)) {
      if (inBlock) {
        right.lead = ' ';
      } else if (headCut || left === undefined || !prose(from - 1)) {
        right.lead = '… ';
      }
    }
    from = to;
  }
}

/** The words where the two texts part, as the drawn side sees them: its marked words, and the words beside a place the other side alone has words. */
function anchorsOf(spans: readonly DiffSpan[], side: 'before' | 'after', count: number): number[] {
  return spans.flatMap((span) => {
    if (span.kept) {
      return [];
    }
    const { from, to } = span[side];
    if (to > from) {
      return Array.from({ length: to - from }, (_, offset) => from + offset);
    }
    return [from - 1, from].filter((index) => index >= 0 && index < count);
  });
}

/** Words of the earlier text as inline nodes, with the formatting they had. */
function inlineCopy(words: readonly Word[]): MdNode[] {
  const out: MdNode[] = [];
  let from = 0;
  while (from < words.length) {
    const first = words[from];
    if (first === undefined) {
      break;
    }
    let to = from;
    while (words[to + 1]?.leaf === first.leaf) {
      to += 1;
    }
    const value = (first.leaf.value ?? '').slice(first.from, words[to]?.to);
    let node: MdNode = ATOMS.has(first.leaf.type)
      ? first.leaf
      : { type: first.leaf.type === 'inlineCode' ? 'inlineCode' : 'text', value };
    for (const wrapper of first.path.toReversed()) {
      if (INLINE.has(wrapper.type)) {
        node = { ...wrapper, children: [node] };
      }
    }
    if (from > 0) {
      out.push(textNode(' '));
    }
    out.push(node);
    from = to + 1;
  }
  return out;
}

/**
 * Makes the earlier text's links and images plain words, since they may be drawn
 * inside a link of the later one. One whose address went says it after them.
 */
function plainLinks(before: Word[], after: readonly Word[], spans: readonly DiffSpan[]): void {
  const linkOf = ({ leaf, path }: Word) =>
    [...path, leaf].find((node) => node.type === 'link' || node.type === 'image');
  const links = before.map(linkOf);
  for (const span of spans) {
    // The words that took their place, and the ones they stood between.
    const beside = after.slice(Math.max(0, span.after.from - 1), span.after.to + 1);
    for (let index = span.before.from; !span.kept && index < span.before.to; index += 1) {
      const word = before[index];
      const link = links[index];
      if (word === undefined || link === undefined) {
        continue;
      }
      const text = textOf(word);
      const url = link.url ?? '';
      const moved =
        beside.some((other) => textOf(other) === text && linkOf(other)?.url !== url) ||
        !beside.some((other) => linkOf(other)?.url === url);
      const said = links[index + 1] === link || !moved || text === url ? '' : ` (${url})`;
      const { leaf } = word;
      const image = ATOMS.has(leaf.type);
      const start = image ? 'Image: ' : (leaf.value ?? '').slice(0, word.from);
      leaf.value = `${start}${text}${said}${image ? '' : (leaf.value ?? '').slice(word.to)}`;
      leaf.type = image ? 'text' : leaf.type;
      word.to = start.length + text.length + said.length;
    }
  }
  for (const link of links) {
    if (link?.type === 'link') {
      link.type = 'plainLink';
      link.data = { hName: 'span' };
    }
  }
}

/** Puts a block of the earlier text where it stood in the later one. */
function placeBlock(
  root: MdNode,
  removed: { node: MdNode; parent: MdNode | undefined },
  beside: { word: Word | undefined; where: 'before' | 'after' },
  drawnBlock: readonly MdNode[],
): void {
  const { word, where } = beside;
  const path = word === undefined ? [] : [...word.path, word.leaf];
  // Beside a block of the same kind in the same kind of parent, a list item beside a list item.
  const at = path.findLastIndex(
    (node, index) =>
      node.type === removed.node.type && path[index - 1]?.type === removed.parent?.type,
  );
  const insert = (parent: MdNode, sibling: MdNode | undefined, nodes: readonly MdNode[]) => {
    const siblings = childrenOf(parent);
    const found = sibling === undefined ? -1 : siblings.indexOf(sibling);
    const index = found === -1 ? siblings.length : found + (where === 'after' ? 1 : 0);
    parent.children = siblings.toSpliced(index, 0, ...nodes);
  };
  const parent = path[at - 1];
  if (at > 0 && parent !== undefined) {
    insert(parent, path[at], drawnBlock);
    return;
  }
  const wrapped =
    removed.parent === undefined || ['root', 'footnoteDefinition'].includes(removed.parent.type)
      ? drawnBlock
      : [{ ...removed.parent, children: [...drawnBlock] }];
  insert(root, path[1], wrapped);
}

/** What parts a word from the one before it: 2 for a block, 1 for a line of a code block, 0 for neither. */
function breakBefore(words: readonly Word[], at: number): 0 | 1 | 2 {
  const [previous, word] = [words[at - 1], words[at]];
  if (previous === undefined || previous.block !== word?.block) {
    return 2;
  }
  const code = word.leaf.type === 'code' ? (word.leaf.value ?? '') : '';
  return code.slice(previous.to, word.from).includes('\n') ? 1 : 0;
}

/**
 * Shows the removed words in place within the later text: inline where their
 * paragraph lives on, and as a block of their own where all of it went.
 */
function weaveRemoved(
  root: MdNode,
  { before, after }: { before: Word[]; after: Word[] },
  { spans, drawn, earlier }: { spans: readonly DiffSpan[]; drawn: Drawn[]; earlier: MdNode },
  classes: MarkClasses,
): void {
  plainLinks(before, after, spans);
  const removed = new Set(
    spans.flatMap((span) => (span.kept ? [] : before.slice(span.before.from, span.before.to))),
  );
  // A number whose note is gone would lead nowhere, so it reads as it was written.
  const notes = new Set(
    after.flatMap(({ path }) =>
      path.flatMap((node) => (node.type === 'footnoteDefinition' ? [node.identifier] : [])),
    ),
  );
  for (const word of removed) {
    const { leaf } = word;
    if (leaf.type === 'footnoteReference' && !notes.has(leaf.identifier)) {
      leaf.value = textOf(word);
      leaf.type = 'text';
      word.to = leaf.value.length;
    }
  }
  const survivors = new Set<MdNode>(
    before.flatMap((word) => (removed.has(word) ? [] : [...word.path, word.leaf])),
  );
  const strike = new Redraw(
    earlier,
    before,
    before.map((word): Drawn => (removed.has(word) ? { mark: 'removed' } : {})),
    { classes },
  );
  for (const span of spans.toReversed()) {
    if (span.kept) {
      continue;
    }
    const gone = before.slice(span.before.from, span.before.to);
    const at = span.after.from;
    const opens = breakBefore(after, at);
    const adds = span.after.to > at;
    const ahead = at < after.length && opens === 2;
    const whole = new Map<MdNode, MdNode | undefined>();
    const blocks = gone.filter((word, index) => gone[index - 1]?.block !== word.block);
    for (const first of blocks.toReversed()) {
      const { block, path } = first;
      const words = gone.filter((word) => word.block === block);
      const ancestry = block === first.leaf ? [...path, block] : path;
      // A footnote's paragraphs go on their own: a second footnote of one name would hide the first.
      const highest = ancestry.findIndex(
        (node, index) => index > 0 && node.type !== 'footnoteDefinition' && !survivors.has(node),
      );
      const top = highest === -1 ? undefined : ancestry[highest];
      if (top !== undefined && ancestry.indexOf(block) >= highest && top.type !== 'tableCell') {
        whole.set(top, ancestry[highest - 1]);
        continue;
      }
      const from = before.indexOf(first);
      const gap = (index: number) =>
        textNode(!adds && breakBefore(before, index) === 1 ? '\n' : ' ');
      const copy: MdNode = {
        children: [spokenNode('removed '), ...inlineCopy(words), spokenNode(' end of removed')],
        data: { hName: 'del', hProperties: markProperties('removed', classes) },
        type: 'wordMark',
      };
      const target = drawn[at];
      const previous = drawn[at - 1];
      if (target !== undefined && (breakBefore(before, from) >= opens || previous === undefined)) {
        target.ahead = [copy, gap(from + words.length), ...(target.ahead ?? [])];
      } else if (previous !== undefined) {
        previous.behind = [gap(from), copy, ...(previous.behind ?? [])];
      }
    }
    // Each goes next to the same word, so the ones after it go in last to first, and the rest in order.
    const beside = ahead
      ? ({ where: 'before', word: after[at] } as const)
      : ({ where: 'after', word: after[at - 1] } as const);
    const lastFirst = [...whole];
    for (const [node, parent] of !ahead && beside.word !== undefined
      ? lastFirst
      : lastFirst.toReversed()) {
      placeBlock(root, { node, parent }, beside, strike.redraw(node));
    }
  }
}

export type WordMarkOptions = {
  /** The text to compare the rendered one with. */
  against: string;
  /**
   * What the rendered text is, and what it marks: `added` renders the later
   * text and marks what it gained, `removed` renders the earlier one and marks
   * what it lost, and `both` renders the later one with what went in place.
   */
  show: 'added' | 'removed' | 'both';
  /** The text the check read. Words of the later text that it did not hold take the `late` mark. */
  checked?: string | undefined;
  /** Quote only what changed, with "…" where unchanged words are left out. */
  cut?: boolean;
  classes: MarkClasses;
  /** How each mark is announced, where `late` means another thing than an edit after a check. */
  spoken?: MarkSpeech | undefined;
};

/** Marks the changed words of a parsed text in place. A text past the Markdown budget is never compared. */
export function markWords(root: MdNode, options: WordMarkOptions): void {
  const { against, checked, classes, cut = false, show } = options;
  if (
    markdownExcess(against) !== undefined ||
    (checked !== undefined && markdownExcess(checked) !== undefined)
  ) {
    return;
  }
  const own = wordsOf(root);
  const otherTree = parse(against);
  const other = wordsOf(otherTree);
  const side = show === 'removed' ? 'before' : 'after';
  const spans = show === 'removed' ? diffWords(own, other) : diffWords(other, own);
  const drawn = own.map((): Drawn => ({}));
  const mark = (range: { from: number; to: number }, as: WordMark) => {
    for (const word of drawn.slice(range.from, range.to)) {
      word.mark = as;
    }
  };
  for (const span of spans) {
    if (!span.kept) {
      mark(span[side], show === 'removed' ? 'removed' : 'added');
    }
  }
  const anchors = anchorsOf(spans, side, own.length);
  if (checked !== undefined && show !== 'removed') {
    const late = diffWords(wordsOf(parse(checked)), own);
    for (const span of late) {
      if (!span.kept) {
        mark(span.after, 'late');
      }
    }
    anchors.push(...anchorsOf(late, 'after', own.length));
  }
  if (cut && anchors.length > 0) {
    cutTo(quoted(own, anchors), own, drawn);
  }
  if (show === 'both') {
    // Inline removals are drawn with the leaves, so they are planned before the redraw, and the
    // blocks they stand beside must still be in the tree when they are placed.
    weaveRemoved(
      root,
      { after: own, before: other },
      { drawn, earlier: otherTree, spans },
      classes,
    );
  }
  new Redraw(root, own, drawn, { classes, spoken: options.spoken }).redraw(root);
}

/** The remark plugin over {@link markWords}, for the console's one Markdown renderer. */
export function remarkWordMarks(options: WordMarkOptions) {
  return (tree: MdNode): void => {
    markWords(tree, options);
  };
}

/** How many words a change adds and removes. Both are 0 when the texts read the same. */
export function wordingChange(before: string, after: string): { added: number; removed: number } {
  const spans = diffWords(wordsOf(parse(before)), wordsOf(parse(after)));
  let added = 0;
  let removed = 0;
  for (const span of spans) {
    if (!span.kept) {
      added += span.after.to - span.after.from;
      removed += span.before.to - span.before.from;
    }
  }
  return { added, removed };
}

/** The most words {@link changedPassage} quotes from each text. */
const PASSAGE_WORDS = 14;

/**
 * The first place two texts part, as plain words for a sentence that names it:
 * what each says from there to the end of its sentence. Undefined when the
 * texts read the same.
 */
export function changedPassage(
  before: string,
  after: string,
): { before: string; after: string } | undefined {
  const words = { after: wordsOf(parse(after)), before: wordsOf(parse(before)) };
  const span = diffWords(words.before, words.after).find((each) => !each.kept);
  if (span === undefined) {
    return undefined;
  }
  const passage = (side: 'before' | 'after'): string => {
    const { from, to } = span[side];
    const all = words[side];
    let end = Math.max(from, to - 1);
    while (end < all.length - 1 && all[end]?.ends === false) {
      end += 1;
    }
    const last = Math.min(end + 1, from + PASSAGE_WORDS);
    const text = all.slice(from, last).map(textOf).join(' ');
    return last <= end ? `${text} …` : text;
  };
  return { after: passage('after'), before: passage('before') };
}
