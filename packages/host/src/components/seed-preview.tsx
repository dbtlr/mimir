import type { ReactNode } from 'react';

import type { EngineSeed } from '../api/browse-queries';
import { seedLink } from '../lib/record-url';
import { SEED_LANE_LABEL, laneOf } from '../lib/seed-lanes';
import { ago, relativeTime } from '../lib/time';
import { PreviewRelation } from './patterns/feed/preview-panel';
import type { Preview } from './patterns/feed/preview-panel';
import { SeedKindChip } from './seed-kind-chip';

/*
 * A seed as the feed shows it: where it was filed, where its work stands, and
 * its preview (ADR 0019, MMR-720 and MMR-873 refinements). The seeds page's
 * cards and a brief's cited seed share them.
 */

/** "from FLT": where a seed was filed, when that is another project. */
export function origin(seed: EngineSeed): ReactNode {
  return seed.requester !== null && seed.requester !== seed.project ? (
    <span>
      from <span className="font-mono">{seed.requester}</span>
    </span>
  ) : undefined;
}

/** The IDs a seed spawned, in mono, comma separated. */
function spawnedIds(seed: EngineSeed): ReactNode {
  return seed.spawned.map((id, i) => (
    <span key={id}>
      {i > 0 && ', '}
      <span className="font-mono">{id}</span>
    </span>
  ));
}

/**
 * Where a seed's spawned work stands, the card's detail line: "MMR-699 is
 * done" for a seed ready to resolve, "Became MMR-456" for a promoted one,
 * and the outcome of a settled one.
 */
export function seedDetail(seed: EngineSeed): ReactNode {
  switch (laneOf(seed)) {
    case 'ready': {
      return (
        <>
          {spawnedIds(seed)} {seed.spawned.length === 1 ? 'is' : 'are'} done
        </>
      );
    }
    case 'promoted': {
      return seed.spawned.length === 0 ? undefined : <>Became {spawnedIds(seed)}</>;
    }
    case 'settled': {
      return seed.lifecycle === 'rejected' ? 'Rejected' : 'Resolved';
    }
    case 'untriaged':
    case 'parked': {
      return undefined;
    }
    default: {
      return undefined;
    }
  }
}

/** A seed's preview: its lane and when it was filed, its lede, and the work it became. */
export function seedPreview(seed: EngineSeed): Preview {
  const lane = laneOf(seed);
  const standing = lane === 'settled' ? seedDetail(seed) : SEED_LANE_LABEL[lane];
  const facts =
    seed.spawned.length === 0
      ? []
      : [
          {
            label: 'Became',
            value: seed.spawned.map((id) => <PreviewRelation key={id} id={id} />),
          },
        ];
  return {
    age: relativeTime(seed.createdAt),
    facts,
    id: seed.id,
    lead: <SeedKindChip kind={seed.kind} />,
    open: seedLink(seed.id),
    project: origin(seed),
    reason: (
      <>
        <b>{standing}.</b> Filed {ago(seed.createdAt)}.
      </>
    ),
    text: seed.lede === null || seed.lede === undefined || seed.lede === '' ? undefined : seed.lede,
    title: seed.title,
  };
}
