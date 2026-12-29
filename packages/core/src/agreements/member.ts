import type { AgreementRecord } from '@mimir/contract';

type Member = AgreementRecord['members'][number];

/** Keep the original group for comparison and dependency checks. A sibling
 * with a separate answer must never acquire this record as its latest one. */
export function memberAnswer(
  prior: Pick<AgreementRecord, 'members' | 'number' | 'member_only'>,
  latest: ReadonlyMap<string, AgreementRecord>,
  member: Member,
  approve: boolean,
) {
  const members = prior.members.map((m) => {
    if (m.id === member.id) {
      return member;
    }
    return latest.get(m.id)?.number === prior.number ? m : { ...m, superseded: true as const };
  });
  const split = members.some((m) => m.superseded);
  return {
    members,
    // A prior member answer keeps the merge on hold. Its recipient does
    // not carry over to the next member's permission.
    ...(approve || split || prior.member_only !== undefined
      ? { member_only: member.id, merge_by: 'operator' as const }
      : {}),
    ...(approve ? { summary: null } : {}),
  };
}
