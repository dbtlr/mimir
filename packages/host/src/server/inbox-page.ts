/**
 * The console's inbox: the Engine's rows, each with whether its kind's badge is
 * on now, under the same settings the badge count reads, and a waiting task's
 * note reduced to the number of questions it asks.
 */
import type { ConsoleInboxRow, Engine } from '@mimir/contract';
import type { KindSettingStore } from '@mimir/core';

import { splitQuestion } from '../components/question-walkthrough/split';
import { resolveKindSettings } from './kind-settings';
import type { ResolvedKindSetting } from './kind-settings';

export type InboxPageRow = Omit<ConsoleInboxRow, 'question'> & {
  /** The row's kind has its badge on. */
  badge: boolean;
  /** `needs_answers` only: how many questions the latest note asks, 0 without a note. */
  questions?: number;
};

export function composeInboxPage(
  rows: readonly ConsoleInboxRow[],
  settings: readonly ResolvedKindSetting[],
): InboxPageRow[] {
  const badged = new Set(
    settings.filter((setting) => setting.badge).map((setting) => setting.kind),
  );
  return rows.map(({ question, ...row }) => {
    const shown: InboxPageRow = { ...row, badge: badged.has(row.kind) };
    if (row.kind === 'needs_answers') {
      shown.questions = typeof question === 'string' ? splitQuestion(question).steps.length : 0;
    }
    return shown;
  });
}

/** The page now: the inbox of every project, under the stored settings. */
export async function readInboxPage(
  engine: Pick<Engine, 'console'>,
  kindSettings: KindSettingStore,
): Promise<InboxPageRow[]> {
  const rows = await engine.console.inbox({});
  return composeInboxPage(rows, await resolveKindSettings(kindSettings));
}
