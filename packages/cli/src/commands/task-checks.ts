/**
 * A task against its project's rules: `check` records that it fits the ones in force, and
 * `except` the operator's ruling that it may depart from some. Each names the guidance
 * number and the text its reader saw, so the Engine refuses a check of rules or of a task
 * that moved on. Neither value is looked up here: that would cover what nobody read.
 */
import { Command } from '@loomcli/core';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { taskGuidanceEncoder } from '@mimir/contract';
import type { EngineInput, EngineOutput } from '@mimir/contract';
import { fillFromShell } from '@mimir/helpers';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import { reasonWords, splitColumns } from '../parse';
import type { Ports } from '../ports';
import { presentationOf } from '../render/presentation';
import { taskGuidanceViews } from '../render/task-guidance';
import type { TaskGuidanceValue } from '../render/task-guidance';

type Verb = 'check' | 'except';
type Host = { env: Readonly<Record<string, string | undefined>> };
type ReadOptions = {
  guidance: string | undefined;
  'relies-on': readonly string[];
  session: string | undefined;
  text: string | undefined;
};

const readHint = (id: string) => `read it first: 'mimir get ${id} --col guidance' prints it`;

/** The value a check names, or the usage error that points at the read that prints it. */
function readValue(verb: Verb, id: string, flag: 'guidance' | 'text', value: string | undefined) {
  if (value === undefined || value === '') {
    throw new MimirUsageError(`${verb} requires --${flag}`, readHint(id));
  }
  return value;
}

function guidanceNumber(verb: Verb, id: string, value: string | undefined): number {
  const given = readValue(verb, id, 'guidance', value);
  const number = Number(given);
  if (!/^\d+$/.test(given) || !Number.isSafeInteger(number)) {
    throw new MimirUsageError(`invalid --guidance: ${given}`, readHint(id));
  }
  return number;
}

const ruleIds = (given: readonly string[]): string[] =>
  splitColumns(given).filter((rule) => rule !== '');

/** The rules `--relies-on` lists, none for the word `none`, and undefined to keep the last ones. */
function reliedOn(given: readonly string[]): string[] | undefined {
  if (given.length === 0) {
    return undefined;
  }
  const rules = ruleIds(given);
  if (!rules.includes('none')) {
    return rules;
  }
  if (rules.length > 1) {
    throw new MimirUsageError('--relies-on none names no rule, so it stands alone');
  }
  return [];
}

/** The session a check is made in: the one given, else this shell's own, as `start` takes it. */
function sessionOf(given: string | undefined, { env }: Host): { session?: string } {
  if (given !== undefined) {
    return { session: given };
  }
  const filled = fillFromShell({}, env);
  if (filled.kind === 'conflict') {
    throw new MimirUsageError(
      `detected multiple harnesses (${filled.harnesses.join(', ')})`,
      'pass --session explicitly',
    );
  }
  return filled.session == null ? {} : { session: filled.session };
}

function readOf(
  verb: Verb,
  id: string,
  options: Readonly<ReadOptions>,
  host: Host,
): Omit<EngineInput<'checkTask'>, 'reason'> {
  const relies_on = reliedOn(options['relies-on']);
  return {
    guidance_number: guidanceNumber(verb, id, options.guidance),
    id,
    text: readValue(verb, id, 'text', options.text),
    ...(relies_on === undefined ? {} : { relies_on }),
    ...sessionOf(options.session, host),
  };
}

const guidanceOption = text(
  "The guidance number you read, which 'mimir get KEY-N --col guidance' prints.",
  'N',
);
const textOption = text(
  "The text value you read, which names the exact title, description, rules in force, and exceptions that stand. 'mimir get KEY-N --col guidance' prints it.",
  'text',
);
const ruleOption = (description: string) => ({
  description,
  extensions: [helpInput({ placeholder: 'KEY-gN' })],
  multiple: true as const,
  type: 'string' as const,
});
const reliesOnOption = ruleOption(
  "A rule in force that shaped the task. Repeat it, or separate with commas; 'none' names none. Without it, the rules the last check named stay.",
);
const sessionOption = text("Your agent session. Defaults to the shell's.", 'text');
const taskArgument = { description: 'The task (KEY-N).', required: true } as const;

const valueOf = (
  standing: EngineOutput<'taskGuidance'>,
  host: Parameters<typeof presentationOf>[0],
  ascii: boolean,
): TaskGuidanceValue => ({
  presentation: presentationOf(host, ascii),
  standing: taskGuidanceEncoder.parse(standing),
});

/** `check KEY-N [note words] --guidance N --text T`: the task fits the rules in force. */
export function checkVerb(ports: Ports) {
  return new Command('check', {
    description:
      "Record that a task's title and description fit every rule in force, once you have compared them. A rule or an edit that came later leaves the task out of date until it is checked again.",
    extensions: [
      helpCommand({
        examples: [
          { command: 'get MMR-3 --col guidance', note: 'how the task stands, and both values' },
          {
            command: 'check MMR-3 --guidance 149 --text 5f0c2a9be1d47730 --relies-on MMR-g5',
            note: 'it fits, and one rule shaped it',
          },
        ],
      }),
    ],
  })
    .argument('id', taskArgument)
    .argument('reason', { description: 'An optional note, the rest of the line.', variadic: true })
    .option('guidance', guidanceOption)
    .option('text', textOption)
    .option('relies-on', reliesOnOption)
    .option('session', sessionOption)
    .option('ascii', asciiOption)
    .result<TaskGuidanceValue>({ views: taskGuidanceViews })
    .views({ records: taskGuidanceViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const read = readOf('check', args.id, options, host);
      const reason = args.reason.length === 0 ? {} : { reason: reasonWords(args.reason) };
      const standing = await (await ports.engine()).checkTask({ ...read, ...reason });
      await out.results(valueOf(standing, host, options.ascii));
    });
}

/** `except KEY-N <reason words> --from KEY-gN --guidance N --text T`: it may depart from a rule. */
export function exceptVerb(ports: Ports) {
  return new Command('except', {
    description:
      "Let one task depart from a rule, with the reason. It stands until that rule changes or a later check relies on it, and covers no other task. The ruling is the operator's, so an agent runs it only when asked.",
    extensions: [
      helpCommand({
        examples: [
          {
            command:
              'except MMR-3 "Keeps the old path until MMR-40" --from MMR-g5 --guidance 149 --text 5f0c2a9be1d47730',
            note: 'the task fits every other rule',
          },
        ],
      }),
    ],
  })
    .argument('id', taskArgument)
    .argument('reason', { description: 'Why it may, the rest of the line.', variadic: true })
    .option(
      'from',
      ruleOption('A rule the task may depart from. Repeat it, or separate with commas.'),
    )
    .option('guidance', guidanceOption)
    .option('text', textOption)
    .option('relies-on', reliesOnOption)
    .option('session', sessionOption)
    .option('ascii', asciiOption)
    .result<TaskGuidanceValue>({ views: taskGuidanceViews })
    .views({ records: taskGuidanceViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const departs_from = ruleIds(options.from);
      if (departs_from.length === 0) {
        throw new MimirUsageError('except requires --from', 'name the rule the task departs from');
      }
      if (args.reason.length === 0) {
        throw new MimirUsageError(
          'except requires a reason',
          'say why the task may depart from it',
        );
      }
      const read = readOf('except', args.id, options, host);
      const reason = reasonWords(args.reason);
      const standing = await (await ports.engine()).exceptTask({ ...read, departs_from, reason });
      await out.results(valueOf(standing, host, options.ascii));
    });
}
