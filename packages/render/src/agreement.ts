import type { AgreementRecord, AgreementView } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { approvalWords } from './agreement-status';
import { clauses, fieldLines } from './guidance';
import { bold } from './presentation';
import type { Presentation } from './presentation';

/** What the device reported, including the exact terms that answer covered. */
function recorded(entry: AgreementRecord, p: Presentation) {
  const { at, caller, members, number, time_cap_minutes } = entry;
  return [
    bold(clauses(`answer ${String(number)}`, entry.action), p.plain),
    ...fieldLines([
      ['recorded', `${formatInstant(at, p.zone)} by ${caller}`],
      ['member only', entry.member_only],
      ['reply', entry.reply],
      ['proposal shown', entry.summary],
      ['terms', entry.terms],
      ['delivery', entry.delivery],
      ['time cap', time_cap_minutes === null ? undefined : `${String(time_cap_minutes)} minutes`],
      ['scope', entry.target === null ? 'local only' : undefined],
      ['target', entry.target],
      ['method', entry.target === null ? undefined : (entry.method ?? 'undecided')],
      ['merge by', entry.merge_by],
    ]),
    ...members.map(({ id, title, description, authorized, superseded }) => {
      if (superseded) {
        return `separate answer for ${id} · read its agreement for current terms`;
      }
      return [
        clauses(
          entry.member_only && entry.member_only !== id
            ? `previous approval retained for ${id}`
            : `approved text for ${id}`,
          authorized ? 'start authorized' : 'start not authorized',
        ),
        ...fieldLines([
          ['title', title],
          ['description', description ?? '(none)'],
        ]),
      ].join('\n');
    }),
  ].join('\n');
}

export function renderAgreement(view: AgreementView, p: Presentation): string {
  const { agreement, changed, group_current, history, id, live, members, next, status, version } =
    view;
  const entries = history ?? (agreement === null ? [] : [agreement]);
  const historyHint =
    p.commands === false
      ? `get ${id} with view agreement and history true`
      : `mimir agreement ${id} --history`;
  return [
    [
      bold(clauses(id, approvalWords(status)), p.plain),
      ...fieldLines([
        ['version', version],
        ['changed', changed],
        ['next', next],
      ]),
      ...(agreement !== null && agreement.target !== null && !group_current
        ? [
            members.length > 1 || agreement.delivery !== null
              ? 'group merge on hold'
              : 'merge on hold',
          ]
        : []),
    ].join('\n'),
    ...(live
      ? [
          fieldLines([
            ['current delivery', live.id],
            ['current members', live.members.join(', ') || '(none)'],
            ['current terms', live.terms ?? '(none)'],
            [
              'current time cap',
              live.time_cap_minutes === null
                ? '(none)'
                : `${String(live.time_cap_minutes)} minutes`,
            ],
          ]).join('\n'),
        ]
      : []),
    ...members.map((member) =>
      [
        bold(
          clauses(
            `current text for ${member.id}`,
            member.id === id ? undefined : approvalWords(member.status),
          ),
          p.plain,
        ),
        ...fieldLines([
          ['version', member.id === id ? undefined : member.version],
          ['title', member.title],
          ['description', member.description ?? '(none)'],
          ['waiting on', member.waiting_on],
        ]),
      ].join('\n'),
    ),
    ...entries.map((entry) => recorded(entry, p)),
    ...(history === undefined && agreement !== null ? [`history: ${historyHint}`] : []),
  ].join('\n\n');
}
