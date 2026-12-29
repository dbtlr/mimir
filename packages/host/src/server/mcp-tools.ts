import {
  DECISION_LIFECYCLE_VALUES,
  DELIVERY_OP_FACTS,
  GUIDANCE_CHANGE_LIFECYCLE_VALUES,
  GUIDANCE_RULE_STATE_VALUES,
  OP_FACTS,
  PRIORITY_VALUES,
  SEED_STATUS_SELECTOR_VALUES,
  SIZE_VALUES,
  STATUS_SELECTOR_VALUES,
} from '@mimir/contract';
import type { DeliveryVerb, UniformVerb } from '@mimir/contract';
import { isScratchpadId, parseIdentity, QUERY_FIELDS } from '@mimir/core';

import {
  agreementText,
  artifactText,
  artifactWritten,
  artifactsText,
  changesText,
  changeText,
  decisionText,
  decisionsText,
  deliveriesText,
  dependencyWritten,
  deliverySinceText,
  deliveryText,
  discardedText,
  groomedText,
  itemText,
  nodeOrSeedWritten,
  nodeText,
  nodeWritten,
  outlineText,
  overviewText,
  progressText,
  projectsText,
  projectWritten,
  promotedText,
  ruleSearchText,
  rulesText,
  ruleText,
  scratchpadText,
  scratchpadWritten,
  scratchpadsText,
  searchText,
  seedText,
  seedWritten,
  seedsText,
  statusText,
  taggedText,
  taskCheckedText,
  taskGuidanceText,
  tasksText,
  treeText,
  triageText,
  untaggedText,
  workflowText,
} from './mcp-answers';
import { operation } from './mcp-catalog';
import type { Args, CatalogTool, FieldDoc } from './mcp-catalog';
import type { JsonSchema } from './mcp-schema';

/*
 * Tools grouped by what an agent wants to do. `help` is made from this table
 * in mcp-listing.ts. Each operation names an Engine method. Its contract schema
 * supplies the fields and this table supplies the words.
 */

const words = (values: readonly string[]): string => values.join(', ');

/** What a task verb claims, with the move the Engine makes. */
function taskMove(verb: Exclude<UniformVerb, 'archive' | 'unarchive'>): string {
  const { summary, transition } = OP_FACTS[verb];
  return transition.axis === 'hold'
    ? `${summary} (hold ${transition.from} -> ${transition.to})`
    : `${summary} (${transition.from.join(' or ')} -> ${transition.to})`;
}

/** The move a delivery verb makes. */
function deliveryMove(verb: DeliveryVerb): string {
  const { axis, from, to } = DELIVERY_OP_FACTS[verb];
  return `(${axis === 'hold' ? 'hold ' : ''}${from.join(' or ')} -> ${to})`;
}

const PROJECT = 'Project key, such as ENG.';
const TIME_ZONE =
  'IANA zone, such as Europe/Oslo, for printed times and bare dates. Without it, times are UTC and a bare date is refused.';
const HANDLES = {
  branch: 'Git branch of the work.',
  harness: 'Your agent program, such as claude or codex.',
  host: 'Machine the work runs on.',
  session: 'Your session id, so someone can resume the work.',
};
/** A project's Git remote, which decides the checkouts it belongs to. */
const REMOTE = 'project: Git remote whose checkouts bind to it.';
const PLAIN_PRIORITY = `One of ${words(PRIORITY_VALUES)}.`;
const PLAIN_SIZE = `One of ${words(SIZE_VALUES)}.`;
/** Conditions on tasks. Only `list` spells out the fields, so the tools do not repeat them. */
const filtersOn = (field: string): FieldDoc => ({
  fields: { field, value: 'Comma-separated for in and not-in; null for has and missing.' },
  text: 'Conditions that must all hold. Dates are zoned timestamps, or YYYY-MM-DD with timeZone.',
});
const VERDICTS = 'Keep tasks a verdict holds for, or with negate true, does not.';

const PROJECTS: CatalogTool = {
  fields: { remote: 'Only projects of this Git remote.', status: 'Default active.' },
  name: 'projects',
  operations: {
    all: operation('projects', {
      example: {},
      says: 'List the projects you can reach.',
      text: projectsText,
      withheld: ['facets'],
    }),
    remote: operation('projectsByRemote', {
      example: { remote: 'git@github.com:acme/engine.git' },
      says: 'With remote: list the active projects of one Git repository.',
      text: projectsText,
      withheld: ['facets'],
    }),
  },
  pick: ({ remote }) => (remote === undefined ? 'all' : 'remote'),
  summary: 'List the projects you can reach, by key.',
};

const OVERVIEW: CatalogTool = {
  fields: { project: PROJECT, timeZone: TIME_ZONE },
  name: 'overview',
  operations: {
    overview: operation('overview', {
      example: { project: 'ENG' },
      says: 'Read where a project stands.',
      text: overviewText,
      // It moves only the clock that staleness is judged by, not the rest of the answer.
      withheld: ['asOf'],
      zoned: true,
    }),
  },
  pick: () => 'overview',
  summary:
    'Show where one project stands: direction, work in flight, ready and waiting tasks, recent sessions, and what needs care.',
};

const NEXT: CatalogTool = {
  fields: {
    delivery: 'Only this delivery’s members, which are otherwise left out.',
    facets: 'More to show on each task.',
    filters: filtersOn('Such as grooming, tag, or parent; the list tool names every field.'),
    limit: 'Most tasks to list.',
    priority: 'Only this priority.',
    project: PROJECT,
    q: 'Text in the title or id.',
    size: 'Only this size.',
    timeZone: TIME_ZONE,
    verdicts: VERDICTS,
    within: 'With delivery: ignore waits outside it, and name them.',
  },
  name: 'next',
  operations: {
    next: operation('next', {
      example: { limit: 5, project: 'ENG' },
      says: 'List tasks that are free to start, first to take first.',
      text: tasksText('limit'),
      zoned: true,
    }),
  },
  pick: () => 'next',
  summary: "List a project's ready tasks in the order to take them.",
};

const LIST: CatalogTool = {
  fields: {
    classes: 'Any of these classes.',
    dates:
      'Conditions on created_at. value is a zoned timestamp, or YYYY-MM-DD with timeZone; on takes only a date.',
    delivery: 'Only decisions of this delivery.',
    facets: 'More to show on each task.',
    filters: filtersOn(`One of ${words(Object.keys(QUERY_FIELDS))}.`),
    lifecycle: `Default open. One of ${words(GUIDANCE_CHANGE_LIFECYCLE_VALUES)}, all.`,
    limit: 'Most records to list.',
    linked: 'true for only decisions linked to a live or done task.',
    offset: 'Records to skip.',
    priority: 'Only this priority.',
    project: PROJECT,
    q: 'Text in the title. For tasks, also an id.',
    related: 'Only rules related to this one.',
    replaces: 'Only rules that took over from this one.',
    requester: 'Only seeds this project asked for.',
    ruleKind: 'Only rules of this kind.',
    size: 'Only this size.',
    sort: 'By creation; default asc.',
    state: `Default in_force. One of ${words(GUIDANCE_RULE_STATE_VALUES)}, all.`,
    status: {
      schema: { items: { type: 'string' }, type: ['string', 'array'] },
      text: `tasks: one or a list of ${words(STATUS_SELECTOR_VALUES)}; default live. seeds: one of ${words(SEED_STATUS_SELECTOR_VALUES)}; default live. decisions: one of ${words(DECISION_LIFECYCLE_VALUES)}, all; default provisional.`,
    },
    tag: 'Only records with this tag.',
    timeZone: TIME_ZONE,
    verdicts: VERDICTS,
  },
  name: 'list',
  operations: {
    artifacts: operation('artifacts', {
      example: { limit: 10, project: 'ENG', tag: 'session_summary' },
      says: 'Documents kept with the work, newest first. Read a body with get.',
      text: artifactsText,
    }),
    changes: operation('guidanceChanges', {
      example: { project: 'ENG' },
      says: 'Drafted changes to the project’s rules, oldest first.',
      text: changesText,
      zoned: true,
    }),
    decisions: operation('decisions', {
      example: { project: 'ENG', status: 'provisional' },
      says: 'Answers recorded so work could go on, oldest first.',
      text: decisionsText,
      zoned: true,
    }),
    deliveries: operation('deliveries', {
      example: { project: 'ENG' },
      says: 'Attempts to deliver a phase, oldest first.',
      text: deliveriesText,
      zoned: true,
    }),
    rules: operation('guidanceRules', {
      example: { project: 'ENG' },
      renamed: { kind: 'ruleKind' },
      says: 'What the project has settled for all of its work, by kind. Read the wording with get.',
      text: rulesText,
      zoned: true,
    }),
    scratchpads: operation('scratchList', {
      example: { project: 'ENG' },
      says: 'Live working notes of unfinished episodes.',
      text: scratchpadsText,
    }),
    seeds: operation('seeds', {
      example: { project: 'ENG', status: 'new' },
      says: 'Ideas, bugs, and requests nobody has committed to yet.',
      text: seedsText,
    }),
    tasks: operation('list', {
      example: { project: 'ENG', status: ['in_progress', 'under_review'] },
      says: 'Tasks in rank order, or by when they finished. A filter on type lists phases and initiatives.',
      text: tasksText('offset'),
      zoned: true,
    }),
  },
  selector: 'kind',
  summary: "List a project's records of one kind.",
};

/** The kinds of id that have a read of their own, under the same name. */
const RECORD_KINDS: ReadonlySet<string> = new Set([
  'artifact',
  'decision',
  'guidance_change',
  'guidance_rule',
  'seed',
]);

/** Which read an id asks for: ids name their own kind. */
function pickRecord({ id, since, view }: Args): string {
  if (
    view === 'agreement' ||
    view === 'progress' ||
    view === 'status' ||
    view === 'guidance' ||
    view === 'workflow'
  ) {
    return view;
  }
  if (typeof id !== 'string') {
    return 'work';
  }
  if (isScratchpadId(id)) {
    return 'scratchpad';
  }
  const kind = parseIdentity(id)?.kind;
  if (kind === 'delivery') {
    return since === undefined ? 'delivery' : 'changes';
  }
  return kind !== undefined && RECORD_KINDS.has(kind) ? kind : 'work';
}

const GET: CatalogTool = {
  fields: {
    draft: 'Rule: true to add the draft an open change holds, which is not in force.',
    facets: 'The parts to read in place of the usual ones, such as history.',
    history:
      'Rule or change: true to add its history, and a rule’s versions or a change’s removed drafts and the text each check read. With view guidance: every check of the task. With view agreement: all recorded answers. With view progress: all steps and attempts, oldest first. With view workflow: when each revision was saved. Seed: false to leave its history out.',
    id: 'ENG-12 (task, phase, initiative), ENG (project), ENG-a1 (artifact), ENG-s1 (seed), ENG-d1 (delivery), ENG-q1 (decision), ENG-g1 (rule), ENG-c1 (change to the rules), or a scratchpad UUID.',
    revision: 'With view workflow: an earlier revision’s number, or 0 for the defaults.',
    since: 'Also list what changed after this zoned timestamp. Pass the answer’s as_of next time.',
    timeZone: TIME_ZONE,
    version: 'Rule: an earlier version’s number.',
    view: 'status for only the status and the counts under it. guidance for how a task stands against the rules in force. agreement for task or delivery approval, permission to start and who merges. progress for the workflow step, roles and results. workflow for a project’s workflow settings.',
  },
  name: 'get',
  operations: {
    agreement: operation('agreement', {
      example: { id: 'ENG-12', view: 'agreement' },
      picks: { view: { enum: ['agreement'], type: 'string' } },
      says: 'Read a task or delivery’s agreement, the approved and current text, each task’s version, changes and next action.',
      text: agreementText,
      zoned: true,
    }),
    artifact: operation('getArtifact', {
      example: { id: 'ENG-a1' },
      fixed: { content: true },
      says: 'ENG-a1: an artifact with its body.',
      text: artifactText,
      zoned: true,
    }),
    changes: operation('deliverySince', {
      example: { id: 'ENG-d1', since: '2026-11-16T09:00:00Z' },
      says: 'ENG-d1 with since: the delivery and each event after that instant.',
      text: deliverySinceText,
      zoned: true,
    }),
    decision: operation('getDecision', {
      example: { id: 'ENG-q1' },
      says: 'ENG-q1: a decision, its options by number, and its history.',
      text: decisionText,
      zoned: true,
    }),
    delivery: operation('getDelivery', {
      example: { id: 'ENG-d1' },
      says: 'ENG-d1: a delivery with its members, findings, and history.',
      text: deliveryText,
      zoned: true,
    }),
    guidance: operation('taskGuidance', {
      example: { id: 'ENG-12', view: 'guidance' },
      picks: { view: { enum: ['guidance'], type: 'string' } },
      says: 'With view guidance: the title and description a check of the task covers, what it was last checked against, the words of each rule that changed since, and the numbers its next check names.',
      text: taskGuidanceText,
      zoned: true,
    }),
    guidance_change: operation('getGuidanceChange', {
      example: { id: 'ENG-c1' },
      says: 'ENG-c1: a change to the rules: where it stands, each draft with the edit number its next save needs, and each check with its findings.',
      text: changeText,
      zoned: true,
    }),
    guidance_rule: operation('getGuidanceRule', {
      example: { id: 'ENG-g1' },
      says: 'ENG-g1: a rule’s version in force. A rule not in force gives its state and how to read the rest.',
      text: ruleText,
      zoned: true,
    }),
    progress: operation('progress', {
      example: { id: 'ENG-d1', view: 'progress' },
      picks: { view: { enum: ['progress'], type: 'string' } },
      says: 'Read a task or delivery’s workflow step, review roles, settings revisions, results and next action. Keep the version for the next progress write.',
      text: progressText,
      zoned: true,
    }),
    scratchpad: operation('scratchGet', {
      example: { id: '0d6c3f1e-5b1f-4c57-9d0a-2f6f6f0f8f11' },
      says: 'A scratchpad UUID: the pad, with the updated at its next write needs.',
      text: scratchpadText,
      zoned: true,
    }),
    seed: operation('getSeed', {
      example: { id: 'ENG-s1' },
      fixed: { content: true },
      says: 'ENG-s1: a seed with its description and history.',
      text: seedText,
      zoned: true,
    }),
    status: operation('status', {
      example: { id: 'ENG-1', view: 'status' },
      picks: { view: { enum: ['status'], type: 'string' } },
      says: 'With view status: only the status of a project, initiative, phase, or task.',
      text: statusText,
    }),
    work: operation('getNode', {
      example: { id: 'ENG-12' },
      says: 'ENG-12 or ENG: the whole record, with notes, checklist, links, and dependencies.',
      text: nodeText,
      zoned: true,
    }),
    workflow: operation('workflow', {
      example: { id: 'ENG', view: 'workflow' },
      picks: { view: { enum: ['workflow'], type: 'string' } },
      renamed: { project: 'id' },
      says: 'With view workflow: a project’s workflow settings, each step with its method and extra instructions, and where each value comes from. They are a preview while the workflow is off, and a merge setting is a proposal that grants nothing. Only the operator changes them, in the console.',
      text: workflowText,
      zoned: true,
    }),
  },
  pick: pickRecord,
  summary: 'Read one record by its id. Read a task before you start it.',
};

const TREE: CatalogTool = {
  fields: { id: 'A project key, initiative, or phase.' },
  name: 'tree',
  operations: {
    tree: operation('tree', {
      example: { id: 'ENG' },
      says: 'Read a project or a container as an indented tree of ids, statuses, and titles.',
      text: treeText,
      withheld: ['facets'],
    }),
  },
  pick: () => 'tree',
  summary: 'Show the initiatives, phases, and tasks under a project, initiative, or phase.',
};

/** What \`search\` looks through, picked by the field that names it. */
const searching = (kind: string): { kind: JsonSchema } => ({
  kind: { enum: [kind], type: 'string' },
});

const SEARCH: CatalogTool = {
  fallback: 'records',
  fields: {
    limit: '1 to 100.',
    project: PROJECT,
    query: 'Words, or for records an id. Read a rule by its id with get.',
  },
  name: 'search',
  notes:
    'kind defaults to records. Rules are never among the records: rules searches those in force, and rule_history only past versions, retired rules, and drafts.',
  operations: {
    records: operation('search', {
      example: { project: 'ENG', query: 'retry upload' },
      picks: searching('records'),
      says: 'Find records by words or id. An id also finds the eight newest records that link to it.',
      text: searchText,
    }),
    rule_history: operation('guidanceSearch', {
      example: { project: 'ENG', query: 'trim cells' },
      fixed: { history: true },
      picks: searching('rule_history'),
      says: 'Find text that is not in force. None of it is a rule to follow.',
      text: ruleSearchText,
    }),
    rules: operation('guidanceSearch', {
      example: { project: 'ENG', query: 'trim cells' },
      fixed: { history: false },
      picks: searching('rules'),
      says: 'Find rules in force by words. Read the wording with get.',
      text: ruleSearchText,
    }),
  },
  selector: 'kind',
  summary: "Find a project's tasks, containers, seeds, and artifacts by words or id, or its rules.",
};

const CREATE: CatalogTool = {
  fields: {
    description: 'What it is for and how to tell it is done, in Markdown.',
    externalRef: 'Issue or ticket it mirrors.',
    groomed: 'true when it can be worked without more questions.',
    handles: 'Where work on it will happen: branch, harness, host, session.',
    key: 'project: two to four capital letters, such as ENG, which start each of its ids. It cannot change.',
    name: 'project: what to call it.',
    openEnded: 'true for a container that never finishes.',
    parent: 'initiative: the project key. phase: an initiative. task: a phase or an initiative.',
    priority: 'It never changes the order.',
    remote: REMOTE,
    size: 'medium is about one session.',
    summary: 'One line for lists.',
    tags: 'No commas inside a tag.',
    target: 'Date or milestone it aims for.',
    title: 'A short line.',
    upstream: 'Seed it waits on, such as OPS-s4.',
  },
  managed: { summary: 'File one project, initiative, phase, or task.' },
  name: 'create',
  notes: 'For a phase with its tasks, use create_outline.',
  operations: {
    initiative: operation('create', {
      example: { parent: 'ENG', title: 'Import other formats', type: 'initiative' },
      says: 'File an initiative, which holds phases and tasks.',
      text: nodeWritten('created'),
      type: 'initiative',
    }),
    phase: operation('create', {
      example: { parent: 'ENG-1', title: 'Read CSV', type: 'phase' },
      says: 'File a phase, which holds tasks.',
      text: nodeWritten('created'),
      type: 'phase',
    }),
    project: operation('create', {
      example: {
        key: 'OPS',
        name: 'Operations',
        remote: 'git@github.com:acme/ops.git',
        type: 'project',
      },
      says: 'Create a project, which holds initiatives. Its other settings are changed with edit.',
      text: nodeWritten('created'),
      type: 'project',
    }),
    task: operation('create', {
      example: { parent: 'ENG-2', priority: 'p1', title: 'Parse quoted cells', type: 'task' },
      says: 'File a task: committed work, ranked last. Uncommitted work is a seed.',
      text: nodeWritten('created'),
      type: 'task',
    }),
  },
  selector: 'type',
  summary: 'File one initiative, phase, or task.',
};

const CREATE_OUTLINE: CatalogTool = {
  fields: {
    entries: {
      fields: {
        dependsOn: 'Names in this outline, or ids of existing tasks and containers.',
        groomed: 'task: true when it can be worked without more questions.',
        handles: 'task: where work on it will happen.',
        name: 'Temporary name others use: a lowercase letter, then letters, digits, - or _.',
        openEnded: 'phase: true if it never finishes.',
        parent: 'task: the name of a phase in this outline.',
        priority: `task: ${PLAIN_PRIORITY}`,
        size: `task: ${PLAIN_SIZE}`,
        summary: 'One line for lists.',
        target: 'phase: date or milestone.',
        upstream: 'task: seed it waits on.',
      },
      text: 'The records, in rank order.',
    },
    parent: 'Existing initiative or phase that takes every entry without a parent of its own.',
    preview: 'true to check it and see the tree without writing.',
  },
  name: 'create_outline',
  operations: {
    outline: operation('createOutline', {
      example: {
        entries: [
          { name: 'csv', title: 'Read CSV', type: 'phase' },
          { name: 'parse', parent: 'csv', title: 'Parse quoted cells', type: 'task' },
          { dependsOn: ['parse'], name: 'load', parent: 'csv', title: 'Load rows', type: 'task' },
        ],
        parent: 'ENG-1',
      },
      says: 'File every entry or none. A refusal lists every problem; the answer maps each name to its id.',
      text: outlineText,
    }),
  },
  pick: () => 'outline',
  summary: 'File phases, tasks, and their dependencies in one call, all or nothing.',
};

const EDIT: CatalogTool = {
  fields: {
    id: 'Task, phase, initiative, or project.',
    ...HANDLES,
    briefed: 'project: true for a daily brief, which a paid agent run on the host writes.',
    delivery: 'task: delivery to join; null leaves it.',
    description: 'Replaces the whole text.',
    externalRef: 'task: issue or ticket it mirrors.',
    name: 'project: what to call it.',
    next: 'project or container: its direction, replaced whole.',
    openEnded: 'container: true if it never finishes.',
    pinned: 'project: true to keep it at hand in the console.',
    priority: 'task only.',
    remote: REMOTE,
    size: 'task only.',
    summary: 'One line for lists.',
    target: 'phase: date or milestone.',
    title: 'A short line.',
    upstream: 'task: seed it waits on.',
    workerHarness:
      'Program of a separate worker that owns the whole task, such as claude or codex.',
    workerSession: 'Session of that worker.',
  },
  name: 'edit',
  notes: 'null clears a field. Status moves through task_status.',
  operations: {
    project: operation('updateProject', {
      example: { id: 'ENG', next: 'Finish the CSV phase, then XML.' },
      managedSays:
        'ENG: change the fields you send on a project: its description, direction, name, remote, pin, and daily brief.',
      says: 'ENG: replace a project’s description or direction. Its settings are the operator’s.',
      text: nodeWritten('updated'),
    }),
    work: operation('update', {
      example: { id: 'ENG-12', priority: 'p0', title: 'Parse quoted and empty cells' },
      says: 'ENG-12: change the fields you send on a task, phase, or initiative.',
      text: nodeWritten('updated'),
    }),
  },
  pick: ({ id }) =>
    typeof id === 'string' && parseIdentity(id)?.kind === 'project' ? 'project' : 'work',
  summary: 'Change fields of a task, phase, initiative, or project.',
};

/** One `task_status` action; its fields come from the verb's contract schema. */
const taskVerb = (
  verb: Exclude<UniformVerb, 'archive' | 'park' | 'unarchive' | 'unpark'>,
  did: string,
  example: Args,
  claim = '',
) =>
  operation(verb, {
    example: { id: 'ENG-12', ...example },
    says: `${taskMove(verb)}${claim}`,
    text: nodeWritten(did),
  });

const TASK_STATUS: CatalogTool = {
  fields: {
    id: 'Task; park and unpark also take a seed.',
    on: 'Who can clear it: you (the operator) or others. Default others when the task has an upstream, else you.',
    reason: 'Why, for the next reader.',
    ...HANDLES,
    startExpectation: 'What you last read; the start is refused if the task changed since.',
    workerHarness:
      'Program of a separate worker that owns the whole task, such as claude or codex.',
    workerSession: 'Session of that worker.',
  },
  managed: {
    fields: {
      id: 'Task; park and unpark also take a seed; archive and unarchive take a project.',
    },
    summary:
      'Move a task through its life: start, submit, done, block, and the rest. Also archive and restore a project.',
  },
  name: 'task_status',
  notes:
    'Each action records a claim: make it when it becomes true. done claims the work is complete and verified. To hand finished work to review, submit it.',
  operations: {
    abandon: taskVerb('abandon', 'abandoned', { reason: 'Superseded by ENG-14' }),
    archive: operation('archive', {
      example: { id: 'ENG', reason: 'Shipped and handed over' },
      says: 'Hide a project and refuse every change in it until unarchive restores it (active -> archived). Tasks in other projects stop waiting on it, and the answer names each one that is now ready',
      text: projectWritten('archived'),
    }),
    block: taskVerb('block', 'blocked', { on: 'you', reason: 'Which format wins?' }),
    done: taskVerb(
      'done',
      'completed',
      {},
      '. Claims the work is complete and verified. A delivery member finishes when its delivery lands. Refused while the task was never checked against the rules or a rule changed since: get it with view guidance, compare it and the finished work with the rules, then use check_task. A staged task is not refused, and the answer names what no check covered',
    ),
    park: operation('park', {
      example: { id: 'ENG-12', reason: 'After the release' },
      says: `${taskMove('park')}. A seed is kept and leaves the untriaged list`,
      text: nodeOrSeedWritten('parked'),
    }),
    queue: taskVerb('queue', 'queued', { harness: 'codex', session: 'run-91' }),
    reopen: taskVerb(
      'reopen',
      'reopened',
      { reason: 'The fix missed empty cells' },
      '. Only corrects a wrong end; new work is a new task',
    ),
    return: taskVerb('return', 'returned', { reason: 'Add a test for empty cells' }),
    stage: taskVerb(
      'stage',
      'staged',
      {},
      '. Refused while the task was never checked against the rules or a rule changed since: get it with view guidance, compare it and the finished work with the rules, then use check_task',
    ),
    start: taskVerb(
      'start',
      'started',
      { harness: 'codex', host: 'laptop', session: 's-91' },
      '. Call it before the first change; the handles let someone resume the work. Refused while the task needs a check against the rules: get it with view guidance, then use check_task',
    ),
    submit: taskVerb('submit', 'submitted', {}, '. Claims the work is ready to review'),
    unarchive: operation('unarchive', {
      example: { id: 'ENG' },
      says: 'Restore an archived project (archived -> active)',
      text: projectWritten('restored'),
    }),
    unblock: taskVerb(
      'unblock',
      'unblocked',
      { reason: 'Use CSV' },
      '. The reason is the reply: the answer, or what was done',
    ),
    unpark: operation('unpark', {
      example: { id: 'ENG-12' },
      says: `${taskMove('unpark')}. A seed returns to the untriaged list`,
      text: nodeOrSeedWritten('unparked'),
    }),
    unqueue: taskVerb('unqueue', 'unqueued', { reason: 'Run cancelled' }),
  },
  selector: 'action',
  summary: 'Move a task through its life: start, submit, done, block, and the rest.',
};

const ARRANGE: CatalogTool = {
  fields: {
    id: 'Record to arrange.',
    on: 'Tasks or containers it waits for.',
    position: 'before and after need ref.',
    ref: 'Task to place it beside.',
    to: 'New parent.',
  },
  name: 'arrange',
  operations: {
    depend: operation('depend', {
      example: { id: 'ENG-13', on: ['ENG-12'] },
      says: 'Make a task or container wait for others.',
      text: dependencyWritten('depends on'),
    }),
    move: operation('move', {
      example: { id: 'ENG-13', to: 'ENG-3' },
      says: 'Put a record under another parent in its project.',
      text: nodeWritten('moved'),
    }),
    reorder: operation('reorder', {
      example: { id: 'ENG-13', position: 'before', ref: 'ENG-12' },
      says: 'Change a task’s rank, the order next lists it in.',
      text: nodeWritten('reordered'),
    }),
    undepend: operation('undepend', {
      example: { id: 'ENG-13', on: ['ENG-12'] },
      says: 'Remove dependencies.',
      text: dependencyWritten('has no dependency of its own on'),
    }),
  },
  selector: 'action',
  summary: 'Change where work sits: its parent, its rank, and what it waits for.',
};

const NOTE: CatalogTool = {
  fields: {
    attempt: 'Harness attempt ID for every state except waiting.',
    content: 'The note in Markdown, or the item.',
    id: 'Task, phase, or initiative for a note. Task or delivery for progress.',
    ids: 'Records to change. groom takes tasks; tags also go on projects and artifacts.',
    model: 'Exact model ID when starting a review role.',
    next: 'What the next agent should do.',
    note: 'Required for needs_answers: the open questions.',
    number: 'Item number, from get.',
    provider: 'Authorized provider when starting a review role.',
    reason: 'Why the item is dropped, or why work is waiting, interrupted or uncertain.',
    request_id: 'Unique write ID. Reuse only to retry the identical request.',
    result:
      'Durable result reference on completion. For a reviewer, a findings reference or ‘clean’.',
    role: 'Review role. Omit for the step itself.',
    state:
      'For groom, groomed means ready to work without more questions. For progress, waiting means work has yet to start, interrupted means it stopped without a result and uncertain means its status is unknown.',
    step: 'Workflow step.',
    tags: 'No commas inside a tag.',
    task: 'Task with the checklist.',
    timeZone: TIME_ZONE,
    version: 'Exact version from get with view progress.',
    work_revision: 'Commit ID or durable work reference.',
  },
  name: 'note',
  operations: {
    annotate: operation('annotate', {
      example: { content: 'Empty cells parse as null.', id: 'ENG-12' },
      says: 'Add a lasting note: a choice the task left to you, or what you noticed that a later task may need, with its evidence. Notes are never edited.',
      text: nodeWritten('annotated'),
    }),
    groom: operation('groom', {
      example: { ids: ['ENG-12'], state: 'groomed' },
      says: 'Record whether tasks are understood well enough to work.',
      text: groomedText,
    }),
    item_add: operation('itemAdd', {
      example: { content: 'Cover empty cells', task: 'ENG-12' },
      says: 'Add an open checklist item. The answer has its number.',
      text: itemText,
    }),
    item_check: operation('itemCheck', {
      example: { number: 1, task: 'ENG-12' },
      says: 'Mark an item done, for good.',
      text: itemText,
    }),
    item_drop: operation('itemDrop', {
      example: { number: 2, reason: 'Covered by ENG-14', task: 'ENG-12' },
      says: 'Give up an item, for good.',
      text: itemText,
    }),
    progress: operation('recordProgress', {
      example: {
        attempt: 'panel-1',
        id: 'ENG-d1',
        next: 'Start the reviewer.',
        request_id: 'review-1',
        state: 'started',
        step: 'review',
        version: 'VERSION',
        work_revision: 'COMMIT',
      },
      says: 'Record one step or review role on a task or shared delivery. Read get with view progress first. On a stale version, reread before continuing. Progress grants no authority and changes no task state.',
      text: progressText,
      zoned: true,
    }),
    tag: operation('tag', {
      example: { ids: ['ENG-12'], tags: ['parser'] },
      says: 'Add tags.',
      text: taggedText,
    }),
    untag: operation('untag', {
      example: { ids: ['ENG-12'], tags: ['parser'] },
      says: 'Remove tags.',
      text: untaggedText,
    }),
  },
  selector: 'action',
  summary:
    'Record workflow progress on a task or delivery. Add notes, checklist items, tags and grooming state to tasks.',
};

const SEED: CatalogTool = {
  fields: {
    board: PROJECT,
    description: 'The ask and its evidence. promote: the new task’s text.',
    dryRun: 'true to report without writing.',
    expected: 'What the fields held when you read them; refused if they changed.',
    id: 'Seed, such as ENG-s1.',
    kind: 'What the seed is.',
    link: 'Existing task to record, in place of parent.',
    parent: 'Phase or initiative for the new task.',
    priority: 'Of the new task.',
    project: 'Project key that should take it on.',
    reason: 'Why, for whoever asked.',
    requester: 'Project key that asks, when it is another one.',
    size: 'Of the new task.',
    tags: 'Of the new task.',
    title: 'One line, at most 120 characters.',
  },
  name: 'seed',
  operations: {
    create: operation('seedCreate', {
      example: { kind: 'bug', project: 'ENG', title: 'Export drops links' },
      says: 'File a seed. It commits nobody to the work.',
      text: seedWritten('filed'),
    }),
    park: operation('seedPark', {
      example: { id: 'ENG-s1', reason: 'After the release' },
      says: 'Keep a seed for later (new -> parked).',
      text: seedWritten('parked'),
    }),
    promote: operation('seedPromote', {
      example: { id: 'ENG-s1', parent: 'ENG-2', priority: 'p1' },
      says: 'Commit to it: file a task under parent, or record an existing one with link.',
      text: promotedText,
    }),
    reject: operation('seedReject', {
      example: { id: 'ENG-s1', reason: 'Out of scope' },
      says: 'Say it will not be done.',
      text: seedWritten('rejected'),
    }),
    resolve: operation('seedResolve', {
      example: { id: 'ENG-s1', reason: 'Shipped in ENG-12' },
      says: 'Claim that what it asked for is done.',
      text: seedWritten('resolved'),
    }),
    triage: operation('triage', {
      example: { board: 'ENG', dryRun: true },
      says: 'Report seeds that need a decision, and note on waiting tasks how their upstream seed ended.',
      text: triageText,
    }),
    unpark: operation('seedUnpark', {
      example: { id: 'ENG-s1' },
      says: 'Return a seed to triage (parked -> new).',
      text: seedWritten('unparked'),
    }),
    update: operation('seedUpdate', {
      example: { id: 'ENG-s1', kind: 'feature' },
      says: 'Change a live seed’s title, kind, or description.',
      text: seedWritten('updated'),
    }),
  },
  selector: 'action',
  summary: 'File and settle seeds: ideas, bugs, and requests that nobody has committed to yet.',
};

const DECISION: CatalogTool = {
  fields: {
    class: 'What the answer is about.',
    delivery: 'Delivery it belongs to; for update, null removes it.',
    id: 'Decision, such as ENG-q1.',
    note: 'What was said. overturn needs a note or an option.',
    option: 'Number of the option that replaces the answer.',
    option_details: 'More on each option, in the same order; null for none.',
    options: 'Two or more answers, numbered from 1.',
    project: 'Project key; needed without a delivery.',
    question: 'The question.',
    recommended: 'Number of the option you recommend.',
    taken: 'Number of the option you act on; default recommended.',
    tasks: 'Tasks that rely on the answer, which an overturn notes.',
    untasks: 'Tasks to unlink.',
    why: 'Why you recommend it.',
  },
  name: 'decision',
  operations: {
    confirm: operation('confirm', {
      example: { id: 'ENG-q1', note: 'Agreed' },
      says: 'Record that the operator accepts the answer (provisional -> confirmed).',
      text: decisionText,
    }),
    decide: operation('decide', {
      example: {
        class: 'architecture',
        options: ['One file', 'One file per sheet'],
        project: 'ENG',
        question: 'How are sheets stored?',
        recommended: 1,
        tasks: ['ENG-12'],
      },
      says: 'Record a provisional answer so work can go on. The question and options are fixed after this.',
      text: decisionText,
    }),
    overturn: operation('overturn', {
      example: { id: 'ENG-q1', note: 'Sheets are read alone', option: 2 },
      says: 'Record that the operator replaces the answer (provisional -> overturned). Every linked task gets a note.',
      text: decisionText,
    }),
    update: operation('decisionUpdate', {
      example: { id: 'ENG-q1', tasks: ['ENG-13'] },
      says: 'Link or unlink tasks and the delivery of a provisional decision.',
      text: decisionText,
    }),
  },
  selector: 'action',
  summary: 'Record an answer to a question without stopping work, and later its outcome.',
};

/** The words for each field of a guidance draft, wherever one is sent. */
const DRAFT_FIELDS = {
  action: 'Omit only to save over a draft as what it is.',
  applies_to: 'One plain sentence: the work it covers.',
  base_version:
    'Version in force as you read it. Required to reword or retire a rule the change does not hold yet; not for any other draft.',
  edit: 'The draft’s edit number as you read it. Required once the change holds the rule.',
  kind: 'New rule only.',
  related: 'New rule only: rules to read with it.',
  replaces: 'Retired rule it takes over from; null clears it.',
  rule: 'Rule to draft, such as ENG-g1. Omit for a new one.',
  sources:
    'New rule only: every task and artifact it came from, earlier tasks too. Name them in the change’s reason as well; for a rule in force, only there.',
  tags: 'New rule only.',
  title: 'One line.',
  why: 'Why the rule exists.',
  wording: 'The rule, in Markdown.',
};

/** The words for each case a check tried. */
const CASE_FIELDS = {
  as_intended: 'false when that is not what the change intends; then add a finding.',
  case: 'The situation you tried.',
  reading: 'How the drafted wording was read there.',
};

const GUIDANCE: CatalogTool = {
  fields: {
    answer: 'fixed (an edit after that check dealt with it) or left_open (with a reason).',
    cases: { fields: CASE_FIELDS, text: 'Each situation you tried the wording on; at least one.' },
    check: 'Number of the check, as the change lists it.',
    draft: {
      fields: DRAFT_FIELDS,
      text: 'A rule to add to the change, or a save over its draft: rule, edit, and the fields that change.',
    },
    drafts: {
      fields: { ...DRAFT_FIELDS, edit: 'Not here: a new change holds no draft yet.' },
      text: 'One for each rule. A new rule needs action add, kind, title, wording, applies_to, and why.',
    },
    finding: 'Number of the finding in that check.',
    findings: 'Each problem you found, as text; an empty list for none.',
    follow_ups:
      'Tasks of the project, or seeds on any board, to link as work the change calls for.',
    guidance_number: 'The guidance number get gave with view guidance.',
    harness: 'Your agent program, such as claude; t3 from a T3 thread.',
    host: 'Machine you run on; from a T3 thread, its T3CODE_ENVIRONMENT_ID.',
    id: 'Change, such as ENG-c1; for edit_rule, a rule, such as ENG-g1; for check_task, a task, such as ENG-12.',
    kind: 'What the rule is about.',
    project: PROJECT,
    reason:
      'Why the rules change, why it is withdrawn, or why a finding is left open. check_task: a note on why the task fits.',
    relate: 'Rules to link as related.',
    relies_on:
      'Rules in force that shaped the task. Omit to keep the ones its last check named; an empty list names none.',
    revision: 'The change’s revision as you read it.',
    rule: 'Rule to take out.',
    session:
      'Required: your session id; from a T3 thread, its T3CODE_THREAD_ID. A session that edited a change cannot check it, and only the one that started a check finishes it, through the same grant or device.',
    source: 'Tasks and artifacts to add as where it came from.',
    tag: 'Tags to add.',
    text: 'The text value get gave with view guidance.',
    title: 'One line.',
    unfollow_ups: 'Follow-up links to remove.',
    unrelate: 'Related rules to unlink.',
    unsource: 'Sources to remove.',
    untag: 'Tags to remove.',
  },
  name: 'guidance',
  notes:
    'While you build a task, note what you notice on it instead of opening a change. A draft is never in force until the operator approves its change, which first needs a finished check and an answer to every finding. Approving a change, sending it back, and declining it are the operator’s, and so is an exception that lets a task depart from a rule: no tool does them.',
  operations: {
    answer: operation('guidanceAnswer', {
      example: {
        answer: 'left_open',
        check: 1,
        finding: 1,
        id: 'ENG-c1',
        reason: 'Only parsers write cells',
        session: 's-91',
      },
      says: 'Answer a finding, once. A finding with no answer keeps the change from the operator, whichever check found it.',
      text: changeText,
    }),
    check_task: operation('checkTask', {
      example: {
        guidance_number: 149,
        id: 'ENG-12',
        relies_on: ['ENG-g1'],
        session: 's-91',
        text: '5f0c2a9be1d47730',
      },
      says: 'Record that a task’s title and description fit every rule in force, and say what each rule in relies_on asks of the task: its worker opens none. Refused when a rule, the text, or an exception moved on since you read it. When they do not, edit the task, or ask the operator for an exception.',
      text: taskCheckedText,
    }),
    draft: operation('guidanceDraft', {
      example: {
        draft: { edit: 1, rule: 'ENG-g1', wording: 'Never trim or pad a cell.' },
        id: 'ENG-c1',
        session: 's-91',
      },
      says: 'Draft one more rule in an open change, or save over a draft it holds. A save over an older edit, or a rule drafted over an older version, is refused with the newer text.',
      text: changeText,
    }),
    edit_change: operation('guidanceEditChange', {
      example: { id: 'ENG-c1', revision: 1, session: 's-91', title: 'Keep cells whole' },
      says: 'Change an open change’s title or reason. Refused with the newer text when the one you change was edited after the revision you name.',
      text: changeText,
    }),
    edit_rule: operation('guidanceEditRule', {
      example: { id: 'ENG-g1', tag: ['parser'] },
      says: 'Change a rule’s kind, tags, and links. They need no draft.',
      text: ruleText,
    }),
    finish_check: operation('guidanceFinishCheck', {
      example: {
        cases: [
          { as_intended: false, case: 'A cell of only spaces', reading: 'Unclear: is it empty?' },
        ],
        check: 1,
        findings: ['It does not say what a blank cell is'],
        id: 'ENG-c1',
        session: 's-92',
      },
      says: 'Record what your check tried and found. It cannot be changed after.',
      text: changeText,
    }),
    follow_ups: operation('guidanceFollowUps', {
      example: { follow_ups: ['ENG-12'], id: 'ENG-c1' },
      says: 'Link or unlink the work a change calls for, open or closed. It gates nothing and needs no new check.',
      text: changeText,
    }),
    open: operation('guidanceOpen', {
      example: {
        drafts: [
          {
            action: 'add',
            applies_to: 'Every parser.',
            kind: 'principle',
            title: 'Keep cells whole',
            why: 'Readers copy them.',
            wording: 'Never trim a cell.',
          },
        ],
        project: 'ENG',
        reason: 'Two parsers trimmed cells',
        session: 's-91',
        title: 'Whole cells',
      },
      says: 'Open a change with a draft for each rule it adds, rewords, or retires. One open change holds a rule at a time. First establish the promise the rule keeps, a case it must govern, and a near case it leaves free, or why there is none. Keep the cases and any doubt off the board until the check finishes: the checker reads the reason and the task’s notes.',
      text: changeText,
    }),
    remove: operation('guidanceRemove', {
      example: { id: 'ENG-c1', rule: 'ENG-g2', session: 's-91' },
      says: 'Take a rule out of an open change. To drop its only rule, withdraw the change.',
      text: changeText,
    }),
    start_check: operation('guidanceStartCheck', {
      example: { harness: 'codex', host: 'build-1', id: 'ENG-c1', session: 's-92' },
      says: 'Start a check of the change as it stands, from a session that did not edit it. Then try each draft on cases, beside the rules in force it touches, and finish_check with the number it gives.',
      text: changeText,
    }),
    withdraw: operation('guidanceWithdraw', {
      example: { id: 'ENG-c1', reason: 'Opened by mistake' },
      says: 'Take an open change back without a ruling (open -> withdrawn). Its drafts stay on record and its rules are free. Refused once it awaits the operator.',
      text: changeText,
    }),
  },
  selector: 'action',
  summary:
    'Draft and check changes to the project’s rules: what it has settled for all of its work. Also check a task against them.',
};

const DELIVERY: CatalogTool = {
  fields: {
    ...HANDLES,
    agreement: 'What was agreed: scope, terms, and checks. Needed before start.',
    external_ref: 'Pull request of the whole delivery.',
    finding: 'The review finding.',
    follow_ups: 'Tasks or seeds to link as follow-up work.',
    id: 'Delivery, such as ENG-d1.',
    on: 'Who can clear it: you is the operator. Default you.',
    phase: 'Phase it delivers.',
    reason: 'Why, for the next reader.',
    tasks: 'Tasks of the phase; without it, every todo task.',
    text: 'The limitation.',
    time_cap_minutes: 'Agreed time limit.',
    title: 'A short line.',
    unfollow_ups: 'Follow-up links to remove.',
  },
  name: 'delivery',
  notes: 'edit adds a task to a delivery.',
  operations: {
    abandon: operation('deliveryAbandon', {
      example: { id: 'ENG-d1', reason: 'Wrong approach' },
      says: `End the attempt and release its tasks ${deliveryMove('abandon')}.`,
      text: deliveryText,
    }),
    block: operation('deliveryBlock', {
      example: { id: 'ENG-d1', on: 'others', reason: 'CI is down' },
      says: `Stop it on something outside the work ${deliveryMove('block')}.`,
      text: deliveryText,
    }),
    create: operation('deliveryCreate', {
      example: { agreement: 'Ship ENG-2 on one branch', phase: 'ENG-2', title: 'CSV import' },
      says: 'Record an agreed attempt at a phase.',
      text: deliveryText,
    }),
    decline: operation('deliveryDecline', {
      example: { finding: 'Retry the fetch', id: 'ENG-d1', reason: 'Filed as ENG-s4' },
      says: 'Record a review finding it chose not to act on.',
      text: deliveryText,
    }),
    land: operation('deliveryLand', {
      example: { id: 'ENG-d1' },
      says: `Claim it reached the main branch ${deliveryMove('land')}. Every member must be staged, and each becomes done. The answer names each task that no check covers against the rules as they are; get shows the same before you land it.`,
      text: deliveryText,
    }),
    limitation: operation('deliveryLimitation', {
      example: { id: 'ENG-d1', text: 'Files over 1 GB are refused' },
      says: 'Record an edge case it ships on purpose.',
      text: deliveryText,
    }),
    park: operation('deliveryPark', {
      example: { id: 'ENG-d1', reason: 'After the release' },
      says: `Set it aside on purpose ${deliveryMove('park')}.`,
      text: deliveryText,
    }),
    return: operation('deliveryReturn', {
      example: { id: 'ENG-d1', reason: 'Review found a data loss' },
      says: `Send it back to work ${deliveryMove('return')}.`,
      text: deliveryText,
    }),
    start: operation('deliveryStart', {
      example: { id: 'ENG-d1' },
      says: `Begin it ${deliveryMove('start')}. It needs an agreement and a live task.`,
      text: deliveryText,
    }),
    submit: operation('deliverySubmit', {
      example: { id: 'ENG-d1' },
      says: `Claim the whole delivery is ready to review ${deliveryMove('submit')}.`,
      text: deliveryText,
    }),
    unblock: operation('deliveryUnblock', {
      example: { id: 'ENG-d1' },
      says: `Clear the stop ${deliveryMove('unblock')}.`,
      text: deliveryText,
    }),
    unpark: operation('deliveryUnpark', {
      example: { id: 'ENG-d1' },
      says: `Take it up again ${deliveryMove('unpark')}.`,
      text: deliveryText,
    }),
    update: operation('deliveryUpdate', {
      example: { external_ref: 'https://example.com/pull/7', id: 'ENG-d1' },
      says: 'Change its terms, handles, or follow-ups.',
      text: deliveryText,
    }),
  },
  selector: 'action',
  summary: 'Run one attempt to deliver a phase on one branch, from agreement to landing.',
};

const ARTIFACT: CatalogTool = {
  fields: {
    content: 'The whole body, in Markdown. It cannot change later.',
    id: 'Artifact, such as ENG-a1.',
    links: 'Tasks or containers it belongs to.',
    project: 'Project key, when it has no links.',
    summary: 'One line for lists.',
    tags: 'No commas inside a tag.',
    title: 'A short line.',
  },
  name: 'artifact',
  operations: {
    attach: operation('attach', {
      example: {
        content: '# Findings\n\nEmpty cells…',
        links: ['ENG-12'],
        title: 'Parser findings',
      },
      says: 'Keep a document with the work. It needs a link or a project.',
      text: artifactWritten('attached'),
    }),
    update: operation('updateArtifact', {
      example: { id: 'ENG-a1', summary: 'Why empty cells are null' },
      says: 'Change the title or summary.',
      text: artifactWritten('updated'),
    }),
  },
  selector: 'action',
  summary: 'Keep a finished document, such as a report or a design, with the work.',
};

const PAD_GUARD = { expectedUpdatedAt: '2026-12-22T09:30:00.000Z' };
const PAD = '0d6c3f1e-5b1f-4c57-9d0a-2f6f6f0f8f11';

const SCRATCHPAD: CatalogTool = {
  fields: {
    anchors: 'Tasks or containers it is about, and at most one delivery whose journal it is.',
    content: 'The checkpoint or agenda item.',
    expectedUpdatedAt: 'The pad’s updated at, exactly as you last read it.',
    force: 'true to discard with agenda items open; needs reason.',
    id: 'Scratchpad UUID.',
    number: 'Agenda item number.',
    project: PROJECT,
    reason: 'Why.',
    summary: 'One line for the artifact.',
    tags: 'Tags of the artifact.',
    title: 'A short line.',
  },
  name: 'scratchpad',
  notes: 'Each write answers with the updated at the next write needs.',
  operations: {
    agenda_add: operation('scratchAgendaAdd', {
      example: { ...PAD_GUARD, content: 'Port the parser', id: PAD },
      says: 'Add an open agenda item.',
      text: scratchpadWritten('added an agenda item'),
    }),
    agenda_complete: operation('scratchAgendaComplete', {
      example: { ...PAD_GUARD, id: PAD, number: 1 },
      says: 'Mark an agenda item done.',
      text: scratchpadWritten('completed an agenda item'),
    }),
    agenda_supersede: operation('scratchAgendaSupersede', {
      example: { ...PAD_GUARD, id: PAD, number: 2, reason: 'Folded into 1' },
      says: 'Retire an agenda item that no longer applies.',
      text: scratchpadWritten('superseded an agenda item'),
    }),
    checkpoint: operation('scratchCheckpoint', {
      example: { ...PAD_GUARD, content: 'Settled the cell rules', id: PAD },
      says: 'Append to the journal.',
      text: scratchpadWritten('added a checkpoint'),
    }),
    create: operation('scratchCreate', {
      example: { anchors: ['ENG-12'], project: 'ENG', title: 'Parser rewrite' },
      says: 'Open a pad: a journal and an agenda for one episode of work.',
      text: scratchpadWritten('created a scratchpad'),
    }),
    discard: operation('scratchDiscard', {
      example: { ...PAD_GUARD, id: PAD, reason: 'Dead end' },
      says: 'Close a pad not worth keeping. It stays on record and takes no more writes.',
      text: discardedText,
    }),
    freeze: operation('scratchFreeze', {
      example: { ...PAD_GUARD, id: PAD, summary: 'How the cell rules were settled' },
      says: 'Close a pad as an artifact, which keeps its journal and agenda.',
      text: artifactWritten('froze the scratchpad as'),
    }),
    update: operation('scratchUpdate', {
      example: { ...PAD_GUARD, id: PAD, title: 'Parser and loader rewrite' },
      says: 'Change its title or anchors.',
      text: scratchpadWritten('updated the scratchpad'),
    }),
  },
  selector: 'action',
  summary: 'Keep working notes that outlast a session: a journal and an agenda.',
};

const AGREE: CatalogTool = {
  fields: {
    action:
      'Approve the terms, authorize tasks to start, delegate the merge to the agent, or revoke that delegation.',
    authorize: 'Task ids allowed to start. Optional with approve and required with authorize.',
    delivery: 'For approve, a delivery with matching members, terms and time limit, if one exists.',
    members: {
      fields: { id: 'Task id.', version: 'The version you read with get, view agreement.' },
      text: 'Every task covered, in the agreed order. Read each version before asking.',
    },
    merge_by:
      'For approve, who merges. Leave out for operator. Use agent only with explicit delegation.',
    method: 'For approve, the merge method.',
    reply: 'The operator’s actual answer in chat.',
    summary: 'For approve, the proposal the operator saw if the answer came before drafting.',
    target: 'For approve, the target branch.',
    terms: 'For approve, the agreed scope, checks for each member and the whole group, and limits.',
    timeZone: TIME_ZONE,
    time_cap_minutes: 'For approve, the agreed limit in whole minutes.',
  },
  name: 'agree',
  operations: {
    agree: operation('recordAgreement', {
      example: {
        action: 'approve',
        members: [{ id: 'ENG-12', version: 'VERSION' }],
        method: 'squash',
        reply: 'Approved for later.',
        target: 'main',
        terms: 'Test empty files.',
      },
      says: 'Approve requires terms, target and method. Later changes require the same ordered members with current versions and a new reply. On a stale version, reread and check what changed before asking again.',
      text: agreementText,
      zoned: true,
    }),
  },
  pick: () => 'agree',
  summary:
    'Record an operator’s chat answer from this paired device. The host identifies the device and time, without verifying who spoke.',
};

/** Every tool that reaches the Engine, reads first. */
export const CATALOG: readonly CatalogTool[] = [
  PROJECTS,
  OVERVIEW,
  NEXT,
  LIST,
  GET,
  TREE,
  SEARCH,
  CREATE,
  CREATE_OUTLINE,
  EDIT,
  TASK_STATUS,
  ARRANGE,
  NOTE,
  SEED,
  DECISION,
  GUIDANCE,
  DELIVERY,
  ARTIFACT,
  SCRATCHPAD,
  AGREE,
];
