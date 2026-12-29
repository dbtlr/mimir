import type { EngineNode, EngineOutput, EngineTree } from '@mimir/contract';
import {
  annotationRecordsResolution,
  parseIdentity,
  RecordsRefusalError,
  renderUpstreamAnnotation,
} from '@mimir/core';

/*
 * What a reader held to some projects may see. An agent run's grant and a
 * remote client's access grant both read through this: every reference to a
 * record in a project outside the scope is redacted here, and nowhere else.
 */

/**
 * What a read shows in place of a reference to a record in another project.
 * The reference stays, so a task awaiting a foreign blocker still reads as
 * awaiting on something; its id, title, and text do not. What it means for the
 * record that holds it stays too: whether a wait has ended, and how a seed closed.
 */
export const OUTSIDE_PROJECT = 'outside this project';

/** A query the Engine reads as an id or a bare key (core's `search/intent.ts`), in any case. */
const ID_SHAPED = /^([a-z]{2,4})(?:-[as]?\d+)?$/i;

/**
 * A list or feed with items outside the scope removed, counting only what
 * it returns. A correct Engine already scopes these reads, so nothing is
 * removed and its counts stand; a wider answer must not show the foreign count.
 */
export function scopedSet<T, S extends { items: T[]; returned: number; total: number }>(
  set: S,
  items: T[],
): S {
  return {
    ...set,
    items,
    returned: items.length,
    total: set.total - (set.items.length - items.length),
  };
}

type Seed = { requester: string | null; spawned: string[] };
type DeliveryDetail = EngineOutput<'getDelivery'>;
type GuidanceChange = EngineOutput<'getGuidanceChange'>;
type Overview = EngineOutput<'overview'>;
type HistoryValues = { from: string | null; kind: string; to: string | null };

export type ProjectScope = ReturnType<typeof projectScope>;

/** The redaction for a reader who may see the projects whose keys `holds` accepts. */
export function projectScope(holds: (key: string) => boolean) {
  /** Whether a project key, or a record id by the key it starts with, is in the scope. */
  const has = (record: string): boolean => holds(record.split('-', 1)[0] ?? '');

  /** A reference id, or the redaction marker when it names another project. */
  const id = (record: string): string => (has(record) ? record : OUTSIDE_PROJECT);
  const idOrNull = (record: string | null): string | null => (record === null ? null : id(record));

  /** What a call was refused with, with the records it names redacted as a read's are. */
  const refusal = (error: unknown): unknown =>
    error instanceof RecordsRefusalError ? error.seenBy(id) : error;

  /** A reference, or a bare marker standing in for one to another project. */
  const ref = <R extends { id: string; via?: string }>(found: R): R | { id: string } =>
    has(found.id)
      ? found
      : {
          id: OUTSIDE_PROJECT,
          // An inherited edge's ancestor is in the project even when its prerequisite is not.
          ...(found.via !== undefined && has(found.via) ? { via: found.via } : {}),
        };

  /** A history row; only a dependency row's values name a record of another project. */
  const historyRow = <H extends HistoryValues>(row: H): H =>
    row.kind === 'dependency' ? { ...row, from: idOrNull(row.from), to: idOrNull(row.to) } : row;

  /** Redact every reference that names a record outside the scope. */
  const node = <N extends EngineNode | Omit<EngineTree, 'children'>>(found: N): N => ({
    ...found,
    ...(found.deps === undefined
      ? {}
      : {
          deps: {
            awaitingOn: found.deps.awaitingOn.map(ref),
            blocking: found.deps.blocking.map(ref),
            dependsOn: found.deps.dependsOn.map(ref),
          },
        }),
    ...(found.artifacts === undefined
      ? {}
      : {
          artifacts: found.artifacts.map((artifact) =>
            has(artifact.id)
              ? artifact
              : {
                  createdAt: artifact.createdAt,
                  id: OUTSIDE_PROJECT,
                  tags: [],
                  title: OUTSIDE_PROJECT,
                },
          ),
        }),
    ...(found.history === undefined ? {} : { history: found.history.map(historyRow) }),
    ...(found.ignoredWaits === undefined ? {} : { ignoredWaits: found.ignoredWaits.map(id) }),
    ...(typeof found.upstream === 'string' ? { upstream: id(found.upstream) } : {}),
  });

  // Children of another project are left out, not redacted: the tree is the project's own.
  const tree = (found: EngineTree): EngineTree => ({
    ...node(found),
    children: found.children.filter((child) => has(child.id)).map(tree),
  });

  const links = <A extends { links: string[] }>(artifact: A): A => ({
    ...artifact,
    links: artifact.links.map(id),
  });

  const seed = <S extends Seed>(found: S): S => ({
    ...found,
    // A requester is a project key; another board's key reads as the marker.
    requester: idOrNull(found.requester),
    spawned: found.spawned.map(id),
  });

  /** Promoting a seed records the work it spawned at the end of its own reason. */
  const seedDetail = (found: EngineOutput<'getSeed'>): EngineOutput<'getSeed'> => ({
    ...seed(found),
    history: found.history.map((row) =>
      row.to === 'promoted' && row.reason !== null
        ? {
            ...row,
            reason: row.reason.replace(/\S+$/, (last) =>
              parseIdentity(last) === null ? last : id(last),
            ),
          }
        : row,
    ),
  });

  /**
   * A task's note, without what triage copied into it: the pass records a
   * finished upstream seed's id and closing reason, whichever board the seed is on.
   */
  const note = (content: string): string => {
    const upstream = content.trimStart().split(/\s+/, 2)[1] ?? '';
    const outcome = (['resolved', 'rejected'] as const).find((lifecycle) =>
      annotationRecordsResolution(content, upstream, lifecycle),
    );
    // Only a seed's id can be an upstream: prose that merely reads like the pass's note stays.
    const foreign = parseIdentity(upstream)?.kind === 'seed' && !has(upstream);
    return outcome === undefined || !foreign
      ? content
      : renderUpstreamAnnotation(OUTSIDE_PROJECT, outcome, null);
  };
  const notes = <N extends Pick<EngineNode, 'annotations'>>(found: N): N =>
    found.annotations === undefined
      ? found
      : {
          ...found,
          annotations: found.annotations.map((entry) => ({
            ...entry,
            content: note(entry.content),
          })),
        };

  const triage = (found: EngineOutput<'triage'>): EngineOutput<'triage'> => ({
    ...found,
    // A failure's message is a raw fault, met while reading a seed on any board.
    failures: found.failures.map((failure) => ({
      ...failure,
      message: 'triage could not finish this task',
    })),
    readyToResolve: found.readyToResolve.map(seed),
    untriaged: found.untriaged.map(seed),
    upstreamResolutions: found.upstreamResolutions.map((entry) =>
      has(entry.upstream)
        ? entry
        : {
            ...entry,
            reason: entry.reason === null ? null : OUTSIDE_PROJECT,
            upstream: OUTSIDE_PROJECT,
          },
    ),
  });

  /** A follow-up of a delivery or a guidance change may be a seed on any board. */
  const followUp = <F extends { id: string; status: string; title: string }>(entry: F): F =>
    has(entry.id)
      ? entry
      : { ...entry, id: OUTSIDE_PROJECT, status: OUTSIDE_PROJECT, title: OUTSIDE_PROJECT };

  const delivery = (found: DeliveryDetail): DeliveryDetail => ({
    ...found,
    follow_ups: found.follow_ups.map(followUp),
  });

  /** One side of a `field` row of a change's log, whose `follow_ups` are the linked ids. */
  const editedFields = (value: string | null): string | null => {
    if (value === null || !value.includes('follow_ups')) {
      return value;
    }
    const fields: unknown = JSON.parse(value);
    return typeof fields === 'object' &&
      fields !== null &&
      'follow_ups' in fields &&
      Array.isArray(fields.follow_ups)
      ? JSON.stringify({ ...fields, follow_ups: fields.follow_ups.map((each) => id(String(each))) })
      : value;
  };

  const guidanceChange = (found: GuidanceChange): GuidanceChange => ({
    ...found,
    follow_ups: found.follow_ups.map(followUp),
    ...(found.history === undefined
      ? {}
      : {
          history: found.history.map((row) =>
            row.kind === 'field'
              ? {
                  ...row,
                  from_value: editedFields(row.from_value),
                  to_value: editedFields(row.to_value),
                }
              : row,
          ),
        }),
  });

  const deliverySince = (found: EngineOutput<'deliverySince'>): EngineOutput<'deliverySince'> => ({
    ...found,
    delivery: delivery(found.delivery),
    events: found.events.map((event) => {
      // A follow-up event carries the linked record's id as its text.
      if (event.kind === 'follow_up') {
        return { ...event, text: idOrNull(event.text) };
      }
      if (event.kind === 'note') {
        return { ...event, text: event.text === null ? null : note(event.text) };
      }
      return historyRow(event);
    }),
  });

  const taskRow = <R extends { task: EngineNode }>(entry: R): R => ({
    ...entry,
    task: node(entry.task),
  });

  const overview = (found: Overview): Overview => {
    const section = (part: Overview['next']) => ({ ...part, tasks: part.tasks.map(node) });
    const { listings } = found.hygiene;
    return {
      ...found,
      awaiting: {
        ...found.awaiting,
        tasks: found.awaiting.tasks.map((entry) => ({
          ...taskRow(entry),
          awaitingOn: entry.awaitingOn.map(id),
        })),
      },
      hygiene: {
        ...found.hygiene,
        listings: {
          ...listings,
          blocked: listings.blocked.map(taskRow),
          stale: listings.stale.map(taskRow),
        },
      },
      inFlight: section(found.inFlight),
      next: section(found.next),
    };
  };

  /**
   * The Engine treats a query shaped like an id or a bare key (`OTH-3`, `oth`)
   * as a lookup in any project, and falls back to text search only when it names
   * nothing. A foreign hit is filtered out, so an empty answer would tell the
   * reader that the foreign record exists. A query that would look outside the
   * scope is repeated once, which text search reads as the same terms but the id
   * lookup does not match, so the answer is the project's own text search whether
   * or not the foreign record exists.
   */
  const textQuery = (query: string): string => {
    const trimmed = query.trim();
    const key = ID_SHAPED.exec(trimmed)?.[1]?.toUpperCase();
    return key !== undefined && !holds(key) ? `${trimmed} ${trimmed}` : query;
  };

  return {
    delivery,
    deliverySince,
    guidanceChange,
    has,
    id,
    links,
    node,
    notes,
    overview,
    refusal,
    seed,
    seedDetail,
    textQuery,
    tree,
    triage,
  };
}
