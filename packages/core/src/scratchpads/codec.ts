import type {
  AgendaItemState,
  ScratchpadAgendaItem,
  ScratchpadBody,
  ScratchpadJournalEntry,
} from '@mimir/contract';

import { parseGfm } from '../gfm';
import { isCanonicalInstant } from '../time';

const MARK: Record<AgendaItemState, string> = { done: 'x', open: ' ', superseded: '-' };

/** A block that runs to the end of the document until `end` closes it, and the line that does. */
const RAW_BLOCKS: { close: (start: string) => string; end: RegExp; start: RegExp }[] = [
  { close: () => '-->', end: /-->/, start: /^<!--/ },
  { close: () => '?>', end: /\?>/, start: /^<\?/ },
  { close: () => ']]>', end: /\]\]>/, start: /^<!\[CDATA\[/ },
  { close: () => '>', end: />/, start: /^<![a-z]/i },
  {
    close: (start) => `</${start.slice(1)}>`,
    end: /<\/(?:pre|script|style|textarea)>/i,
    start: /^<(?:pre|script|style|textarea)(?=[\s>]|$)/i,
  },
];

/**
 * What a stored Journal and Agenda must hold beyond their types. The store
 * checks a write with it and an import checks its document with it, so an
 * import refuses no Journal or Agenda the store takes.
 */
export function lintScratchpadValue(body: ScratchpadBody): string[] {
  return [
    ...body.journal.flatMap((entry, index) => journalFaults(entry, index + 1)),
    ...body.agenda.flatMap((item, index) => agendaFaults(item, index + 1)),
  ];
}

function journalFaults(entry: ScratchpadJournalEntry, position: number): string[] {
  const name = `journal entry ${String(position)}`;
  return [
    ...(entry.number === position ? [] : [`${name} is numbered ${String(entry.number)}`]),
    ...(isCanonicalInstant(entry.at) ? [] : [`${name} must carry a canonical instant`]),
    ...(entry.content.trim() === '' ? [`${name} is blank`] : []),
  ];
}

function agendaFaults(item: ScratchpadAgendaItem, position: number): string[] {
  const name = `agenda item ${String(position)}`;
  const superseded = item.state === 'superseded';
  return [
    ...(item.number === position ? [] : [`${name} is numbered ${String(item.number)}`]),
    ...(item.content.trim() === '' ? [`${name} is blank`] : []),
    ...(superseded && (item.reason ?? '').trim() === ''
      ? [`${name} requires a supersession reason`]
      : []),
    ...(!superseded && item.reason !== null
      ? [`${name} carries a reason outside superseded state`]
      : []),
  ];
}

/**
 * The Markdown a freeze keeps, written for a reader: nothing parses it back.
 * A block an entry or item leaves open never hides the sections after it.
 */
export function encodeScratchpadBody(body: ScratchpadBody): string {
  return renderBody(body, containedMarkdown, itemMarkdown);
}

function renderBody(
  body: ScratchpadBody,
  entryMarkdown: (content: string) => string,
  agendaMarkdown: (item: ScratchpadAgendaItem) => string,
): string {
  const journal = body.journal
    .map((entry) => `### ${entry.number} — ${entry.at}\n\n${entryMarkdown(entry.content)}`)
    .join('\n\n');
  const agenda = body.agenda.map(agendaMarkdown).join('\n');
  return `## Journal\n\n${journal}${journal === '' ? '' : '\n\n'}## Agenda\n\n${agenda}${agenda === '' ? '' : '\n'}`;
}

/** One agenda item, its later lines indented so they stay inside it. */
function itemMarkdown(item: ScratchpadAgendaItem): string {
  const marker = `${String(item.number)}. `;
  let text = containedMarkdown(`[${MARK[item.state]}] ${item.content}`);
  if (item.state === 'superseded') {
    // After several lines the reason takes its own paragraph, or it could join a code block.
    text += `${text.includes('\n') ? '\n\n' : ' '}— reason: ${item.reason ?? ''}`;
  }
  const indent = ' '.repeat(marker.length);
  return `${marker}${normalizeLineEndings(text).replaceAll(/\n(?=[^\n])/g, `\n${indent}`)}`;
}

/**
 * Text that leaves the sections after it in place: a top-level `##` or `###`
 * heading is escaped, and a code fence or raw HTML left open is closed. A `#`
 * or underlined heading is kept as written. Text over the Markdown budget is
 * kept whole, since the console shows an artifact holding it as plain text.
 */
function containedMarkdown(content: string): string {
  const text = escapeHeadings(normalizeLineEndings(content));
  // An escaped heading can change which list a later fence is in, so read the escaped text.
  const last = parseGfm(text)?.children.at(-1);
  if (last?.type !== 'code' && last?.type !== 'html') {
    return text;
  }
  const closing = closingLine(text.slice(last.position?.start.offset).replace(/^ {1,3}/, ''));
  return closing === undefined ? text : `${text}\n${closing}`;
}

function escapeHeadings(text: string): string {
  const lines = text.split('\n');
  for (const block of parseGfm(text)?.children ?? []) {
    const index = (block.position?.start.line ?? 0) - 1;
    if (block.type === 'heading') {
      lines[index] = (lines[index] ?? '').replace(/^( *)(#{2,3}(?!#))/, String.raw`$1\$2`);
    }
  }
  return lines.join('\n');
}

/** The line that closes a block's source when it is a fence or raw HTML left open. */
function closingLine(source: string): string | undefined {
  const fence = /^(?:`{3,}|~{3,})/.exec(source)?.[0];
  if (fence !== undefined) {
    const closed = new RegExp(String.raw`\n {0,3}${fence}${fence.charAt(0)}*[ \t]*\s*$`);
    return closed.test(source) ? undefined : fence;
  }
  for (const raw of RAW_BLOCKS) {
    const start = raw.start.exec(source)?.[0];
    if (start !== undefined) {
      return raw.end.test(source) ? undefined : raw.close(start);
    }
  }
  return undefined;
}

function normalizeLineEndings(text: string): string {
  return text.replaceAll(/\r\n?/g, '\n');
}

/** Only for matching an Artifact committed before the MMR-1150 formatting change. */
export function legacyScratchpadBody(body: ScratchpadBody): string {
  return renderBody(body, legacyEntry, (item) => {
    const reason = item.state === 'superseded' ? ` — reason: ${item.reason ?? ''}` : '';
    return `${item.number}. [${MARK[item.state]}] ${item.content}${reason}`;
  });
}

function legacyEntry(content: string): string {
  // This format escaped heading lines outside fences and left unclosed blocks alone.
  let fence: string | undefined;
  return content
    .split('\n')
    .map((line) => {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      const marker = match?.[1];
      const info = match?.[2] ?? '';
      if (fence !== undefined) {
        if (marker?.startsWith(fence) && /^[ \t]*$/.test(info)) {
          fence = undefined;
        }
        return line;
      }
      if (marker !== undefined && (marker.startsWith('~') || !info.includes('`'))) {
        fence = marker;
      }
      return line.replace(/^(\\*)(#{2,3} )/, String.raw`\$1$2`);
    })
    .join('\n');
}
