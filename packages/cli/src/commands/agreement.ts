import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { agreementEncoder, engineSchemas, parseEngineInput } from '@mimir/contract';
import type { AgreementView } from '@mimir/contract';
import { renderAgreement } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import type { Ports } from '../ports';
import { presentationOf } from '../render/presentation';
import { recordViews } from '../render/views';
import { parseTimeCap } from './deliveries';

type AgreementValue = { result: AgreementView; presentation: Presentation };

const views = recordViews<AgreementValue>({
  ids: ({ result }) => result.id,
  json: ({ result }) => result,
  records: ({ result, presentation }) => renderAgreement(result, presentation),
});

export function agreementCommand(ports: Ports) {
  return new Command('agreement', {
    description:
      'Read approval, permission to start, who merges and what changed for one task or delivery.',
  })
    .argument('id', { description: 'A task (KEY-N) or delivery (KEY-dN).', required: true })
    .option('history', { description: 'Include every recorded answer.', type: 'boolean' })
    .option('ascii', asciiOption)
    .result<AgreementValue>({ views })
    .views({ records: views.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const view = await (
        await ports.engine()
      ).agreement({ history: options.history, id: args.id });
      await out.results({
        presentation: presentationOf(host, options.ascii),
        result: agreementEncoder.parse(view),
      });
    });
}

/** Never fill in a missing version from a second read. The answer covers only what was shown. */
function member(value: string) {
  const colon = value.indexOf(':');
  if (colon <= 0 || colon === value.length - 1) {
    throw new MimirUsageError(
      'agree requires --task KEY-N:VERSION',
      "read each task's version with 'mimir agreement KEY-N'",
    );
  }
  return { id: value.slice(0, colon), version: value.slice(colon + 1) };
}

export function agreeCommand(ports: Ports) {
  return new Command('agree', {
    description:
      'Record the operator’s chat reply from this paired device. Read the agreement before asking. Approve with terms and either --local or a target branch. Multiple tasks, a delivery, a time cap or an agent merge require a method. Later answers name the same ordered tasks with fresh versions.',
    extensions: [
      helpCommand({
        examples: [
          { command: 'agreement MMR-3', note: 'read the task and its version' },
          {
            command:
              'agree approve --local --task MMR-3:VERSION --reply "Build locally." --terms "No push" --authorize MMR-3',
            note: 'authorize local work only',
          },
          {
            command:
              'agree approve --task MMR-3:VERSION --reply "Yes, start." --terms "Test imports" --target main --method squash --authorize MMR-3',
            note: 'approve and authorize a start in one answer',
          },
          {
            command: 'agree delegate --task MMR-3:VERSION --reply "You merge when green."',
            note: 'delegate the merge after a fresh read',
          },
        ],
      }),
    ],
  })
    .argument('action', {
      description: 'approve, authorize, delegate or revoke (return the merge to the operator).',
      required: true,
    })
    .option('task', {
      ...text(
        'A task and the version read with agreement. Repeat in the agreed order.',
        'KEY-N:VERSION',
      ),
      multiple: true,
      required: true,
    })
    .option('reply', { ...text('The operator’s actual reply.'), required: true })
    .option('terms', text('Agreed scope, checks for each member and the group, and limits.'))
    .option('summary', text('The proposal shown if the answer came before drafting.'))
    .option('local', {
      description:
        'Approve one task outside a delivery without publication or merge. Omit target, method, merge-by and time-cap.',
      type: 'boolean',
    })
    .option('target', text('Target branch for a PR or merge.'))
    .option(
      'method',
      text(
        'Merge method (squash, rebase, merge or fast-forward). For a PR, optional only when you merge one task outside a delivery with no time cap. Supply on delegate if undecided.',
      ),
    )
    .option('merge-by', text('operator (default) or agent with explicit delegation.'))
    .option('authorize', {
      ...text('Task allowed to start. Repeat for several. Required with authorize.', 'KEY-N'),
      multiple: true,
    })
    .option('delivery', text('Existing delivery with matching terms.', 'KEY-dN'))
    .option('time-cap', text('Agreed limit in whole minutes, or none.'))
    .option('ascii', asciiOption)
    .result<AgreementValue>({ views })
    .views({ records: views.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const input = parseEngineInput(engineSchemas.recordAgreement.input, {
        action: args.action,
        authorize: options.authorize.length === 0 ? undefined : options.authorize,
        delivery: options.delivery,
        local: options.local || undefined,
        members: options.task.map(member),
        merge_by: options['merge-by'],
        method: options.method,
        reply: options.reply,
        summary: options.summary,
        target: options.target,
        terms: options.terms,
        time_cap_minutes: parseTimeCap(options['time-cap']) ?? undefined,
      });
      const view = await (await ports.engine()).recordAgreement(input);
      await out.results({
        presentation: presentationOf(host, options.ascii),
        result: agreementEncoder.parse(view),
      });
    });
}
