import { expect, test } from 'bun:test';

import type { AgreementView } from '@mimir/contract';

import { renderAgreement } from './index';

test('an agreement identifies the edit, the approved terms, and the tasks affected', () => {
  const status = { authorized: false, merge_by: 'operator', number: 3, state: 'current' } as const;
  const view: AgreementView = {
    agreement: {
      action: 'approve',
      at: '2026-05-01T01:00:00.000Z',
      caller: 'device:desktop',
      delivery: null,
      members: [
        { authorized: true, description: 'Reject empty files.', id: 'ENG-1', title: 'CSV' },
        { authorized: true, description: null, id: 'ENG-2', title: 'Docs' },
      ],
      merge_by: 'agent',
      method: 'squash',
      number: 3,
      project: 'ENG',
      reply: 'Yes, ship it.',
      summary: 'CSV and docs',
      target: 'main',
      terms: 'Check imports.\nBuild docs.',
      time_cap_minutes: 30,
    },
    changed: ['ENG-1'],
    group_current: false,
    id: 'ENG-2',
    live: {
      id: 'ENG-d2',
      members: ['ENG-1', 'ENG-2', 'ENG-3'],
      terms: 'Check all three.',
      time_cap_minutes: 90,
    },
    members: [
      {
        description: 'Accept empty files.',
        id: 'ENG-1',
        status: { ...status, authorized: false, state: 'outdated' },
        title: 'CSV',
        version: 'a1',
        waiting_on: [],
      },
      {
        description: null,
        id: 'ENG-2',
        status,
        title: 'Docs',
        version: 'a2',
        waiting_on: ['ENG-1'],
      },
    ],
    next: 'Review the edit to ENG-1.',
    status,
    version: 'a2',
  };
  const text = renderAgreement(view, { isTTY: false, plain: true, zone: 'UTC' });
  expect(text).toContain('group merge on hold');
  expect(text).toContain('current members: ENG-1, ENG-2, ENG-3');
  expect(text).toContain('current terms: Check all three.');
  expect(text).toContain('current time cap: 90 minutes');
  expect(text).toContain('changed: ENG-1');
  expect(text).toContain('waiting on: ENG-1');
  expect(text).toContain('Accept empty files.');
  expect(text).toContain('Reject empty files.');
  expect(text).toContain('device:desktop');
  expect(text).toContain('terms: Check imports.\n       Build docs.');
  expect(text).toContain('Review the edit to ENG-1.');
  if (!view.agreement) {
    throw new Error('missing test agreement');
  }
  const scoped = renderAgreement(
    {
      ...view,
      agreement: {
        ...view.agreement,
        caller: 'console',
        member_only: 'ENG-1',
        merge_by: 'operator',
      },
    },
    { isTTY: false, plain: true, zone: 'UTC' },
  );
  expect(scoped).toContain('member only: ENG-1');
  expect(scoped).toContain('previous approval retained for ENG-2');
  view.agreement.members[1]!.superseded = true;
  const separate = renderAgreement(view, { isTTY: false, plain: true, zone: 'UTC' });
  expect(separate).toContain('separate answer for ENG-2');
  expect(separate).not.toContain('approved text for ENG-2');
});
