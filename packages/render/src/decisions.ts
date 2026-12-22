import type { DecisionView } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { byCaller, hangingIndent } from './node';
import { arrow } from './presentation';
import type { Presentation } from './presentation';

export type DecisionValue = { decision: DecisionView; presentation: Presentation };

/** A record field as text: instants in the caller's zone, lists joined. */
function fieldText(key: string, value: unknown, zone: string): string {
  if (key.endsWith('_at')) {
    return formatInstant(String(value), zone);
  }
  return Array.isArray(value) ? value.join(', ') : String(value);
}

/** The full decision and its append-only log, using the delivery record layout. */
export function renderDecision(decision: DecisionView, p: Presentation): string {
  const { history, options, option_details, ...fields } = decision;
  const lines = Object.entries(fields)
    .filter(([, v]) => v !== null)
    .map(([key, value]) => hangingIndent(`${key}: `, fieldText(key, value, p.zone)));
  lines.push(
    'Options',
    ...options.map((text, index) => {
      const prefix = `  ${String(index + 1)}. `;
      const option = hangingIndent(prefix, text);
      const detail = option_details[index];
      return detail == null
        ? option
        : `${option}\n${detail
            .split('\n')
            .map((line) => ' '.repeat(prefix.length + 2) + line)
            .join('\n')}`;
    }),
  );
  if (history.length) {
    lines.push(
      'History',
      ...history.map((h) => {
        const head = `${formatInstant(h.at, p.zone)} ${h.kind}: ${h.from_value ?? 'none'} ${arrow(p.plain)} ${h.to_value ?? 'none'}${h.task === null ? '' : ` ${h.task}`}${byCaller(h.caller)}`;
        return h.reason === null ? head : hangingIndent(`${head}: `, h.reason);
      }),
    );
  }
  return lines.join('\n');
}

/** Every decision of a listing, a blank line apart. */
export const renderDecisions = (decisions: readonly DecisionView[], p: Presentation): string =>
  decisions.length ? decisions.map((d) => renderDecision(d, p)).join('\n\n') : 'No decisions.';
