import { expect, test } from 'bun:test';

import { consoleSchemas, engineSchemas, UNIFORM_VERBS } from '@mimir/contract';

import { application } from './application';

/**
 * The Engine method inventory accounts for the CLI and the methods reserved for
 * other Engine callers. The commands come from the Application graph. The
 * host's `mcp-listing.test.ts` does the same for the MCP tools.
 */

/** One CLI command, its path joined by spaces, and the Engine methods it runs through. */
type Surface = { readonly cli?: string; readonly methods: readonly string[] };

const command = (cli: string, ...methods: string[]): Surface => ({
  cli,
  methods: methods.length > 0 ? methods : [cli],
});

/** The uniform verbs that also answer an id of another kind, through that record's own Engine method. */
const SEED_VARIANT: Readonly<Record<string, readonly string[]>> = {
  abandon: ['deliveryAbandon'],
  block: ['deliveryBlock'],
  park: ['seedPark', 'deliveryPark'],
  return: ['deliveryReturn', 'guidanceSendBack'],
  start: ['deliveryStart'],
  submit: ['deliverySubmit'],
  unblock: ['deliveryUnblock'],
  unpark: ['seedUnpark', 'deliveryUnpark'],
};

const SURFACES: readonly Surface[] = [
  // Reads.
  command('agreement'),
  command('progress'),
  command('artifacts'),
  command(
    'get',
    'getNode',
    'getArtifact',
    'getSeed',
    'getDelivery',
    'deliverySince',
    'getDecision',
    'getBrief',
    'getGuidanceRule',
    'getGuidanceChange',
    'taskGuidance',
  ),
  command('decide'),
  command('confirm'),
  command('overturn'),
  command('list'),
  command('next'),
  command('overview'),
  command('projects'),
  // The remote lookup has no command: `mimir bind` and the auto-bind (MMR-544) are its first callers.
  { methods: ['projectsByRemote'] },
  command('search'),
  command('seeds'),
  command('deliveries'),
  command('inbox'),
  command('read', 'inboxRead'),
  command('dismiss', 'inboxDismiss'),
  command('decisions'),
  command('rules', 'guidanceRules'),
  // The read alone: `saveWorkflow` is the console's (MMR-1210).
  command('workflow'),
  command('land', 'deliveryLand'),
  command('create delivery', 'deliveryCreate'),
  command('status'),
  command('tree'),
  command('scratch get', 'scratchGet'),
  command('scratch list', 'scratchList'),
  // Node writes. `update` also patches a project key, an artifact, or a seed id, and `park` and
  // `unpark` also move a seed, each through the seed- or project-typed method.
  command('agree', 'recordAgreement'),
  command('record-progress', 'recordProgress'),
  command('annotate'),
  command('attach'),
  command('create project', 'create'),
  command('create initiative', 'create'),
  command('create phase', 'create'),
  command('create task', 'create'),
  command('depend'),
  command('groom'),
  command('move'),
  command('reorder'),
  command('tag'),
  command('undepend'),
  command('untag'),
  command(
    'update',
    'update',
    'updateProject',
    'updateArtifact',
    'seedUpdate',
    'deliveryUpdate',
    'decisionUpdate',
  ),
  // The uniform verbs, one command each.
  ...UNIFORM_VERBS.map((verb) => command(verb, verb, ...(SEED_VARIANT[verb] ?? []))),
  // Seed writes.
  command('seed', 'seedCreate'),
  command('promote', 'seedPromote'),
  command('reject', 'seedReject'),
  command('resolve', 'seedResolve'),
  command('triage'),
  // The delivery lists (MMR-691): one flat verb per Engine method.
  command('limitation', 'deliveryLimitation'),
  command('decline', 'deliveryDecline', 'guidanceDecline'),
  // The operator's rulings on a guidance change; `return` and `decline` take one too (MMR-1104).
  command('approve', 'guidanceApprove'),
  // A task against the rules (MMR-1108); `get --col guidance` reads how it stands.
  command('check', 'checkTask'),
  command('except', 'exceptTask'),
  // Scratchpad writes. `scratch agenda` takes the action as an argument.
  // The checklist group: one subcommand per Engine method.
  command('item add', 'itemAdd'),
  command('item check', 'itemCheck'),
  command('item drop', 'itemDrop'),
  command('scratch agenda', 'scratchAgendaAdd', 'scratchAgendaComplete', 'scratchAgendaSupersede'),
  command('scratch checkpoint', 'scratchCheckpoint'),
  command('scratch create', 'scratchCreate'),
  command('scratch discard', 'scratchDiscard'),
  command('scratch freeze', 'scratchFreeze'),
  command('scratch update', 'scratchUpdate'),
];

type Node = ReturnType<typeof application.inspect>['root'];

/** The path of every visible command that has an action. */
function commandPaths(node: Node, path: readonly string[] = []): string[] {
  const own = node.hasAction && !node.hidden && path.length > 0 ? [path.join(' ')] : [];
  return [
    ...own,
    ...node.children.flatMap((child) => commandPaths(child, [...path, child.name ?? ''])),
  ];
}

const commands = new Set(commandPaths(application.inspect().root));

test('every claimed command is registered and runs through existing Engine methods', () => {
  for (const { cli, methods } of SURFACES) {
    if (cli !== undefined) {
      expect(commands.has(cli), cli).toBe(true);
    }
    for (const method of methods) {
      expect(method in engineSchemas, method).toBe(true);
    }
  }
});

// The host serves the packed page and runs the daily brief's save, latest, and read mark.
// None has a command; `get KEY-bN` reads a brief.
// `createOutline` is for an agent that reaches the host with MCP alone and cannot script its
// creates; the CLI files one record at a time (MMR-1144).
// Rules are searched, and changes listed, drafted, and checked, over MCP alone. The CLI lists the rules,
// reads one rule or change with `get`, and carries the operator's rulings (MMR-1103, MMR-1104, MMR-1178).
const ENGINE_ONLY_METHODS = [
  'packedPage',
  'guidanceAnswer',
  'guidanceChanges',
  'guidanceDraft',
  'guidanceEditChange',
  'guidanceEditRule',
  'guidanceFinishCheck',
  'guidanceFollowUps',
  'guidanceOpen',
  'guidanceRemove',
  'guidanceSearch',
  'guidanceStartCheck',
  'guidanceWithdraw',
  'latestBrief',
  'markBriefRead',
  'saveBrief',
  'createOutline',
] satisfies (keyof typeof engineSchemas)[];

/** Spelling-blind form, so `node_work`, `nodeWork`, and `node-work` compare equal. */
const flatName = (name: string): string => name.replaceAll(/[^a-z]/gi, '').toLowerCase();

test('every Engine method is claimed by the CLI or reserved for other Engine callers', () => {
  const claimed = new Set(SURFACES.flatMap(({ methods }) => methods));
  expect(Object.keys(engineSchemas).filter((method) => !claimed.has(method))).toEqual(
    ENGINE_ONLY_METHODS,
  );
});

/** Console views whose name a project-scoped flat method also carries. */
const SHARED_CONSOLE_NAMES: ReadonlySet<string> = new Set(['inbox', 'overview', 'search']);

test('console methods are namespaced and are no commands', () => {
  const commandNames = new Set([...commands].map(flatName));
  for (const method of Object.keys(consoleSchemas)) {
    // `console.inbox`, `console.overview`, and `console.search` share their names with
    // the `inbox`, `overview`, and `search` commands; those run the project-scoped flat methods.
    const shared = SHARED_CONSOLE_NAMES.has(method);
    expect(method in engineSchemas && !shared).toBe(false);
    if (!shared) {
      // Any spelling of the method, bare or `console`-prefixed, would be a console view leaking out.
      for (const spelling of [flatName(method), `console${flatName(method)}`]) {
        expect(commandNames.has(spelling)).toBe(false);
      }
    }
  }
  expect(commands.has('console')).toBe(false);
});
