import { guidanceCaseSchema, guidanceSnapshotSchema } from '@mimir/contract';
import type {
  AwaitingGuidanceChange,
  Caller,
  GuidanceChangeView,
  GuidanceCheckView,
  GuidanceFindingView,
} from '@mimir/contract';
import type { Selectable, Transaction } from 'kysely';
import { z } from 'zod';

import { invariant } from '../errors';
import type { ExportedGuidanceChange, ExportedGuidanceCheck } from '../export';
import {
  awaitingSince,
  isCurrent,
  latestFinished,
  settledAt,
  stateOfChange,
} from '../guidance/state';
import type { GuidanceWriter, StoredChange, StoredCheck, StoredStanding } from '../guidance/store';
import { inLists, insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import type { DB, Executor, GuidanceCheckTable, GuidanceFindingTable, Stored } from './schema';

/*
 * The checks of a guidance change: where they leave it, what each one read and
 * found, and their part of an export and an import.
 */

type CheckRow = Selectable<GuidanceCheckTable>;
type FindingRow = Selectable<GuidanceFindingTable>;

const casesSchema = z.array(guidanceCaseSchema);

const findingView = ({
  change_id: _change,
  check_number: _check,
  ...finding
}: FindingRow): GuidanceFindingView => finding;

/** The ids of the rules each change holds, or closed with, in the order they joined. */
export async function rulesOfChanges(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly string[],
): Promise<Map<string, string[]>> {
  const rules = new Map<string, string[]>();
  for (const chunk of inLists([...changes], dialect.maxParameters)) {
    for (const row of await ex
      .selectFrom('guidance_draft')
      .select(['change_id', 'rule_id'])
      .where('change_id', 'in', chunk)
      .where('state', '!=', 'removed')
      .orderBy('id')
      .execute()) {
      rules.set(row.change_id, [...(rules.get(row.change_id) ?? []), row.rule_id]);
    }
  }
  return rules;
}

/** The latest `sent_back` row of each change that has one. */
async function sendBacksOf(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly string[],
): Promise<Map<string, NonNullable<GuidanceChangeView['sent_back']>>> {
  const latest = new Map<string, NonNullable<GuidanceChangeView['sent_back']>>();
  for (const chunk of inLists([...changes], dialect.maxParameters)) {
    for (const { at, change_id, reason, to_value } of await ex
      .selectFrom('guidance_history')
      .select(['change_id', 'to_value', 'reason', 'at'])
      .where('kind', '=', 'sent_back')
      .where('change_id', 'in', chunk)
      .orderBy('id')
      .execute()) {
      latest.set(change_id ?? '', { at, check: Number(to_value), reason: reason ?? '' });
    }
  }
  return latest;
}

/** What the states of some changes are derived from: each one's checks, and its latest send-back. */
type CheckRecords = {
  checks: ReadonlyMap<string, StoredCheck[]>;
  sentBack: ReadonlyMap<string, { check: number }>;
};

/** The checks of some changes in number order, without what they read or tried. */
export async function checkRecordsOf(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly string[],
): Promise<CheckRecords> {
  const checks = new Map<string, StoredCheck[]>();
  for (const chunk of inLists([...changes], dialect.maxParameters)) {
    const findings = Map.groupBy(
      await ex
        .selectFrom('guidance_finding')
        .select(['change_id', 'check_number', 'number', 'answered_at'])
        .where('change_id', 'in', chunk)
        .orderBy('number')
        .execute(),
      ({ change_id, check_number }) => `${change_id} ${String(check_number)}`,
    );
    for (const { change_id, ...check } of await ex
      .selectFrom('guidance_check')
      .select(['change_id', 'number', 'revision', 'caller', 'session', 'finished_at'])
      .where('change_id', 'in', chunk)
      .orderBy('number')
      .execute()) {
      const found = findings.get(`${change_id} ${String(check.number)}`) ?? [];
      checks.set(change_id, [...(checks.get(change_id) ?? []), { ...check, findings: found }]);
    }
  }
  return { checks, sentBack: await sendBacksOf(ex, dialect, changes) };
}

/** Where one of those changes stands. */
export const standingOf = (
  { checks, sentBack }: CheckRecords,
  { id, lifecycle, revision }: Pick<StoredChange, 'id' | 'lifecycle' | 'revision'>,
): StoredStanding => ({
  checks: checks.get(id) ?? [],
  lifecycle,
  revision,
  sentBack: sentBack.get(id)?.check ?? 0,
});

/** A stored JSON column as its schema reads it. A damaged one is refused, never shown. */
function loaded<T>(
  dialect: StoreDialect,
  row: Pick<CheckRow, 'change_id' | 'number'>,
  stored: Stored<T>,
  schema: z.ZodType<T>,
): T {
  try {
    return schema.parse(dialect.codecs.json.decode(stored));
  } catch {
    throw invariant(
      `${row.change_id} check ${String(row.number)} is damaged and cannot be read`,
      'run `mimir-host doctor` to find it, then repair the row from a backup',
    );
  }
}

/** The changes approved since a check started, oldest first, each with the rules it settled. */
async function approvedSince(
  ex: Executor,
  dialect: StoreDialect,
  project: string,
  guidanceNumber: number,
): Promise<GuidanceChangeView['approved_since']> {
  const approved = await ex
    .selectFrom('guidance_change')
    .select(['id', 'guidance_number'])
    .where('project_key', '=', project)
    .where('guidance_number', '>', guidanceNumber)
    .orderBy('guidance_number')
    .execute();
  const rules = await rulesOfChanges(
    ex,
    dialect,
    approved.map(({ id }) => id),
  );
  return approved.flatMap(({ guidance_number, id }) =>
    guidance_number === null ? [] : [{ change: id, guidance_number, rules: rules.get(id) ?? [] }],
  );
}

/** What a read of a change says about its checks and where they leave it. */
export async function readChecks(
  ex: Executor,
  dialect: StoreDialect,
  change: Pick<StoredChange, 'id' | 'lifecycle' | 'revision'> & { project_key: string },
  { snapshots }: { snapshots: boolean },
): Promise<
  Pick<GuidanceChangeView, 'approved_since' | 'checks' | 'settled_checks' | 'sent_back' | 'state'>
> {
  const rows = await ex
    .selectFrom('guidance_check')
    .selectAll()
    .where('change_id', '=', change.id)
    .orderBy('number', 'desc')
    .execute();
  const findings = Map.groupBy(
    await ex
      .selectFrom('guidance_finding')
      .selectAll()
      .where('change_id', '=', change.id)
      .orderBy('number')
      .execute(),
    (row) => row.check_number,
  );
  const sent_back = (await sendBacksOf(ex, dialect, [change.id])).get(change.id) ?? null;
  const sentBack = sent_back?.check ?? 0;
  const checks = rows.map((row): GuidanceCheckView => {
    const { cases, change_id: _change, snapshot, ...check } = row;
    return Object.assign(check, {
      cases: cases === null ? null : loaded(dialect, row, cases, casesSchema),
      current: isCurrent({ revision: change.revision, sentBack }, check),
      findings: (findings.get(check.number) ?? []).map(findingView),
      ...(snapshots ? { snapshot: loaded(dialect, row, snapshot, guidanceSnapshotSchema) } : {}),
    });
  });
  const latest = change.lifecycle === 'open' ? latestFinished(checks, sentBack) : undefined;
  return {
    approved_since:
      latest === undefined
        ? []
        : await approvedSince(ex, dialect, change.project_key, latest.guidance_number),
    checks,
    sent_back,
    settled_checks: checks.filter((check) => settledAt(check) !== null).length,
    state: stateOfChange({ ...change, checks, sentBack }),
  };
}

/** Every change on an active board that awaits the operator's ruling, by project and sequence. */
export async function listAwaiting(
  ex: Executor,
  dialect: StoreDialect,
): Promise<AwaitingGuidanceChange[]> {
  const open = await ex
    .selectFrom('guidance_change')
    .innerJoin('project', 'project.key', 'guidance_change.project_key')
    .select([
      'guidance_change.id',
      'guidance_change.project_key',
      'guidance_change.seq',
      'guidance_change.title',
      'guidance_change.lifecycle',
      'guidance_change.revision',
    ])
    .where('guidance_change.lifecycle', '=', 'open')
    .where('project.archived_at', 'is', null)
    .orderBy('guidance_change.project_key')
    .orderBy('guidance_change.seq')
    .execute();
  const records = await checkRecordsOf(
    ex,
    dialect,
    open.map(({ id }) => id),
  );
  const awaiting = open.flatMap((change) => {
    const since = awaitingSince(standingOf(records, change));
    return since === null ? [] : [{ change, since }];
  });
  const rules = await rulesOfChanges(
    ex,
    dialect,
    awaiting.map(({ change }) => change.id),
  );
  return awaiting.map(({ change: { id, project_key, revision, seq, title }, since }) => ({
    awaiting_since: since,
    id,
    project: project_key,
    revision,
    rules: rules.get(id) ?? [],
    seq,
    title,
  }));
}

type CheckWrites = 'answerFinding' | 'finishCheck' | 'insertCheck' | 'loadStanding';

/** The part of a guidance write that touches checks. */
export function createCheckWriter(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
  project: string,
): Pick<GuidanceWriter, CheckWrites> {
  const { json } = dialect.codecs;
  return {
    answerFinding: async ({ answer, at, change_id, check, finding, reason, session }) => {
      await tx
        .updateTable('guidance_finding')
        .set({
          answer,
          answer_caller: caller,
          answer_reason: reason,
          answer_session: session,
          answered_at: at,
        })
        .where('change_id', '=', change_id)
        .where('check_number', '=', check)
        .where('number', '=', finding)
        .execute();
    },
    finishCheck: async ({ at, cases, change_id, findings, number }) => {
      await tx
        .updateTable('guidance_check')
        .set({ cases: json.encode(cases), finished_at: at })
        .where('change_id', '=', change_id)
        .where('number', '=', number)
        .execute();
      await insertBatched(
        findings.map((text, index) => ({
          answer: null,
          answer_caller: null,
          answer_reason: null,
          answer_session: null,
          answered_at: null,
          change_id,
          check_number: number,
          number: index + 1,
          text,
        })),
        dialect.maxParameters,
        (chunk) => tx.insertInto('guidance_finding').values(chunk).execute(),
      );
    },
    insertCheck: async ({ at, snapshot, ...row }) => {
      const { guidance_number } = await tx
        .selectFrom('project')
        .select('guidance_number')
        .where('key', '=', project)
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('guidance_check')
        .values({
          ...row,
          caller,
          cases: null,
          finished_at: null,
          guidance_number,
          snapshot: json.encode(snapshot),
          started_at: at,
        })
        .execute();
    },
    loadStanding: async (change) =>
      standingOf(await checkRecordsOf(tx, dialect, [change.id]), change),
  };
}

/* Export and import. */

/**
 * A JSON column as an export carries it: decoded, or the raw stored text when it
 * does not decode, so a backup of a damaged row loses nothing and import refuses it.
 */
function exported<T>(dialect: StoreDialect, stored: Stored<T>): T {
  try {
    return dialect.codecs.json.decode(stored);
  } catch {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- damaged backups retain raw values for repair
    return stored as unknown as T;
  }
}

/** Every change's checks with their findings, by the change, in number order. */
export async function exportGuidanceChecks(
  ex: Executor,
  dialect: StoreDialect,
): Promise<Map<string, ExportedGuidanceCheck[]>> {
  const findings = Map.groupBy(
    await ex.selectFrom('guidance_finding').selectAll().orderBy('number').execute(),
    (row) => `${row.change_id} ${String(row.check_number)}`,
  );
  const checks = new Map<string, ExportedGuidanceCheck[]>();
  for (const { cases, change_id, snapshot, ...check } of await ex
    .selectFrom('guidance_check')
    .selectAll()
    .orderBy('number')
    .execute()) {
    const found = findings.get(`${change_id} ${String(check.number)}`) ?? [];
    checks.set(change_id, [
      ...(checks.get(change_id) ?? []),
      {
        ...check,
        cases: cases === null ? null : exported(dialect, cases),
        findings: found.map(findingView),
        snapshot: exported(dialect, snapshot),
      },
    ]);
  }
  return checks;
}

/** Write imported checks after their changes, one statement per chunk. */
export async function insertExportedChecks(
  ex: Executor,
  dialect: StoreDialect,
  changes: readonly ExportedGuidanceChange[],
): Promise<void> {
  const { codecs, maxParameters } = dialect;
  await insertBatched(
    changes.flatMap(({ checks, id }) =>
      checks.map(({ cases, findings: _findings, snapshot, ...check }) => ({
        ...check,
        cases: cases === null ? null : codecs.json.encode(cases),
        change_id: id,
        snapshot: codecs.json.encode(snapshot),
      })),
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_check').values(chunk).execute(),
  );
  await insertBatched(
    changes.flatMap(({ checks, id }) =>
      checks.flatMap(({ findings, number }) =>
        findings.map((finding) => ({ ...finding, change_id: id, check_number: number })),
      ),
    ),
    maxParameters,
    (chunk) => ex.insertInto('guidance_finding').values(chunk).execute(),
  );
}
