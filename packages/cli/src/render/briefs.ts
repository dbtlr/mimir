import type { BriefPiece, BriefView } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { hangingIndent } from './node';
import type { Presentation } from './presentation';

/** One piece: its title and theme, the prose, its action when it has one, and what it cites. */
function renderPiece(piece: BriefPiece, number: number): string[] {
  const lines = [
    `${String(number)}. ${piece.title} (${piece.theme})`,
    hangingIndent('   ', piece.brief),
  ];
  if (piece.action_statement !== null) {
    lines.push(hangingIndent('   action: ', piece.action_statement));
  }
  if (piece.action_prompt !== null) {
    lines.push(hangingIndent('   prompt: ', piece.action_prompt));
  }
  if (piece.related_records.length > 0) {
    lines.push(`   cites: ${piece.related_records.join(', ')}`);
  }
  return lines;
}

/** The full brief: its facts, one per line with instants in the caller's zone (ADR 0029), then its pieces. */
export function renderBrief(brief: BriefView, p: Presentation): string {
  const { pieces, ...fields } = brief;
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== null)
    .map(([key, value]) =>
      hangingIndent(
        `${key}: `,
        key.endsWith('_at') ? formatInstant(String(value), p.zone) : String(value),
      ),
    );
  if (pieces.length > 0) {
    lines.push('Pieces', ...pieces.flatMap((piece, index) => renderPiece(piece, index + 1)));
  }
  return lines.join('\n');
}
