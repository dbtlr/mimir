import type { Scratchpad } from '@mimir/contract';

import type { ArtifactRecord } from '../artifacts/store';
import { conflict } from '../errors';
import { renderArtifactRef } from '../ids';

/** A caller who can read the pad may have no access to another project's Artifact. */
export function freezeConflict(pad: Scratchpad, artifact: ArtifactRecord) {
  const id = artifact.key === pad.project ? renderArtifactRef(artifact) : undefined;
  const inspect =
    id === undefined
      ? 'ask the operator to inspect the conflict'
      : `compare it with get ${id} --col content`;
  return conflict(
    `scratchpad ${pad.id} has a conflicting Artifact${id === undefined ? '' : ` ${id}`}. Both records were kept.`,
    `read scratch get ${pad.id} and ${inspect}. Copy the notes to a new scratchpad and verify them before discarding the original.`,
  );
}
