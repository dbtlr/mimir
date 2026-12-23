/**
 * `limitation` and `decline`: the flat verbs that append to a delivery's two
 * lists. Each calls one Engine method and
 * echoes the delivery as `get` reads it. `decline` on a guidance change is the
 * operator's ruling (guidance-rulings.ts). Blank text and a missing or blank
 * reason reach the Engine, which refuses them as `validation` for every
 * client alike.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { encodeDelivery } from '@mimir/contract';
import type { DeliveryValue } from '@mimir/render';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import { flagOrWords, reasonWords } from '../parse';
import type { Ports } from '../ports';
import { deliveryEchoViews } from '../render/deliveries';
import { echoViews } from '../render/echo';
import type { LifecycleEcho } from '../render/echo';
import { presentationOf } from '../render/presentation';
import { revisionOption, ruleOnChange } from './guidance-rulings';

const deliveryArgument = { description: 'The delivery (KEY-dN).', required: true } as const;

/** `limitation KEY-dN <text>` — an edge case the delivery ships knowingly. */
export function limitationVerb(ports: Ports) {
  return new Command('limitation', {
    description: 'Record a known limitation of a delivery: an edge case it ships knowingly.',
    extensions: [
      helpCommand({
        examples: [
          {
            command: 'limitation MMR-d3 "A cancelled run is charged its full reservation"',
            note: 'an edge case shipped on purpose',
          },
        ],
      }),
    ],
  })
    .argument('id', deliveryArgument)
    .argument('text', { description: 'The limitation, the rest of the line.', variadic: true })
    .option('ascii', asciiOption)
    .result<DeliveryValue>({ views: deliveryEchoViews })
    .views({ records: deliveryEchoViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const delivery = await (
        await ports.engine()
      ).deliveryLimitation({ id: args.id, text: reasonWords(args.text) });
      await out.results({
        delivery: encodeDelivery(delivery),
        presentation: presentationOf(host, options.ascii),
      });
    });
}

/**
 * `decline KEY-dN <finding> <reason words | --reason>` — a review finding not acted on,
 * or `decline KEY-cN <reason words> --revision N` — a guidance change refused for good.
 */
export function declineVerb(ports: Ports) {
  return new Command('decline', {
    description:
      'Record a review finding a delivery chose not to act on, with its reason. On a guidance change (KEY-cN), decline the change for good, with the words as the reason: that ruling is the operator’s.',
    extensions: [
      helpCommand({
        examples: [
          {
            command: 'decline MMR-d3 "Retry the clone on a fetch failure" "Filed as MMR-s55"',
            note: 'the finding, then why it was declined',
          },
          {
            command:
              'decline MMR-d3 "Retry the clone on a fetch failure" --reason "Filed as MMR-s55"',
            note: 'the reason as an option',
          },
          {
            command: 'decline MMR-c1 "Too broad" --revision 4',
            note: 'a guidance change, at the revision you read',
          },
        ],
      }),
    ],
  })
    .argument('id', {
      description: 'The delivery (KEY-dN) or the guidance change (KEY-cN).',
      required: true,
    })
    .argument('finding', {
      description: 'The finding, quoted as one argument. For a change, its reason starts here.',
      required: true,
    })
    .argument('words', {
      description: 'Why it was declined, in place of --reason.',
      variadic: true,
    })
    .option('reason', text('Why it was declined, in place of the words after the finding.'))
    .option('revision', revisionOption)
    .option('ascii', asciiOption)
    .result<LifecycleEcho>({ views: echoViews })
    .views({ records: echoViews.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      if (ports.grammar.idKind(args.id) === 'guidance_change' && options.reason !== undefined) {
        throw new MimirUsageError(
          '--reason applies only to a delivery',
          `give a guidance change its reason as words: decline ${args.id} "why" --revision N`,
        );
      }
      const change = await ruleOnChange(ports, 'decline', {
        id: args.id,
        reason: reasonWords([args.finding, ...args.words]),
        revision: options.revision,
      });
      if (change !== undefined) {
        await out.results({ change, presentation: presentationOf(host, options.ascii) });
        return;
      }
      const reason = flagOrWords(options.reason, args.words);
      const delivery = await (
        await ports.engine()
      ).deliveryDecline({ finding: args.finding, id: args.id, reason });
      await out.results({
        delivery: encodeDelivery(delivery),
        presentation: presentationOf(host, options.ascii),
      });
    });
}
