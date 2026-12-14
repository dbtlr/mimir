import type { WireDoctorRecord } from '../api/doctor-facet';
import { copyText } from '../lib/clipboard';
import { STATE_MARKS } from '../lib/state-marks';
import { StateMark } from './ui/state-mark';

/**
 * One `mimir doctor` finding in the Record-health panel (MMR-185). Strictly
 * read-only: the ONLY affordance is Copy location (a row's `<table>/<key>`, or
 * a config warning's path) — the fix happens at the database or the file, never
 * here. The surface stays in the
 * in-progress (amber) family, never red: amber is the system reporting, not an
 * alarm.
 */

/** One evidence value as plain text — a list reads comma-joined, null as `none`. */
function evidenceText(value: unknown): string {
  if (value === null || value === undefined) {
    return 'none';
  }
  if (Array.isArray(value)) {
    return value.map(evidenceText).join(', ');
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

/** Copy the row locator — the one affordance. */
function CopyLocation({ locator }: { locator: string }) {
  const copy = () =>
    copyText(locator, {
      copied: `Copied ${locator}`,
      failed: `Couldn't copy ${locator} — select it from the finding above.`,
    });
  return (
    <button
      type="button"
      onClick={() => {
        void copy();
      }}
      className="shrink-0 rounded-md px-2.5 py-[3px] text-tag font-semibold text-accent-foreground inset-ring inset-ring-accent/25 transition-colors hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent"
    >
      Copy location
    </button>
  );
}

export function DoctorRecord({ record }: { record: WireDoctorRecord }) {
  const evidence = Object.entries(record.evidence);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <StateMark mark={STATE_MARKS.signal.warning} />
        <span className="rounded-full px-2 py-0.5 font-mono text-micro font-semibold text-ink-bright inset-ring inset-ring-line-bright">
          {record.cause}
        </span>
        <span className="min-w-0 truncate text-sm font-medium text-ink-bright">{record.id}</span>
        <span className="ml-auto shrink-0 font-mono text-tag text-ink-dim">{record.locator}</span>
        <CopyLocation locator={record.locator} />
      </div>
      <p className="text-tag text-ink-dim">{record.note}</p>
      {evidence.length > 0 && (
        <dl aria-label="Evidence" className="flex max-w-[420px] flex-col gap-1">
          {evidence.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3 text-tag">
              <dt className="text-ink-dim">{key}</dt>
              <dd className="text-right font-mono text-ink">{evidenceText(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
