/** The text of an outline, filed or previewed: its tree, with each entry's name beside its id. */
import type { OutlineView } from '@mimir/contract';

import { countLine, okLine, oneLine } from './presentation';
import type { Presentation } from './presentation';

/** `name = ID`; a preview's entry has only its name, and an existing record only its id. */
const labelOf = ({ id, name }: { id: string | null; name: string | null }): string =>
  [name, id].filter((part) => part !== null).join(' = ');

/** The outline in the order given, with a phase's entries under it. */
export function renderOutline(outline: OutlineView, p: Presentation): string {
  const { entries, parent, preview } = outline;
  const under = `under ${parent.type} ${parent.id} · ${oneLine(parent.title)}`;
  const count = countLine(entries.length, 'record');
  const out = [
    preview
      ? `preview: ${count} would be filed ${under}; nothing was written`
      : okLine(p, `filed ${count} ${under}`),
  ];
  const show = (phase: string | null, indent: string): void => {
    for (const entry of entries.filter((candidate) => candidate.parent === phase)) {
      out.push(`${indent}${labelOf(entry)} · ${entry.type} · ${oneLine(entry.title)}`);
      for (const prereq of entry.dependsOn) {
        out.push(`${indent}  depends on ${labelOf(prereq)} · ${oneLine(prereq.title)}`);
      }
      if (entry.type === 'phase') {
        show(entry.name, `${indent}  `);
      }
    }
  };
  show(null, '  ');
  return out.join('\n');
}
