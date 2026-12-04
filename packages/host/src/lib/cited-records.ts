import type { ConsoleOutput } from '@mimir/contract';

/*
 * The records a brief's piece cites (ADR 0048), as the console's
 * `briefRecords` read resolves them for the margin citation list (ADR 0019,
 * MMR-868 refinement): a record's kind and title, or `missing` when no active
 * project holds it now (its project was archived after the brief was saved).
 */

/** A cited record as the read resolved it. */
export type CitedRecord = ConsoleOutput<'briefRecords'>[number];

/** The kinds a piece may cite. A bare project key and a brief are not citable. */
export type CitedKind = Extract<CitedRecord, { state: 'found' }>['kind'];

/** The type of record a kind names, in words, for a preview's lead. */
export function citedKindName(kind: CitedKind): string {
  switch (kind) {
    case 'task': {
      return 'Task';
    }
    case 'phase': {
      return 'Phase';
    }
    case 'initiative': {
      return 'Initiative';
    }
    case 'seed': {
      return 'Seed';
    }
    case 'artifact': {
      return 'Artifact';
    }
    case 'delivery': {
      return 'Delivery';
    }
    case 'decision': {
      return 'Decision';
    }
    default: {
      const unexpected: never = kind;
      return unexpected;
    }
  }
}
