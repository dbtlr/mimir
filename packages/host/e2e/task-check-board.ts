import type { Engine, EngineInput } from '@mimir/contract';

/*
 * A project with one task in each way a task can stand against the rules, for the
 * browser suites and for looking at (`bun run fixtures:guidance`). Everything is written
 * through the Engine, so each standing is the one the Engine derives.
 */

type Methods =
  | 'checkTask'
  | 'create'
  | 'exceptTask'
  | 'groom'
  | 'guidanceApprove'
  | 'guidanceFinishCheck'
  | 'guidanceOpen'
  | 'guidanceStartCheck'
  | 'taskGuidance'
  | 'update';
type BoardEngine = Pick<Engine, Methods>;
type Draft = EngineInput<'guidanceDraft'>['draft'];

export type TaskCheckBoardOptions = {
  /** Approves the rules and grants the exception, as the operator does. */
  operator: BoardEngine;
  /** Drafts, checks and tasks, as agents do. */
  agent: BoardEngine;
  key: string;
  name: string;
  /** Moves the clock before each step, so the board has a past. Left out, it all happens now. */
  at?: (hoursAgo: number) => void;
};

/** The task in each state, by its id. */
export type TaskCheckBoard = {
  current: string;
  /** Its description was edited since its check, and no rule changed. */
  edited: string;
  /** Edited, and two rules changed. */
  editedAndChanged: string;
  /** Five rules changed: one retired, and one new with a long title that took over from it. */
  fiveChanged: string;
  neverChecked: string;
  /** Two rules changed: one it relied on, reworded, and a new one. */
  twoChanged: string;
  /** Current, and it departs from one rule. */
  withException: string;
};

const WRITER = 'rules-writer';

const adding = (title: string, applies_to: string, wording: string, why: string): Draft => ({
  action: 'add',
  applies_to,
  kind: 'architecture',
  title,
  why,
  wording,
});

const FIRST_RULES: readonly Draft[] = [
  adding(
    'Import a file as one change',
    'Every importer',
    'Write a whole file in one transaction. When a row fails, write none of the file.',
    'Half an import reads like a finished one.',
  ),
  adding(
    'Name the row that failed',
    'Every refusal of a file',
    'Say which row failed and what it held.',
    'A reader fixes the file, not the importer.',
  ),
  adding(
    'Keep the source file',
    'Every importer',
    'Store the file beside what it wrote, for as long as the records live.',
    'A wrong import can be read again.',
  ),
  adding(
    'Read dates in the board’s zone',
    'Files with dates and no offset',
    'Read a date without an offset in the zone of the board.',
    'The person who wrote the file meant their own day.',
  ),
  adding(
    'Show progress after two seconds',
    'Every long action',
    'Show how far an action is once it has run for two seconds.',
    'Silence looks like a hang.',
  ),
];

const LONG_TITLE =
  'Read a date that has no offset in the zone the file names, then the zone of the person who uploaded it, and refuse it when neither is known';

/** Writes the project and answers which task stands in each way. */
export async function seedTaskCheckBoard({
  agent,
  at = () => undefined,
  key,
  name,
  operator,
}: TaskCheckBoardOptions): Promise<TaskCheckBoard> {
  let reviews = 0;
  /** Put drafts in force as one change, after a check of it that found nothing. */
  const settle = async (title: string, reason: string, drafts: readonly Draft[]) => {
    const { id, ...opened } = await agent.guidanceOpen({
      drafts: [...drafts],
      project: key,
      reason,
      session: WRITER,
      title,
    });
    reviews += 1;
    const session = `rules-check-${String(reviews)}`;
    const { checks } = await agent.guidanceStartCheck({ id, session });
    const { revision, settled_checks } = await agent.guidanceFinishCheck({
      cases: [{ as_intended: true, case: 'A CSV of last month’s orders', reading: 'As written.' }],
      check: checks[0]?.number ?? 0,
      findings: [],
      id,
      session,
    });
    await operator.guidanceApprove({ id, revision, settled_checks });
    return opened.drafts.map((draft) => draft.rule);
  };

  at(24 * 21);
  await operator.create({ key, name, type: 'project' });
  const plan = await operator.create({ parent: key, title: 'Imports', type: 'initiative' });
  const phase = await operator.create({ parent: plan.id, title: 'Files', type: 'phase' });
  const task = async (title: string, description: string) => {
    const { id } = await operator.create({ description, parent: phase.id, title, type: 'task' });
    await agent.groom({ ids: [id], state: 'groomed' });
    return id;
  };
  const read = async (id: string) => {
    const { guidance_number, text } = await agent.taskGuidance({ id });
    return { guidance_number, id, text };
  };
  const check = async (id: string, relies_on: string[], reason?: string) => {
    await agent.checkTask({
      ...(await read(id)),
      relies_on,
      session: 'grooming',
      ...(reason === undefined ? {} : { reason }),
    });
  };

  const fiveChanged = await task('Import a CSV of orders', 'Read the file and write each order.');
  const twoChanged = await task('Import a spreadsheet', 'Read the first sheet of an XLSX file.');
  const editedAndChanged = await task('Import from a link', 'Fetch the file, then import it.');
  const edited = await task('Say which rows were skipped', 'List each skipped row and the reason.');
  const withException = await task('Import a file over 1 GB', 'Write it in parts of 10,000 rows.');
  const current = await task('Undo an import', 'Remove what one import wrote.');
  const neverChecked = await task('Import from a phone', 'Take a file from the share sheet.');

  at(24 * 20);
  const first = await settle('How imports work', 'The rules the importers share.', FIRST_RULES);
  const [oneChange = '', failedRow = '', source = '', zone = ''] = first;
  await check(fiveChanged, [oneChange, zone]);

  at(24 * 9);
  await settle('Dates name their zone', 'Two imports landed a day early.', [
    {
      action: 'reword',
      base_version: 1,
      rule: source,
      wording: 'Store the file beside what it wrote, for 90 days.',
    },
    { action: 'retire', base_version: 1, rule: zone },
    {
      ...adding(
        LONG_TITLE,
        'Files with dates',
        'Use the zone the file names. Without one, use the zone of the person who uploaded it. When neither is known, refuse the file and say why.',
        'The board’s zone was wrong for anyone who travels.',
      ),
      replaces: zone,
    },
  ]);
  await check(twoChanged, [oneChange, failedRow]);
  await check(editedAndChanged, [oneChange]);

  at(24 * 2);
  await settle('Say what an import did', 'A failed file left the reader guessing.', [
    {
      action: 'reword',
      base_version: 1,
      rule: oneChange,
      wording:
        'Write a whole file in one transaction. When a row fails, write none of the file, and keep the list of rows that would have been written.',
    },
    adding(
      'End with a summary',
      'Every importer',
      'Say how many records were added, changed, and left alone.',
      'The reader should not have to count.',
    ),
  ]);
  await check(edited, [failedRow]);
  await check(current, [oneChange], 'The undo removes one transaction.');
  await operator.exceptTask({
    ...(await read(withException)),
    departs_from: [oneChange],
    reason: 'A file this size cannot fit in one transaction. The parts share an import number.',
    relies_on: [failedRow],
  });

  at(6);
  await operator.update({ description: 'List each skipped row, first to last.', id: edited });
  await operator.update({ id: editedAndChanged, title: 'Import from a link or an address' });
  at(0);

  return {
    current,
    edited,
    editedAndChanged,
    fiveChanged,
    neverChecked,
    twoChanged,
    withException,
  };
}
