import type { BriefView } from '@mimir/contract';

/** A brief holds at most this many pieces (ADR 0048). */
const MAX_PIECES = 4;

/**
 * The faults a transfer document's briefs can carry that the field schema
 * cannot state (ADR 0048, MMR-864): an id that disagrees with its project and
 * sequence, a duplicate, a project the document lacks, more than four pieces,
 * an action field set without its pair, and a read mark missing on a brief with
 * no pieces. Field types and the seven themes are the schema's. The length
 * bounds, ids in prose, and citations applied when the brief was saved and are
 * not rerun.
 */
export function briefFaults(document: {
  briefs: readonly BriefView[];
  projects: readonly { key: string }[];
}): { id: string; message: string }[] {
  const faults: { id: string; message: string }[] = [];
  const projects = new Set(document.projects.map((project) => project.key));
  const ids = new Set<string>();
  for (const brief of document.briefs) {
    const fail = (message: string): void => {
      faults.push({ id: brief.id, message });
    };
    if (ids.has(brief.id)) {
      fail('duplicate brief identity');
    }
    ids.add(brief.id);
    if (brief.id !== `${brief.project_key}-b${String(brief.seq)}`) {
      fail('identity disagrees with project or seq');
    }
    if (!projects.has(brief.project_key)) {
      fail(`references missing project ${brief.project_key}`);
    }
    if (brief.pieces.length > MAX_PIECES) {
      fail(`has ${String(brief.pieces.length)} pieces, more than ${String(MAX_PIECES)}`);
    }
    if (
      brief.pieces.some(
        (piece) => (piece.action_statement === null) !== (piece.action_prompt === null),
      )
    ) {
      fail('has a piece with one action field set and the other null');
    }
    if (brief.pieces.length === 0 && brief.read_at === null) {
      fail('has no pieces and no read mark');
    }
    if (brief.model.trim() === '') {
      fail('has a blank model');
    }
  }
  return faults;
}
