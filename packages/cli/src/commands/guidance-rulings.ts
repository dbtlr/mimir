/**
 * The operator's rulings on a guidance change: `approve`, and what `return` and
 * `decline` do when their id names a change. Each names the revision the operator
 * read, so the Engine refuses one of text that has moved on. The number is asked
 * for, never looked up: filling it in would approve whatever the change says now.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { guidanceEncoders, MimirError } from '@mimir/contract';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import { reasonWords } from '../parse';
import type { Ports } from '../ports';
import { guidanceChangeViews } from '../render/guidance';
import type { GuidanceChangeValue } from '../render/guidance';
import { presentationOf } from '../render/presentation';

/** `--revision`, on each verb that can rule on a change. */
export const revisionOption = text(
  "The guidance change's revision you read, which 'mimir get KEY-cN' prints. A change takes it; nothing else does.",
  'N',
);

const isChange = (ports: Ports, id: string): boolean =>
  ports.grammar.idKind(id) === 'guidance_change';

/** The number a ruling names, or the usage error that points at the read that prints it. */
function shownNumber(verb: string, id: string, flag: string, value: string | undefined): number {
  const read = `read ${id} first: 'mimir get ${id}' prints it`;
  if (value === undefined) {
    throw new MimirUsageError(`${verb} on a guidance change requires --${flag}`, read);
  }
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)) {
    throw new MimirUsageError(`invalid --${flag}: ${value}`, read);
  }
  return number;
}

/**
 * Send back or decline the change `id` names, or undefined when it names another
 * record, which must not carry a revision.
 */
export async function ruleOnChange(
  ports: Ports,
  verb: 'decline' | 'return',
  { id, reason, revision }: { id: string; reason: string; revision: string | undefined },
): Promise<GuidanceChangeValue['change'] | undefined> {
  if (!isChange(ports, id)) {
    if (revision !== undefined) {
      throw new MimirUsageError(
        `--revision applies only to a guidance change (KEY-cN), and ${id} is not one`,
      );
    }
    return undefined;
  }
  const ruling = { id, reason, revision: shownNumber(verb, id, 'revision', revision) };
  const engine = await ports.engine();
  return guidanceEncoders.change.parse(
    await (verb === 'return' ? engine.guidanceSendBack(ruling) : engine.guidanceDecline(ruling)),
  );
}

/** `approve KEY-cN [note words] --revision N --checks N`: put every rule of a change in force. */
export function approveVerb(ports: Ports) {
  return new Command('approve', {
    description:
      "Approve a guidance change: every rule it adds, rewords, or retires takes effect at once. The ruling is the operator's, so an agent runs it only when asked.",
    extensions: [
      helpCommand({
        examples: [
          { command: 'get MMR-c1', note: 'read the drafts, the checks, and both numbers' },
          { command: 'approve MMR-c1 --revision 4 --checks 2', note: 'approve what you read' },
          {
            command: 'approve MMR-c1 "Good, with the parser example" --revision 4 --checks 2',
            note: 'with a note on the record',
          },
        ],
      }),
    ],
  })
    .argument('id', { description: 'The guidance change (KEY-cN).', required: true })
    .argument('note', { description: 'An optional note, the rest of the line.', variadic: true })
    .option('revision', revisionOption)
    .option(
      'checks',
      text("How many settled checks you read, which 'mimir get KEY-cN' prints.", 'N'),
    )
    .option('ascii', asciiOption)
    .result<GuidanceChangeValue>({ views: guidanceChangeViews })
    .views({ records: guidanceChangeViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const { id } = args;
      if (!isChange(ports, id)) {
        throw new MimirError('validation', `${id} is not a guidance change`, 'use a KEY-cN id');
      }
      const revision = shownNumber('approve', id, 'revision', options.revision);
      const settled_checks = shownNumber('approve', id, 'checks', options.checks);
      const change = await (
        await ports.engine()
      ).guidanceApprove({
        id,
        revision,
        settled_checks,
        ...(args.note.length === 0 ? {} : { note: reasonWords(args.note) }),
      });
      await out.results({
        change: guidanceEncoders.change.parse(change),
        presentation: presentationOf(host, options.ascii),
      });
    });
}
