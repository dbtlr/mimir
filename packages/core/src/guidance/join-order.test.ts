import { expect, test } from 'bun:test';

import type { StoreExport } from '../export';
import { inJoinOrder } from './join-order';

const at = '2026-12-01T12:00:00.000Z';
const draft = (rule: string) => ({
  action: 'retire' as const,
  applies_to: null,
  base_version: 1,
  created_at: at,
  edit: 1,
  replaces: null,
  rule,
  state: 'removed' as const,
  title: null,
  updated_at: at,
  why: null,
  wording: null,
});
const change = (seq: number, rules: string[]): StoreExport['guidance_changes'][number] => ({
  checks: [],
  created_at: at,
  drafts: rules.map(draft),
  follow_ups: [],
  guidance_number: null,
  id: `GDN-c${String(seq)}`,
  lifecycle: 'open',
  outcome_reason: null,
  project_key: 'GDN',
  reason: 'r',
  revision: 1,
  seq,
  title: 't',
  updated_at: at,
});
const row = (change_id: string, rule_id: string, to_value: string) => ({
  at,
  caller: null,
  change_id,
  from_value: null,
  kind: 'member' as const,
  reason: null,
  rule_id,
  session: null,
  to_value,
});
const ordered = (...args: Parameters<typeof inJoinOrder>) =>
  inJoinOrder(...args).map((entry) => `${entry.change} ${entry.draft.rule}`);

test('drafts follow the log across changes, and one the log misses stays after its neighbor', () => {
  const changes = [change(1, ['g1', 'g2', 'g1']), change(2, ['g1'])];
  const log = [
    row('GDN-c1', 'g1', 'added'),
    row('GDN-c1', 'g1', 'removed'),
    row('GDN-c2', 'g1', 'added'),
    row('GDN-c1', 'g1', 'added'),
  ];
  expect(ordered(changes, log)).toEqual(['GDN-c1 g1', 'GDN-c1 g2', 'GDN-c2 g1', 'GDN-c1 g1']);
  expect(ordered(changes, [])).toEqual(['GDN-c1 g1', 'GDN-c1 g2', 'GDN-c1 g1', 'GDN-c2 g1']);
});
