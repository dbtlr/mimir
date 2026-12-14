import { StateMark, StateSegment } from '../components/ui/state-mark';
import { STATE_MARKS } from '../lib/state-marks';
import type { MarkFamily, MarkShape } from '../lib/state-marks';
import { Section } from './section';

/*
 * The state marks (ADR 0019, MMR-940 refinement; DESIGN.md, State marks) as
 * the grammar table: families down, shapes across, each cell the states the
 * one map places there, and each shape's member bar segment under it.
 */

const SHAPES: readonly { shape: MarkShape; name: string }[] = [
  { name: 'Ring: not started', shape: 'ring' },
  { name: 'Ring with centre: lined up', shape: 'centre' },
  { name: 'Half: moving', shape: 'half' },
  { name: 'Solid: arrived', shape: 'solid' },
  { name: 'Bars: held', shape: 'bars' },
  { name: 'Dash: dropped', shape: 'dash' },
  { name: 'Diamond: stops', shape: 'diamond' },
  { name: 'Outline diamond: warns', shape: 'diamond-outline' },
];

const FAMILIES: readonly { family: MarkFamily; name: string }[] = [
  { family: 'grey', name: 'Grey: not in play' },
  { family: 'blue', name: 'Blue: work ahead' },
  { family: 'amber', name: 'Amber: being done' },
  { family: 'green', name: 'Green: acceptance' },
  { family: 'red', name: 'Red: wrong' },
  { family: 'violet', name: 'Violet: needs you' },
];

/** Every state in the map, as `kind state` with its mark. */
const STATES = Object.entries(STATE_MARKS).flatMap(([kind, states]) =>
  Object.entries(states).map(([state, mark]) => ({ mark, name: `${kind} ${state}` })),
);

export function StateMarksKit() {
  return (
    <Section title="State marks">
      <div className="overflow-x-auto rounded-lg border border-line bg-well-850 p-4">
        <table className="w-full min-w-[720px] border-collapse text-left text-meta">
          <thead>
            <tr>
              <th className="pb-2 font-semibold text-ink-dim">Family</th>
              {SHAPES.map((s) => (
                <th key={s.shape} className="pb-2 pl-2 align-bottom font-semibold text-ink-dim">
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FAMILIES.map((f) => (
              <tr key={f.family} className="border-t border-line">
                <th className="py-2 pr-2 align-top font-semibold text-ink-bright">{f.name}</th>
                {SHAPES.map((s) => {
                  const placed = STATES.filter(
                    (x) => x.mark.family === f.family && x.mark.shape === s.shape,
                  );
                  return (
                    <td key={s.shape} className="py-2 pl-2 align-top text-ink">
                      {placed.length === 0 ? (
                        <span className="text-ink-dim">unused</span>
                      ) : (
                        <ul className="m-0 flex list-none flex-col gap-1 p-0">
                          {placed.map((x) => (
                            <li key={x.name} className="flex items-center gap-1.5">
                              <StateMark mark={x.mark} />
                              {x.name}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-t border-line">
              <th className="py-2 pr-2 align-top font-semibold text-ink-bright">Bar segment</th>
              {SHAPES.map((s) => (
                <td key={s.shape} className="py-2 pl-2">
                  <div className="flex h-2.5 w-16">
                    <StateSegment mark={{ family: 'green', shape: s.shape }} grow={1} />
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}
