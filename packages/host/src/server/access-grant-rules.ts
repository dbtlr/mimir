import { MimirError } from '@mimir/contract';
import type {
  EngineMethods,
  EngineNode,
  EngineOutput,
  engineSchemas,
  EngineTree,
  GuidanceDraftInput,
} from '@mimir/contract';
import { outlineRecordIds, parseIdentity, projectNotFound } from '@mimir/core';
import type { z } from 'zod';

import { scopedSet } from './project-scope';
import type { ProjectScope } from './project-scope';

/*
 * What an access grant may do with each Engine method, in one table. A method
 * the table does not name is refused, and the type refuses to compile without
 * it. Whether a method writes is the contract's own `kind`, so it is not
 * repeated here.
 */

export type EngineMethod = keyof EngineMethods;
/** A method's input as its contract schema parses it. */
export type ParsedInput<K extends EngineMethod> = z.output<(typeof engineSchemas)[K]['input']>;

type Names = readonly (string | null | undefined)[];

/** A call's fields, or only some of them, as they were sent. */
type SentFields = Readonly<Record<string, unknown>>;

/** The store's own reads a rule makes when the Engine's method cannot be told what a grant sees. */
export type GrantReads = {
  /** The Engine's `search`, with an id's links only from the projects `linksFrom` accepts. */
  search: (
    input: ParsedInput<'search'>,
    linksFrom: (project: string) => boolean,
  ) => Promise<EngineOutput<'search'>>;
};

type AllowedRule<K extends EngineMethod> = {
  deviceOnly?: boolean;
  /** Every project key and record id the input names; each must be in the grant. */
  names: (input: ParsedInput<K>) => Names;
  /**
   * What the call does that only a manage grant may, in the words of its refusal;
   * undefined when a write grant may make it. It is also asked about one field at
   * a time, to decide what the tools list.
   */
  manages?: (sent: SentFields) => string | undefined;
  /** The Scratchpad the input names, whose id carries no project key. */
  pad?: (input: ParsedInput<K>) => string;
  /** How the call runs when it is not the Engine's own method. */
  run?: (reads: GrantReads, input: ParsedInput<K>, scope: ProjectScope) => Promise<EngineOutput<K>>;
  /** The answer as the grant may see it. */
  redact: (scope: ProjectScope, output: EngineOutput<K>) => EngineOutput<K>;
};
/** Refused for every grant, with the hint that says why. */
type RefusedRule = { refused: string };
export type GrantRule<K extends EngineMethod> = AllowedRule<K> | RefusedRule;

/** The refusal for a name outside the grant: the one a project or record that does not exist gets. */
export function doesNotExist(name: string): MimirError {
  return parseIdentity(name)?.kind === 'project'
    ? projectNotFound(name)
    : new MimirError('not_found', `${name} doesn't exist`);
}

const OPERATORS_BRIEFS: RefusedRule = {
  refused: 'briefs are written by the host for the operator',
};
const OPERATORS_INBOX: RefusedRule = { refused: 'the inbox and its marks belong to the operator' };

const OPERATORS_RULING: RefusedRule = {
  refused:
    "a ruling on a guidance change (approve, send back, or decline) is the operator's; withdraw takes a change back before it awaits one",
};

const OPERATORS_EXCEPTION: RefusedRule = {
  refused:
    "an exception, which lets one task depart from a rule, is the operator's; check_task records that a task fits",
};

const byId = (input: { id: string }): Names => [input.id];
const byIds = (input: { ids: string[] }): Names => input.ids;
const byProject = (input: { project: string }): Names => [input.project];
const byTask = (input: { task: string }): Names => [input.task];

/** For an answer that names no record outside the ones the input named and their own project. */
const unchanged = <T>(_scope: ProjectScope, output: T): T => output;
const asNode = <T extends EngineOutput<'getNode'> | Omit<EngineTree, 'children'>>(
  scope: ProjectScope,
  output: T,
): T => scope.notes(scope.node(output));
const asNodes = (scope: ProjectScope, output: EngineNode[]): EngineNode[] =>
  output.map((node) => asNode(scope, node));
const asTree = (scope: ProjectScope, output: EngineTree): EngineTree => {
  const { children, ...node } = scope.tree(output);
  return { ...scope.notes(node), children: children.map((child) => asTree(scope, child)) };
};
const asArtifact = <T extends EngineOutput<'getArtifact'>>(scope: ProjectScope, output: T): T =>
  scope.links(output);
const asSeed = <T extends EngineOutput<'seedCreate'>>(scope: ProjectScope, output: T): T =>
  scope.seed(output);
const asNodeOrSeed = (scope: ProjectScope, output: EngineOutput<'park'>): EngineOutput<'park'> =>
  'spawned' in output ? scope.seed(output) : asNode(scope, output);
const asNodeSet = (scope: ProjectScope, output: EngineOutput<'list'>): EngineOutput<'list'> => ({
  ...output,
  items: asNodes(scope, output.items),
});
/** A list that spans boards holds only the granted ones. */
const asProjects = (
  scope: ProjectScope,
  output: EngineOutput<'projects'>,
): EngineOutput<'projects'> =>
  asNodes(
    scope,
    output.filter((project) => scope.has(project.id)),
  );

/** The filter fields whose values are record ids. */
const ID_FILTER_FIELDS: ReadonlySet<string> = new Set(['id', 'parent', 'upstream']);
/** The ids a query's filters name; an `in` value is comma-separated, and no id holds a comma. */
const filterNames = (input: ParsedInput<'list'> | ParsedInput<'next'>): string[] =>
  (input.filters ?? [])
    .filter(({ field }) => ID_FILTER_FIELDS.has(field))
    .flatMap(({ value }) => (value ?? '').split(','))
    .map((token) => token.trim())
    .filter((token) => token !== '');

/**
 * An id query answers with the record and its newest links on any board, up to
 * a cap, so the read is told which boards the grant sees: foreign links left
 * out after the cap would displace the project's own. The filter on the answer
 * is only a guard.
 */
async function search(
  { search: read }: GrantReads,
  input: ParsedInput<'search'>,
  scope: ProjectScope,
): Promise<EngineOutput<'search'>> {
  const found = await read({ ...input, query: scope.textQuery(input.query) }, scope.has);
  return scopedSet(
    found,
    found.items.filter((hit) => scope.has(hit.project)),
  );
}

/** The project fields that say how the board runs. A write grant edits only the prose beside them. */
const PROJECT_SETTINGS = [
  'briefed',
  'name',
  'pinned',
  'remote',
] as const satisfies readonly (keyof ParsedInput<'updateProject'>)[];

function changesSetting(sent: SentFields): string | undefined {
  const setting = PROJECT_SETTINGS.find((field) => sent[field] !== undefined);
  return setting === undefined ? undefined : `change a project's ${setting}`;
}

/** Every record one guidance draft names. */
const draftNames = (draft: GuidanceDraftInput): Names => [
  draft.rule,
  draft.replaces,
  ...(draft.related ?? []),
  ...(draft.sources ?? []),
];

/** A Scratchpad method that names its pad and nothing else. */
const onPad = {
  names: (): Names => [],
  pad: (input: { id: string }) => input.id,
  redact: unchanged,
};
/** A method on one task or container that answers with it. */
const onNode = { names: byId, redact: asNode };
const onSeed = { names: byId, redact: asSeed };
const asChange = (
  scope: ProjectScope,
  output: EngineOutput<'getGuidanceChange'>,
): EngineOutput<'getGuidanceChange'> => scope.guidanceChange(output);
const onChange = { names: byId, redact: asChange };
/** A method on one record whose answer names only its own project's records. */
const onRecord = { names: byId, redact: unchanged };

export const GRANT_RULES: { readonly [K in EngineMethod]: GrantRule<K> } = {
  abandon: onNode,
  agreement: { names: byId, redact: unchanged },
  annotate: onNode,
  archive: { ...onNode, manages: () => 'archive a project' },
  artifacts: {
    names: byProject,
    redact: (scope, output) => ({ ...output, items: output.items.map(scope.links) }),
  },
  attach: { names: (input) => [input.project, ...(input.links ?? [])], redact: asArtifact },
  block: onNode,
  checkTask: {
    names: (input) => [input.id, ...(input.relies_on ?? [])],
    redact: unchanged,
  },
  confirm: onRecord,
  create: {
    manages: ({ type }) => (type === 'project' ? 'create a project' : undefined),
    names: (input) => {
      if (input.type === 'project') {
        return [];
      }
      return input.type === 'task' ? [input.parent, input.upstream] : [input.parent];
    },
    redact: asNode,
  },
  // Every record whose id or title the answer shows is one the outline names.
  createOutline: { names: outlineRecordIds, redact: unchanged },
  decide: {
    names: (input) => [input.project, input.delivery, ...(input.tasks ?? [])],
    redact: unchanged,
  },
  decisionUpdate: {
    names: (input) => [input.id, input.delivery, ...(input.tasks ?? []), ...(input.untasks ?? [])],
    redact: unchanged,
  },
  decisions: { names: (input) => [input.project, input.delivery], redact: unchanged },
  deliveries: { names: byProject, redact: unchanged },
  deliveryAbandon: onRecord,
  deliveryBlock: onRecord,
  deliveryCreate: {
    names: (input) => [input.phase, ...(input.tasks ?? [])],
    redact: unchanged,
  },
  deliveryDecline: { names: byId, redact: (scope, output) => scope.delivery(output) },
  deliveryLand: onRecord,
  deliveryLimitation: { names: byId, redact: (scope, output) => scope.delivery(output) },
  deliveryPark: onRecord,
  deliveryReturn: onRecord,
  deliverySince: { names: byId, redact: (scope, output) => scope.deliverySince(output) },
  deliveryStart: onRecord,
  deliverySubmit: onRecord,
  deliveryUnblock: onRecord,
  deliveryUnpark: onRecord,
  deliveryUpdate: {
    names: (input) => [input.id, ...(input.follow_ups ?? []), ...(input.unfollow_ups ?? [])],
    redact: (scope, output) => scope.delivery(output),
  },
  depend: { names: (input) => [input.id, ...input.on], redact: asNode },
  done: onNode,
  exceptTask: OPERATORS_EXCEPTION,
  getArtifact: { names: byId, redact: asArtifact },
  getBrief: OPERATORS_BRIEFS,
  getDecision: onRecord,
  getDelivery: { names: byId, redact: (scope, output) => scope.delivery(output) },
  getGuidanceChange: onChange,
  getGuidanceRule: onRecord,
  getNode: onNode,
  getSeed: { names: byId, redact: (scope, output) => scope.seedDetail(output) },
  groom: { names: byIds, redact: asNodes },
  // Every record a rule, a version, or a draft names is in the rule's own project. Only a
  // change's follow-ups can name a seed of another one.
  guidanceAnswer: onChange,
  guidanceApprove: OPERATORS_RULING,
  guidanceChanges: { names: byProject, redact: unchanged },
  guidanceDecline: OPERATORS_RULING,
  guidanceDraft: { names: (input) => [input.id, ...draftNames(input.draft)], redact: asChange },
  guidanceEditChange: onChange,
  guidanceEditRule: {
    names: (input) => [
      input.id,
      ...(input.relate ?? []),
      ...(input.unrelate ?? []),
      ...(input.source ?? []),
      ...(input.unsource ?? []),
    ],
    redact: unchanged,
  },
  guidanceFinishCheck: onChange,
  guidanceFollowUps: {
    names: (input) => [input.id, ...(input.follow_ups ?? []), ...(input.unfollow_ups ?? [])],
    redact: asChange,
  },
  guidanceOpen: {
    names: (input) => [input.project, ...input.drafts.flatMap(draftNames)],
    redact: asChange,
  },
  guidanceRemove: { names: (input) => [input.id, input.rule], redact: asChange },
  guidanceRules: {
    names: (input) => [input.project, input.related, input.replaces],
    redact: unchanged,
  },
  guidanceSearch: { names: byProject, redact: unchanged },
  guidanceSendBack: OPERATORS_RULING,
  guidanceStartCheck: onChange,
  guidanceWithdraw: onChange,
  inbox: OPERATORS_INBOX,
  inboxDismiss: OPERATORS_INBOX,
  inboxRead: OPERATORS_INBOX,
  itemAdd: { names: byTask, redact: unchanged },
  itemCheck: { names: byTask, redact: unchanged },
  itemDrop: { names: byTask, redact: unchanged },
  latestBrief: OPERATORS_BRIEFS,
  list: { names: (input) => [input.project, ...filterNames(input)], redact: asNodeSet },
  markBriefRead: OPERATORS_BRIEFS,
  move: { names: (input) => [input.id, input.to], redact: asNode },
  next: {
    names: (input) => [input.project, input.delivery, ...filterNames(input)],
    redact: asNodeSet,
  },
  overturn: onRecord,
  overview: { names: byProject, redact: (scope, output) => scope.overview(output) },
  // One Markdown document: a reference to another board inside its prose cannot be redacted.
  packedPage: OPERATORS_BRIEFS,
  park: { names: byId, redact: asNodeOrSeed },
  progress: { names: byId, redact: unchanged },
  projects: { names: () => [], redact: asProjects },
  projectsByRemote: { names: () => [], redact: asProjects },
  queue: onNode,
  recordAgreement: {
    deviceOnly: true,
    names: (input) => [
      ...input.members.map((member) => member.id),
      ...(input.authorize ?? []),
      input.delivery,
    ],
    redact: unchanged,
  },
  recordProgress: { names: byId, redact: unchanged },
  reopen: onNode,
  reorder: {
    names: (input) => ('ref' in input ? [input.id, input.ref] : [input.id]),
    redact: asNode,
  },
  return: onNode,
  saveBrief: OPERATORS_BRIEFS,
  scratchAgendaAdd: onPad,
  scratchAgendaComplete: onPad,
  scratchAgendaSupersede: onPad,
  scratchCheckpoint: onPad,
  scratchCreate: {
    names: (input) => [input.project, ...(input.anchors ?? [])],
    redact: unchanged,
  },
  scratchDiscard: onPad,
  scratchFreeze: { ...onPad, redact: asArtifact },
  scratchGet: onPad,
  scratchList: { names: byProject, redact: unchanged },
  scratchUpdate: { ...onPad, names: (input) => input.anchors ?? [] },
  search: { names: byProject, redact: unchanged, run: search },
  seedCreate: {
    // A blank requester means none, as the Engine reads it.
    names: (input) => [input.project, input.requester === '' ? null : input.requester],
    redact: asSeed,
  },
  seedPark: onSeed,
  seedPromote: {
    names: (input) => [input.id, input.link, input.parent],
    redact: (scope, output) => ({ ...output, seed: scope.seed(output.seed) }),
  },
  seedReject: onSeed,
  seedResolve: onSeed,
  seedUnpark: onSeed,
  seedUpdate: onSeed,
  seeds: {
    names: (input) => [input.project, input.requester],
    redact: (scope, output) => output.map(scope.seed),
  },
  stage: onNode,
  start: onNode,
  status: onRecord,
  submit: onNode,
  tag: { names: byIds, redact: unchanged },
  taskGuidance: onRecord,
  tree: { names: byId, redact: asTree },
  triage: { names: (input) => [input.board], redact: (scope, output) => scope.triage(output) },
  unarchive: { ...onNode, manages: () => 'restore a project' },
  unblock: onNode,
  undepend: { names: (input) => [input.id, ...input.on], redact: asNode },
  unpark: { names: byId, redact: asNodeOrSeed },
  unqueue: onNode,
  untag: { names: byIds, redact: unchanged },
  update: { names: (input) => [input.id, input.delivery, input.upstream], redact: asNode },
  updateArtifact: { names: byId, redact: asArtifact },
  updateProject: { ...onNode, manages: changesSetting },
  // The read alone. The save is the console's, in a namespace no grant reaches.
  workflow: { names: byProject, redact: unchanged },
};

/** What a call to `method` does that only a manage grant may, or undefined. */
export function managedPart(method: EngineMethod, sent: SentFields): string | undefined {
  // A method missing from the table is refused by its caller, whatever it does.
  const rule: GrantRule<EngineMethod> | undefined = GRANT_RULES[method];
  return rule === undefined || 'refused' in rule ? undefined : rule.manages?.(sent);
}
