/**
 * The host's checks on a daily brief.
 * Pure: the store-backed wrapper reads the brief once, collects which of the
 * ids it names resolve, and passes them in. Every failure is reported, not
 * only the first.
 */
import { dailyBriefSchema } from '@mimir/contract';
import type { BriefPiece, DailyBrief } from '@mimir/contract';
import { codePointLength, hasHiddenCharacters, isBlankText } from '@mimir/helpers';

import { ID_KEY_SOURCE, parseIdentity, RECORD_ID_LETTERS } from '../ids';
import type { Identity } from '../ids';

export const MAX_PIECES = 4;
export const MAX_RELATED_RECORDS = 20;
export const MAX_TITLE = 90;
export const MAX_BRIEF = 800;
export const MAX_ACTION_STATEMENT = 60;
export const MAX_ACTION_PROMPT = 1200;

export type BriefFailureCode =
  | 'shape_invalid'
  | 'theme_unknown'
  | 'project_mismatch'
  | 'too_many_pieces'
  | 'title_blank'
  | 'title_too_long'
  | 'title_invisible'
  | 'brief_blank'
  | 'brief_too_long'
  | 'brief_invisible'
  | 'action_statement_blank'
  | 'action_statement_too_long'
  | 'action_statement_invisible'
  | 'action_prompt_blank'
  | 'action_prompt_too_long'
  | 'action_prompt_invisible'
  | 'action_unpaired'
  | 'related_records_empty'
  | 'related_records_too_many'
  | 'related_record_duplicate'
  | 'related_record_not_citable'
  | 'related_record_unresolved'
  | 'id_in_title'
  | 'id_in_brief'
  | 'id_in_action_statement'
  | 'action_prompt_id_not_citable'
  | 'action_prompt_id_unresolved';

/** `piece` is 1-based and present only for a failure that concerns a piece. */
export type BriefFailure = {
  code: BriefFailureCode;
  field?: string;
  message: string;
  piece?: number;
};

export type BriefValidation =
  | { brief: DailyBrief; ok: true }
  | { failures: BriefFailure[]; ok: false };

export type BriefContext = {
  /** The project the brief is for. */
  project: string;
  /** Keys of every project in the store, archived included: the keys a record id may carry. */
  projectKeys: ReadonlySet<string>;
  /** The record ids that resolve to a record in an active project. */
  resolvable: ReadonlySet<string>;
};

const ID_LETTERS = Object.values(RECORD_ID_LETTERS).join('');
const ID_IN_TEXT = new RegExp(
  `(?<![\\p{L}\\p{N}])(${ID_KEY_SOURCE})-[${ID_LETTERS}]?\\d+(?![\\p{L}\\p{N}])`,
  'gu',
);

/** Record ids in prose, in order of appearance, whose key names a project in the store. */
export function recordIdsIn(text: string, projectKeys: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(ID_IN_TEXT)) {
    const key = match[1];
    if (key !== undefined && projectKeys.has(key)) {
      ids.push(match[0]);
    }
  }
  return ids;
}

/** An id whose record a brief may cite: the work and what it left behind, never a brief or guidance. */
export type CitableIdentity = Exclude<
  Identity,
  { kind: 'project' | 'brief' | 'guidance_rule' | 'guidance_change' }
>;

/** The record kinds a brief may cite. */
const CITABLE_KINDS: ReadonlySet<string> = new Set([
  'artifact',
  'decision',
  'delivery',
  'node',
  'seed',
] satisfies CitableIdentity['kind'][]);

export function isCitable(identity: Identity): identity is CitableIdentity {
  return CITABLE_KINDS.has(identity.kind);
}

/** The id letters of the kinds a brief may cite; a node's id has none. */
export const CITABLE_LETTERS = Object.entries(RECORD_ID_LETTERS)
  .filter(([kind]) => CITABLE_KINDS.has(kind))
  .map(([, letter]) => letter)
  .join('');

/** Can the id be cited? A bare project key, a brief, and guidance cannot. */
export function isCitableId(id: string): boolean {
  const identity = parseIdentity(id);
  return identity !== null && isCitable(identity);
}

/** What the checks read of a piece: every field but its theme, which the parse judges. */
type CheckedPiece = Omit<BriefPiece, 'theme'>;

/** One piece as the parse left it: checkable when its fields parse, an unknown theme aside. */
type PieceReading = {
  /** Its shape failures: `theme_unknown`, or `shape_invalid` when it cannot be checked. */
  failures: BriefFailure[];
  piece: CheckedPiece | undefined;
  /** 1-based. */
  position: number;
};

/** A brief as one schema parse leaves it: its shape failures and what the other checks read. */
export type BriefReading = {
  /** The brief, when its whole shape parses. */
  brief: DailyBrief | undefined;
  /** The shape failures of the brief itself, apart from those of a piece. */
  failures: BriefFailure[];
  /** Every piece, when `pieces` is a list; none otherwise. */
  pieces: PieceReading[];
  /** The brief's project, when it can be read. */
  project: string | undefined;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Parse a brief once. When the shape fails, each piece is judged by its own
 * issues: one with no issue but its theme is checked, because the schema has no
 * transforms, so its value is the parsed piece in every field the checks read.
 * When the value is not an object or `pieces` is not a list, only the shape
 * failures are left to report.
 */
export function readBrief(value: unknown): BriefReading {
  const parsed = dailyBriefSchema.safeParse(value);
  if (parsed.success) {
    const brief = parsed.data;
    return {
      brief,
      failures: [],
      pieces: brief.pieces.map((piece, index) => ({ failures: [], piece, position: index + 1 })),
      project: brief.project,
    };
  }
  const { issues } = parsed.error;
  if (!isObject(value) || !Array.isArray(value.pieces)) {
    return {
      brief: undefined,
      failures: issues.map((issue) => shapeFailure(issue.path, issue.message)),
      pieces: [],
      project: undefined,
    };
  }
  const pieces: PieceReading[] = value.pieces.map((_piece, index) => ({
    failures: [],
    piece: undefined,
    position: index + 1,
  }));
  const failures: BriefFailure[] = [];
  const broken = new Set<number>();
  for (const issue of issues) {
    const [head, index, field] = issue.path;
    const reading = head === 'pieces' && typeof index === 'number' ? pieces[index] : undefined;
    if (reading === undefined) {
      failures.push(shapeFailure(issue.path, issue.message));
    } else if (field === 'theme') {
      reading.failures.push({
        code: 'theme_unknown',
        field: 'theme',
        message: 'The theme is not one of the seven themes.',
        piece: reading.position,
      });
    } else {
      broken.add(reading.position);
      reading.failures.push({
        ...shapeFailure(issue.path, issue.message),
        piece: reading.position,
      });
    }
  }
  for (const reading of pieces) {
    if (!broken.has(reading.position)) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the schema has no transforms, and this piece raised no issue outside its theme, which the checks do not read.
      reading.piece = value.pieces[reading.position - 1] as CheckedPiece;
    }
  }
  return {
    brief: undefined,
    failures,
    pieces,
    project: typeof value.project === 'string' ? value.project : undefined,
  };
}

function shapeFailure(path: readonly PropertyKey[], message: string): BriefFailure {
  const where = path.length === 0 ? 'the brief' : path.map(String).join('.');
  return { code: 'shape_invalid', message: `${where}: ${message}` };
}

/** Are a piece's citations within their limit, so their ids are looked up? */
const citationsLookedUp = (piece: CheckedPiece) =>
  piece.related_records.length <= MAX_RELATED_RECORDS;

/** The action prompt, when it is set and within its limit, so its ids are looked up. */
const promptLookedUp = (piece: CheckedPiece) =>
  piece.action_prompt !== null && codePointLength(piece.action_prompt) <= MAX_ACTION_PROMPT
    ? piece.action_prompt
    : undefined;

/**
 * Every citable id the brief's checkable pieces cite or name in an action
 * prompt: what must resolve. A field over its limit is refused on length and
 * its ids are not looked up, and neither are any when the brief has too many
 * pieces, so the set is bounded by the limits.
 */
export function idsToResolve(reading: BriefReading, projectKeys: ReadonlySet<string>): Set<string> {
  const ids = new Set<string>();
  if (reading.pieces.length > MAX_PIECES) {
    return ids;
  }
  for (const { piece } of reading.pieces) {
    if (piece === undefined) {
      continue;
    }
    if (citationsLookedUp(piece)) {
      for (const id of piece.related_records) {
        ids.add(id);
      }
    }
    for (const id of recordIdsIn(promptLookedUp(piece) ?? '', projectKeys)) {
      ids.add(id);
    }
  }
  return new Set([...ids].filter(isCitableId));
}

type Report = (code: BriefFailureCode, message: string, field?: string) => void;

/** Whether the store was asked which ids resolve; it is not for a brief with too many pieces. */
type Resolution = { lookedUp: boolean; resolvable: ReadonlySet<string> };

/** A writer's text field: the fields the checks read as prose. */
type TextField = 'title' | 'brief' | 'action_statement' | 'action_prompt';

/**
 * A text field is not blank, holds no hidden character (a format character,
 * a control character other than a line break or a tab, or half of a character
 * cut in two, which a reader cannot see but a model reads), and is within its limit.
 */
function checkWriting(report: Report, field: TextField, text: string, max: number) {
  if (isBlankText(text)) {
    report(`${field}_blank`, `The ${field} is blank.`, field);
    return;
  }
  if (hasHiddenCharacters(text)) {
    report(
      `${field}_invisible`,
      `The ${field} holds hidden characters (format or control characters, such as zero-width characters or an emoji joined by one, or half of a character cut in two).`,
      field,
    );
  }
  if (codePointLength(text) > max) {
    report(`${field}_too_long`, `The ${field} is over ${String(max)} characters.`, field);
  }
}

function checkText(
  report: Report,
  field: 'title' | 'brief',
  text: string,
  max: number,
  idsInProse: readonly string[],
) {
  checkWriting(report, field, text, max);
  if (idsInProse.length > 0) {
    report(
      `id_in_${field}`,
      `The ${field} names ${idsInProse.join(', ')}; ids belong in related_records.`,
      field,
    );
  }
}

function checkAction(report: Report, piece: CheckedPiece, projectKeys: ReadonlySet<string>) {
  const { action_prompt: prompt, action_statement: statement } = piece;
  if ((statement === null) !== (prompt === null)) {
    report(
      'action_unpaired',
      'action_statement and action_prompt are both set or both null.',
      'action_statement',
    );
  }
  if (statement !== null) {
    checkWriting(report, 'action_statement', statement, MAX_ACTION_STATEMENT);
    const ids = recordIdsIn(statement, projectKeys);
    if (ids.length > 0) {
      report(
        'id_in_action_statement',
        `The action_statement names ${ids.join(', ')}.`,
        'action_statement',
      );
    }
  }
  if (prompt !== null) {
    checkWriting(report, 'action_prompt', prompt, MAX_ACTION_PROMPT);
  }
}

function checkPromptIds(
  report: Report,
  piece: CheckedPiece,
  projectKeys: ReadonlySet<string>,
  { lookedUp, resolvable }: Resolution,
) {
  for (const id of new Set(recordIdsIn(promptLookedUp(piece) ?? '', projectKeys))) {
    if (!isCitableId(id)) {
      report(
        'action_prompt_id_not_citable',
        `The action_prompt names ${id}, which cannot be cited.`,
        'action_prompt',
      );
    } else if (lookedUp && !resolvable.has(id)) {
      report(
        'action_prompt_id_unresolved',
        `The action_prompt names ${id}, which is not a record in an active project.`,
        'action_prompt',
      );
    }
  }
}

function checkCitations(report: Report, piece: CheckedPiece, { lookedUp, resolvable }: Resolution) {
  const cited = piece.related_records;
  if (cited.length === 0) {
    report('related_records_empty', 'A piece cites at least one record.', 'related_records');
  } else if (!citationsLookedUp(piece)) {
    report(
      'related_records_too_many',
      `A piece cites at most ${String(MAX_RELATED_RECORDS)} records.`,
      'related_records',
    );
    return;
  }
  const seen = new Set<string>();
  for (const id of cited) {
    if (seen.has(id)) {
      report('related_record_duplicate', `${id} is cited twice.`, 'related_records');
      continue;
    }
    seen.add(id);
    if (!isCitableId(id)) {
      report(
        'related_record_not_citable',
        `${id} is not the id of a record that can be cited.`,
        'related_records',
      );
    } else if (lookedUp && !resolvable.has(id)) {
      report(
        'related_record_unresolved',
        `${id} is not a record in an active project.`,
        'related_records',
      );
    }
  }
}

function checkPiece(
  piece: CheckedPiece,
  position: number,
  projectKeys: ReadonlySet<string>,
  resolution: Resolution,
): BriefFailure[] {
  const failures: BriefFailure[] = [];
  const report: Report = (code, message, field) =>
    failures.push(
      field === undefined
        ? { code, message, piece: position }
        : { code, field, message, piece: position },
    );
  checkText(report, 'title', piece.title, MAX_TITLE, recordIdsIn(piece.title, projectKeys));
  checkText(report, 'brief', piece.brief, MAX_BRIEF, recordIdsIn(piece.brief, projectKeys));
  checkAction(report, piece, projectKeys);
  checkCitations(report, piece, resolution);
  checkPromptIds(report, piece, projectKeys, resolution);
  return failures;
}

/**
 * Check a brief already read for `context.project`. Every failure is reported:
 * the shape failures, and the checks on every piece whose own shape parses.
 */
export function checkBrief(reading: BriefReading, context: BriefContext): BriefValidation {
  const failures: BriefFailure[] = [...reading.failures];
  if (reading.project !== undefined && reading.project !== context.project) {
    failures.push({
      code: 'project_mismatch',
      field: 'project',
      message: `The brief is for ${reading.project}, not ${context.project}.`,
    });
  }
  const lookedUp = reading.pieces.length <= MAX_PIECES;
  if (!lookedUp) {
    failures.push({
      code: 'too_many_pieces',
      message: `A brief has at most ${String(MAX_PIECES)} pieces.`,
    });
  }
  const resolution = { lookedUp, resolvable: context.resolvable };
  for (const { failures: shape, piece, position } of reading.pieces) {
    failures.push(...shape);
    if (piece !== undefined) {
      failures.push(...checkPiece(piece, position, context.projectKeys, resolution));
    }
  }
  if (failures.length === 0 && reading.brief !== undefined) {
    return { brief: reading.brief, ok: true };
  }
  return { failures, ok: false };
}

/** Read and check an unparsed brief for `context.project`. */
export function validateDailyBrief(value: unknown, context: BriefContext): BriefValidation {
  return checkBrief(readBrief(value), context);
}
