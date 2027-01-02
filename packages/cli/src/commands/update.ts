/**
 * `update <id>`: change a task, phase, or initiative, a project, an artifact,
 * a seed, or a delivery. A project takes its own flags (`--name`, `--pinned`,
 * `--briefed`,
 * `--remote`), an artifact `--title` and `--summary`, a seed `--title`,
 * `--kind`, and `--desc`, a delivery `--title`, `--agreement`, `--time-cap`,
 * `--ref`, and its handles, a node takes the rest, and a flag aimed at the
 * wrong kind is refused by name.
 */
import { Command } from '@loomcli/core';
import type { SuppliedInputs } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import {
  BRIEF_HINT,
  encodeDecision,
  encodeDelivery,
  intentEncoders,
  MimirError,
  SEED_KIND_VALUES,
} from '@mimir/contract';
import {
  nodeEchoRecords,
  nodeEchoTable,
  recordsOf,
  renderDecision,
  renderDelivery,
  seedRecordsOf,
  tableOf,
} from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { MimirUsageError } from '../failures';
import {
  flagPair,
  nodeToken,
  parseUpstream,
  proseOrClear,
  withClearHint,
  withListHint,
  withProjectHint,
} from '../node-input';
import { asciiOption, text } from '../options';
import { parsePriority, parseSeedKind, parseSize } from '../parse';
import type { Ports } from '../ports';
import { idOf } from '../render/get';
import type { GetValue } from '../render/get';
import { presentationOf } from '../render/presentation';
import { seedEcho } from '../render/seeds';
import type { SeedEcho } from '../render/seeds';
import { recordViews } from '../render/views';
import { nodeEcho } from '../render/writes';
import type { NodeEcho } from '../render/writes';
import { parseTimeCap } from './deliveries';

/** The flags `update` reads, as the action receives them. */
type UpdateOptions = {
  agreement?: string;
  'clear-agreement'?: boolean;
  'time-cap'?: string;
  title?: string;
  desc?: string;
  'clear-desc'?: boolean;
  'expected-version'?: string;
  direction?: string;
  'clear-direction'?: boolean;
  summary?: string;
  priority?: string;
  size?: string;
  target?: string;
  ref?: string;
  delivery?: string;
  upstream?: string;
  host?: string;
  harness?: string;
  session?: string;
  'worker-harness'?: string;
  'worker-session'?: string;
  branch?: string;
  'open-ended'?: boolean;
  'not-open-ended'?: boolean;
  name?: string;
  pinned?: boolean;
  'not-pinned'?: boolean;
  briefed?: boolean;
  'not-briefed'?: boolean;
  remote?: string;
  kind?: string;
  ascii: boolean;
};

/** The flags only a project takes, with what each lets a project do. */
const PROJECT_ONLY_FLAGS = [
  ['pinned', 'pinned'],
  ['not-pinned', 'pinned'],
  ['briefed', 'given a daily brief'],
  ['not-briefed', 'given a daily brief'],
  ['name', 'renamed'],
  ['remote', 'given a Git remote'],
] as const;

const given = (value: unknown): boolean => value !== undefined && value !== false;

/**
 * A project flag sent as an explicit false (`--no-pinned`) names the flag as much as its `--not-` pair does, so every
 * id that refuses the flag refuses this too.
 */
const negatedProjectFlag = (flag: string, supplied: SuppliedInputs['options']): boolean =>
  (flag === 'pinned' || flag === 'briefed') && supplied[flag] === false;

/** What an id names, in the words a refusal uses. */
const NOUNS = {
  artifact: 'an artifact',
  node: 'a task or container',
  project: 'a project',
  seed: 'a seed',
} as const;

/** The targets other than a node that own a field. */
type Owner = 'artifact' | 'project' | 'seed';

/**
 * Every node field's flags in the canonical field order a refusal walks, with
 * the other targets that own the field. The first given flag a target does not
 * own is the one a refusal names.
 */
const FIELD_FLAGS: readonly (readonly [flag: keyof UpdateOptions, owners: readonly Owner[]])[] = [
  ['branch', []],
  ['delivery', []],
  ['desc', ['project', 'seed']],
  ['clear-desc', ['project', 'seed']],
  ['expected-version', []],
  ['ref', []],
  ['harness', []],
  ['host', []],
  ['direction', ['project']],
  ['clear-direction', ['project']],
  ['open-ended', []],
  ['not-open-ended', []],
  ['priority', []],
  ['session', []],
  ['size', []],
  ['summary', ['artifact']],
  ['target', []],
  ['title', ['artifact', 'seed']],
  ['upstream', []],
  ['worker-harness', []],
  ['worker-session', []],
];

/** The node-field flags `owner` does not own, in the order a refusal walks them. */
export function foreignFields(owner: Owner): (keyof UpdateOptions)[] {
  return FIELD_FLAGS.filter(([, owners]) => !owners.includes(owner)).map(([flag]) => flag);
}

/** The first given node field that `owner` does not own, if any. */
function firstForeignFlag(options: UpdateOptions, owner: Owner): keyof UpdateOptions | undefined {
  return foreignFields(owner).find((flag) => given(options[flag]));
}

/** Refuse `--kind` aimed at anything but a seed, the only target that has a kind. */
function refuseKind(options: UpdateOptions, target: Exclude<keyof typeof NOUNS, 'seed'>): void {
  if (given(options.kind)) {
    throw new MimirError(
      'validation',
      `--kind doesn't apply to ${NOUNS[target]} — only a seed has a kind`,
    );
  }
}

/** Refuse a node-only flag aimed at an artifact or a seed, as the old CLI worded it. */
function refuseInapplicableFields(options: UpdateOptions, kind: 'artifact' | 'seed'): void {
  const flag = firstForeignFlag(options, kind);
  if (flag === undefined) {
    return;
  }
  if (kind === 'seed') {
    throw new MimirUsageError(
      `--${flag} doesn't apply to a seed — patch --title, --kind, --desc, or --clear-desc`,
    );
  }
  throw new MimirError(
    'validation',
    `--${flag} doesn't apply to an artifact — title and summary are its mutable fields`,
  );
}

/** Refuse a project-only flag aimed at something that is not a project. */
function refuseProjectOnlyFlags(
  options: UpdateOptions,
  kind: Exclude<keyof typeof NOUNS, 'project'>,
  supplied: SuppliedInputs['options'],
): void {
  for (const [flag, rule] of PROJECT_ONLY_FLAGS) {
    const negated = negatedProjectFlag(flag, supplied);
    if (given(options[flag]) || negated) {
      const message = `--${negated ? 'no-' : ''}${flag} doesn't apply to ${NOUNS[kind]} — only a project can be ${rule}`;
      // A seed's refusal is usage-class, like its other node-only flags.
      throw kind === 'seed' ? new MimirUsageError(message) : new MimirError('validation', message);
    }
  }
}

/** Refuse a node-only flag aimed at a project. */
function refuseNodeOnlyFlags(options: UpdateOptions): void {
  const flag = firstForeignFlag(options, 'project');
  if (flag !== undefined) {
    throw new MimirError(
      'validation',
      `--${flag} doesn't apply to a project — use --name to rename it`,
    );
  }
}

/** The labels of the node fields the flags set, in the order the old echo listed them. */
function changedLabels(options: UpdateOptions): string[] {
  const labels: [string, unknown][] = [
    ['title', options.title],
    ['description', options.desc ?? options['clear-desc']],
    ['next', options.direction ?? options['clear-direction']],
    ['branch', options.branch],
    ['ref', options.ref],
    ['harness', options.harness],
    ['host', options.host],
    ['open_ended', given(options['open-ended']) || given(options['not-open-ended'])],
    ['priority', options.priority],
    ['session', options.session],
    ['size', options.size],
    ['summary', options.summary],
    ['target', options.target],
    ['upstream', options.upstream],
    ['worker-harness', options['worker-harness']],
    ['worker-session', options['worker-session']],
  ];
  return labels
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([label]) => label);
}

/** The labels of the seed fields the flags set, in the order the old echo listed them. */
function seedLabels(options: UpdateOptions): string[] {
  const labels: [string, unknown][] = [
    ['title', options.title],
    ['description', options.desc ?? options['clear-desc']],
    ['kind', options.kind],
  ];
  return labels
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([label]) => label);
}

/** The description `--desc` or `--clear-desc` asks for: text, `null` to clear, or `undefined`. */
const descriptionOf = (options: UpdateOptions) =>
  proseOrClear(options.desc, options['clear-desc'], 'at most one of --desc | --clear-desc');

/** The direction `--direction` or `--clear-direction` asks for: text, `null` to clear, or `undefined`. */
const directionOf = (options: UpdateOptions) =>
  proseOrClear(
    options.direction,
    options['clear-direction'],
    'at most one of --direction | --clear-direction',
  );

/** A project's `--remote`: absent leaves it, blank clears it. */
function remoteOf(remote: string | undefined): string | null | undefined {
  if (remote === undefined) {
    return undefined;
  }
  return remote.trim() === '' ? null : remote;
}

/** The written record `update` echoes, whichever kind the id named. */
type UpdateEcho =
  | Extract<GetValue, { kind: 'delivery' | 'decision' }>
  | NodeEcho
  | SeedEcho
  | Extract<GetValue, { kind: 'artifact' }>;

/** Route an echo to the text of the kind it carries: an artifact, a seed, or a node. */
function textOf<Text>(
  echo: Readonly<UpdateEcho>,
  render: {
    artifact: (echo: Readonly<GetValue>) => Text;
    node: (echo: Readonly<NodeEcho>) => Text;
    seed: (echo: Readonly<SeedEcho>) => Text;
  },
) {
  if ('decision' in echo) {
    return renderDecision(echo.decision, echo.presentation);
  }
  if ('delivery' in echo) {
    return renderDelivery(echo.delivery, echo.presentation);
  }
  if ('artifact' in echo) {
    return render.artifact(echo);
  }
  return 'seed' in echo ? render.seed(echo) : render.node(echo);
}

/** The views of a written artifact, seed, or node; an artifact prints no note, as `get` does not. */
const updateViews = recordViews<UpdateEcho>({
  ids: (echo) => {
    if ('decision' in echo) {
      return echo.decision.id;
    }
    if ('delivery' in echo) {
      return echo.delivery.id;
    }
    return textOf(echo, { artifact: idOf, node: (e) => e.node.id, seed: (e) => e.seed.id });
  },
  json: (echo) => echo.wire,
  records: (echo) =>
    textOf(echo, { artifact: recordsOf, node: nodeEchoRecords, seed: seedRecordsOf }),
  table: (echo) => textOf(echo, { artifact: tableOf, node: nodeEchoTable, seed: seedRecordsOf }),
});

export function updateCommand(ports: Ports) {
  async function updateProject(
    id: string,
    options: UpdateOptions,
    supplied: SuppliedInputs['options'],
  ) {
    refuseNodeOnlyFlags(options);
    refuseKind(options, 'project');
    // A flag not given leaves its field alone; `--no-pinned` or `--no-briefed`
    // turns it off, like its `--not-` flag.
    const pinned = flagPair(
      options.pinned,
      options['not-pinned'] === true || supplied.pinned === false ? true : undefined,
      'at most one of --pinned | --not-pinned',
    );
    const briefed = flagPair(
      options.briefed,
      options['not-briefed'] === true || supplied.briefed === false ? true : undefined,
      'at most one of --briefed | --not-briefed',
    );
    const description = descriptionOf(options);
    const next = directionOf(options);
    const engine = await ports.engine();
    return withProjectHint(id, () =>
      withClearHint(() =>
        engine.updateProject({
          briefed,
          description,
          id,
          name: options.name,
          next,
          pinned,
          // A blank --remote clears it; --direction and --desc clear only with their clear flags.
          remote: remoteOf(options.remote),
        }),
      ),
    );
  }

  async function updateNode(id: string, options: UpdateOptions) {
    const openEnded = flagPair(
      options['open-ended'],
      options['not-open-ended'],
      'at most one of --open-ended | --not-open-ended',
    );
    const priority = parsePriority(options.priority);
    const size = parseSize(options.size);
    const upstream = parseUpstream(ports.grammar, options.upstream);
    const description = descriptionOf(options);
    const next = directionOf(options);
    const engine = await ports.engine();
    return withListHint([id], () =>
      withClearHint(() =>
        engine.update({
          branch: options.branch,
          delivery: options.delivery === 'none' ? null : options.delivery,
          description,
          ...(options['expected-version'] === undefined
            ? {}
            : { expectedVersion: options['expected-version'] }),
          externalRef: options.ref,
          harness: options.harness,
          host: options.host,
          id,
          next,
          openEnded,
          priority,
          session: options.session,
          size,
          summary: options.summary,
          target: options.target,
          title: options.title,
          upstream,
          workerHarness: options['worker-harness'],
          workerSession: options['worker-session'],
        }),
      ),
    );
  }

  async function updateArtifact(id: string, options: UpdateOptions, presentation: Presentation) {
    refuseKind(options, 'artifact');
    const engine = await ports.engine();
    const artifact = intentEncoders.artifactDetail.parse(
      await engine.updateArtifact({ id, summary: options.summary, title: options.title }),
    );
    return {
      artifact,
      kind: 'artifact',
      presentation,
      wire: ports.wire.artifact(artifact),
    } as const;
  }

  async function updateSeed(id: string, options: UpdateOptions, presentation: Presentation) {
    const kind = parseSeedKind(options.kind);
    const description = descriptionOf(options);
    const engine = await ports.engine();
    const seed = intentEncoders.seed.parse(
      await withClearHint(() => engine.seedUpdate({ description, id, kind, title: options.title })),
    );
    const labels = seedLabels(options);
    const suffix = labels.length > 0 ? ` (${labels.join(', ')})` : '';
    return seedEcho(ports, seed, `updated ${seed.id}${suffix}`, presentation);
  }

  return (
    new Command('update', {
      description:
        'Change a task, phase, or initiative (KEY-seq), a project (KEY), an artifact (KEY-aN), a seed (KEY-sN), a delivery (KEY-dN), or a decision (KEY-qN).',
      extensions: [
        helpCommand({
          examples: [
            {
              command: 'update MMR-16 --title "Wire the store once"',
              note: 'retitle a task',
            },
            {
              command: 'update MMR-16 -p p1 --size m',
              note: 'priority and size',
            },
            {
              command: 'update MMR-4 --direction "Next: …"',
              note: "a container's ## Next narrative",
            },
            { command: 'update MMR-4 --clear-direction', note: "clear a container's narrative" },
            { command: 'update MMR-3 --clear-desc', note: 'clear a description' },
            { command: 'update MMR --pinned', note: 'pin a project' },
            { command: 'update MMR-a1 --title "…"', note: 'retitle an artifact' },
            { command: 'update MMR-s1 --kind bug', note: "change a seed's kind" },
            {
              command: 'update MMR --remote git@github.com:dbtlr/mimir.git',
              note: "a project's remote",
            },
          ],
        }),
      ],
    })
      .argument('id', {
        description: 'KEY-seq, KEY, KEY-aN, KEY-sN, KEY-dN, or KEY-qN.',
        required: true,
      })
      .option('follow-up', {
        ...text('Link a task or seed to a delivery; repeat.'),
        multiple: true,
      })
      .option('unfollow-up', {
        ...text('Unlink a task or seed from a delivery; repeat.'),
        multiple: true,
      })
      .option('task', { ...text('Link a task to a decision; repeat.'), multiple: true })
      .option('untask', { ...text('Unlink a task from a decision; repeat.'), multiple: true })
      .option('agreement', text('Replace the delivery agreement.'))
      .option('clear-agreement', { description: 'Clear the delivery agreement.', type: 'boolean' })
      .option('time-cap', text('Delivery minutes, or none to clear.'))
      .option('title', text('The new title.'))
      .option('desc', text('The new description.'))
      .option(
        'expected-version',
        text(
          'For task title or description edits, pass the task version from mimir agreement. Refuse the whole update if the text or latest answer changed.',
          'version',
        ),
      )
      .option('clear-desc', {
        description: 'Clear the description. Blank --desc text is refused.',
        type: 'boolean',
      })
      .option('direction', text("A container's ## Next narrative."))
      .option('clear-direction', {
        description: 'Clear the ## Next narrative. Blank --direction text is refused.',
        type: 'boolean',
      })
      .option('summary', text('A one-line summary.'))
      .option('priority', { ...text('p0, p1, p2, or p3.', 'p0..p3'), short: 'p' })
      .option('size', text('s, m, or l.', 's|m|l'))
      .option('target', text("A phase's target, such as 2026-11.", 'date'))
      .option('ref', text("A task's external reference.", 'ref'))
      .option('delivery', text('Join a delivery, or none to leave.', 'KEY-dN|none'))
      .option('upstream', text("A task's seed on another board, or none to clear.", 'KEY-sN|none'))
      .option('host', text('Resume handle: the host working on it.'))
      .option('harness', text('Main conversation: the agent harness.'))
      .option('session', text('Main conversation: the session id.'))
      .option('worker-harness', text('Whole-task worker: the agent harness.'))
      .option('worker-session', text('Whole-task worker: the session id.'))
      .option('branch', text('Resume handle: the Git branch.'))
      .option('open-ended', {
        description: 'Mark a phase or initiative open-ended.',
        type: 'boolean',
      })
      .option('not-open-ended', {
        description: 'Mark it not open-ended.',
        type: 'boolean',
      })
      .option('name', text("A project's new name."))
      // Both polarities, so `--no-pinned` turns the field off as `--not-pinned` does.
      .option('pinned', { description: 'Pin a project.', polarity: 'both', type: 'boolean' })
      .option('not-pinned', { description: 'Unpin a project.', type: 'boolean' })
      .option('briefed', {
        description: "Turn a project's brief switch on.",
        polarity: 'both',
        type: 'boolean',
      })
      .option('not-briefed', { description: "Turn a project's brief switch off.", type: 'boolean' })
      .option('remote', text("A project's Git remote; blank clears it.", 'url'))
      .option('kind', {
        ...text(`A seed's kind: ${SEED_KIND_VALUES.join(', ')}.`, 'kind'),
        short: 'k',
      })
      .option('ascii', asciiOption)
      .result<UpdateEcho>({ views: updateViews })
      .views({ records: updateViews.records }, { default: 'records' })
      .action(async ({ args, host, options, out, supplied }) => {
        const presentation = presentationOf(host, options.ascii);
        const kind = ports.grammar.idKind(args.id);
        if (kind === 'brief') {
          throw new MimirError('validation', `${args.id} is a brief`, BRIEF_HINT);
        }
        if (kind === 'decision') {
          const allowed = new Set([
            'task',
            'untask',
            'delivery',
            'ascii',
            'format',
            'input',
            'color',
            'quiet',
            'verbose',
            'help',
            'version',
          ]);
          for (const [flag, value] of Object.entries(options)) {
            const negated = negatedProjectFlag(flag, supplied.options);
            if (
              (given(value) || negated) &&
              !(Array.isArray(value) && value.length === 0) &&
              !allowed.has(flag)
            ) {
              throw new MimirError(
                'validation',
                `--${negated ? 'no-' : ''}${flag} doesn't apply to a decision`,
                'pass --task, --untask, or --delivery',
              );
            }
          }
          const result = await (
            await ports.engine()
          ).decisionUpdate({
            delivery: options.delivery === 'none' ? null : options.delivery,
            id: args.id,
            tasks: options.task.length ? options.task : undefined,
            untasks: options.untask.length ? options.untask : undefined,
          });
          const decision = encodeDecision(result);
          await out.results({ decision, kind, presentation, wire: { ...decision } });
          return;
        }
        if (options.task.length || options.untask.length) {
          throw new MimirUsageError('--task and --untask apply only to a decision');
        }
        if (kind === 'delivery') {
          const allowed = new Set([
            'title',
            'ref',
            'branch',
            'host',
            'harness',
            'session',
            'agreement',
            'clear-agreement',
            'time-cap',
            'ascii',
          ]);
          for (const [flag, value] of Object.entries(options).filter(
            ([candidate]) =>
              FIELD_FLAGS.some(([field]) => field === candidate) ||
              PROJECT_ONLY_FLAGS.some(([field]) => field === candidate) ||
              candidate === 'kind',
          )) {
            const negated = negatedProjectFlag(flag, supplied.options);
            if ((given(value) || negated) && !allowed.has(flag)) {
              throw new MimirUsageError(
                `--${negated ? 'no-' : ''}${flag} doesn't apply to a delivery`,
              );
            }
          }
          const agreement = proseOrClear(
            options.agreement,
            options['clear-agreement'],
            'at most one of --agreement | --clear-agreement',
          );
          const timeCap = parseTimeCap(options['time-cap']);
          const engine = await ports.engine();
          const delivery = encodeDelivery(
            await withClearHint(() =>
              engine.deliveryUpdate({
                agreement,
                branch: options.branch,
                external_ref: options.ref,
                follow_ups: options['follow-up'],
                harness: options.harness,
                host: options.host,
                id: args.id,
                session: options.session,
                time_cap_minutes: timeCap,
                title: options.title,
                unfollow_ups: options['unfollow-up'],
              }),
            ),
          );
          await out.results({ delivery, kind, presentation, wire: { ...delivery } });
          return;
        }
        if (
          given(options.agreement) ||
          given(options['clear-agreement']) ||
          given(options['time-cap'])
        ) {
          throw new MimirUsageError('agreement and time-cap apply only to a delivery');
        }
        if (options['follow-up'].length || options['unfollow-up'].length) {
          throw new MimirUsageError('--follow-up and --unfollow-up apply only to a delivery');
        }
        if (kind === 'project') {
          const written = await updateProject(args.id, options, supplied.options);
          await out.results(nodeEcho(ports, written, presentation));
          return;
        }
        if (kind === 'artifact' || kind === 'seed') {
          refuseProjectOnlyFlags(options, kind, supplied.options);
          refuseInapplicableFields(options, kind);
          await out.results(
            kind === 'artifact'
              ? await updateArtifact(args.id, options, presentation)
              : await updateSeed(args.id, options, presentation),
          );
          return;
        }
        // A token that names no kind is the Engine's to refuse as missing, as the old CLI did.
        if (kind === 'node') {
          refuseProjectOnlyFlags(options, 'node', supplied.options);
          refuseKind(options, 'node');
        }
        const id = nodeToken(ports.grammar, args.id);
        const written = await updateNode(id, options);
        const labels = changedLabels(options);
        const suffix = labels.length > 0 ? ` (${labels.join(', ')})` : '';
        await out.results(
          nodeEcho(ports, written, presentation, (rid) => `updated ${rid}${suffix}`),
        );
      })
  );
}
