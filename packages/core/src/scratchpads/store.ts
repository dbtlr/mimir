import type { Scratchpad } from '@mimir/contract';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Scratchpads use canonical lowercase UUIDv4 handles, never Mimir sequence ids. */
export function isScratchpadId(value: string): boolean {
  return UUID_V4.test(value);
}

export type ScratchpadStore = {
  create: (scratchpad: Scratchpad) => Promise<void>;
  /** One pad by id, live or discarded. */
  load: (id: string) => Promise<Scratchpad | undefined>;
  /** The live pads: a discarded one is left out. */
  list: (project?: string) => Promise<Scratchpad[]>;
  /** The live pad anchored to a delivery, or undefined. */
  forDelivery: (delivery: string) => Promise<Scratchpad | undefined>;
  /** Only a confirmed mismatch can unlock a staged pad alongside its source Artifact. */
  replace: (
    scratchpad: Scratchpad,
    expectedUpdatedAt: string,
    mismatchedArtifact?: string,
  ) => Promise<void>;
  /** Freeze cleanup requires the same single, immutable Artifact verified by the service. */
  delete: (id: string, expectedUpdatedAt: string, expectedArtifact?: string) => Promise<void>;
};
