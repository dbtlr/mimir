// Shared test fixtures module, not a test body.
import { CONSOLE_TERMS } from '@mimir/contract';
import type { AgreementRecord, EngineNode, TaskPickup } from '@mimir/contract';

/*
 * A task's pickup as `engine.console.pickup` answers it, built from what a case
 * is about: the words the task reads now, and the answer on file for it.
 */

type Text = { description: string | null; title: string };
type Answer = NonNullable<TaskPickup['agreement']['agreement']>;

/** When the fixtures' answers were given: 21 December of the pinned clock's year. */
export const ANSWERED_AT = new Date('2026-12-21T10:00:00.000Z');

export type PickupSpec = Text & {
  id: string;
  /** The answer on file: the words it approved, whether it allows a start, and its terms. */
  answer?: Partial<
    Text & Pick<AgreementRecord, 'caller' | 'merge_by' | 'method' | 'target' | 'terms'>
  > & {
    authorized?: boolean;
  };
  /** The delivery it shares its answer with, and the other tasks in it. */
  group?: { id: string; others: string[]; terms?: string; title: string };
  /** What else about the group no longer holds: `membership`, `terms`, or `group confirmation`. */
  changed?: string[];
  waiting_on?: string[];
  legacy?: Partial<NonNullable<TaskPickup['legacy']>>;
  proposal?: Partial<TaskPickup['proposal']>;
  version?: string;
};

export function taskPickup(spec: PickupSpec): TaskPickup {
  const { answer, changed = [], description, group, id, title, waiting_on = [] } = spec;
  const others = group?.others ?? [];
  const saved: Text = {
    description: answer?.description === undefined ? description : answer.description,
    title: answer?.title ?? title,
  };
  const current =
    answer !== undefined && saved.title === title && saved.description === description;
  const shared = changed.filter((change) => change !== 'group confirmation');
  const authorized =
    current && answer.authorized === true && shared.length === 0 && waiting_on.length === 0;
  const merge_by = current && changed.length === 0 ? (answer.merge_by ?? 'operator') : 'operator';
  const held = current ? 'current' : 'outdated';
  const status = {
    authorized,
    merge_by,
    number: answer === undefined ? null : 1,
    state: answer === undefined ? 'missing' : held,
  } as const;
  const record: Answer | null =
    answer === undefined
      ? null
      : {
          action: 'approve',
          at: ANSWERED_AT,
          caller: answer.caller ?? 'console',
          delivery: group?.id ?? null,
          members: [
            { authorized: answer.authorized === true, id, ...saved },
            ...others.map((member) => ({
              authorized: false,
              description: null,
              id: member,
              title: `Task ${member}`,
            })),
          ],
          merge_by: answer.merge_by ?? 'operator',
          method: answer.method ?? 'squash',
          number: 1,
          project: 'MMR',
          reply: 'Approve for later',
          summary: null,
          target: answer.target ?? 'main',
          terms: answer.terms ?? CONSOLE_TERMS,
          time_cap_minutes: null,
        };
  return {
    agreement: {
      agreement: record,
      changed: [...(answer !== undefined && !current ? [id] : []), ...changed],
      group_current: current && changed.length === 0,
      id,
      members: [
        { description, id, status, title, version: 'text', waiting_on },
        ...others.map((member) => ({
          description: null,
          id: member,
          status,
          title: `Task ${member}`,
          version: `text-${member}`,
          waiting_on: [],
        })),
      ],
      next: '',
      status,
      version: 'text',
      ...(group === undefined
        ? {}
        : {
            live: {
              id: group.id,
              members: [id, ...others],
              terms: group.terms ?? answer?.terms ?? null,
              time_cap_minutes: null,
            },
          }),
    },
    approved: current && shared.length === 0 && waiting_on.length === 0,
    group_title: group?.title ?? null,
    legacy:
      spec.legacy === undefined
        ? null
        : {
            at: new Date('2026-11-03T09:00:00.000Z'),
            description: null,
            fingerprint: '9c41e07ab2d8',
            matches: false,
            note: '**Agreement.** “Agree. Agent squash-merges to main when green.”',
            title: null,
            ...spec.legacy,
          },
    proposal: { merge_by: 'operator', method: 'squash', target: 'main', ...spec.proposal },
    shared: group !== undefined,
    version: spec.version ?? 'v1',
  };
}

/** The pickup of a page's own task, whose words it then agrees with. */
export const pickupOf = (
  node: Pick<EngineNode, 'description' | 'id' | 'title'>,
  spec: Omit<PickupSpec, 'description' | 'id' | 'title'> = {},
): TaskPickup =>
  taskPickup({ description: node.description ?? null, id: node.id, title: node.title, ...spec });
