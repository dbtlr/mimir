import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import {
  engineSchemas,
  parseEngineInput,
  progressEncoder,
  WORKFLOW_PROGRESS_ROLE_VALUES,
  WORKFLOW_PROGRESS_STATE_VALUES,
  WORKFLOW_STEP_VALUES,
} from '@mimir/contract';
import type { WorkflowProgressView } from '@mimir/contract';
import { renderProgress } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { asciiOption, text } from '../options';
import type { Ports } from '../ports';
import { presentationOf } from '../render/presentation';
import { recordViews } from '../render/views';

type ProgressValue = { result: WorkflowProgressView; presentation: Presentation };

const views = recordViews<ProgressValue>({
  ids: ({ result }) => result.id,
  json: ({ result }) => result,
  jsonl: 'compact',
  records: ({ result, presentation }) => renderProgress(result, presentation),
});

const subject = {
  description: 'A task (KEY-N) or shared delivery (KEY-dN).',
  required: true,
} as const;

export function progressCommand(ports: Ports) {
  return new Command('progress', {
    description: 'Read the current workflow step, review roles, results and version for a handoff.',
  })
    .argument('id', subject)
    .option('history', { description: 'Include every entry, oldest first.', type: 'boolean' })
    .option('ascii', asciiOption)
    .result<ProgressValue>({ views })
    .views({ records: views.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const engine = await ports.engine();
      const view = await engine.progress({ history: options.history, id: args.id });
      await out.results({
        presentation: presentationOf(host, options.ascii),
        result: progressEncoder.parse(view),
      });
    });
}

export function recordProgressCommand(ports: Ports) {
  return new Command('record-progress', {
    description:
      'Record progress for one step or review role. This changes no permissions or task state.',
    extensions: [
      helpCommand({
        details:
          'Use waiting before work begins, uncertain when an attempt’s outcome is unknown and interrupted once it has stopped without a result. Recover outstanding results before retrying.',
        examples: [
          { command: 'progress MMR-3', note: 'read the version before writing' },
          {
            command:
              'record-progress MMR-3 --version VERSION --request-id review-1 --step review --state started --attempt panel-1 --work-revision COMMIT --next "Start the reviewer"',
            note: 'start a review step',
          },
        ],
      }),
    ],
  })
    .argument('id', subject)
    .option('version', { ...text('Exact version from the latest progress read.'), required: true })
    .option('request-id', {
      ...text('Unique write ID. Reuse only to retry the identical request.'),
      required: true,
    })
    .option('step', {
      ...text(`Workflow step (${WORKFLOW_STEP_VALUES.join(', ')}).`),
      required: true,
    })
    .option('state', {
      ...text(`Progress state (${WORKFLOW_PROGRESS_STATE_VALUES.join(', ')}).`),
      required: true,
    })
    .option('work-revision', { ...text('Commit ID or durable work reference.'), required: true })
    .option('next', { ...text('What the next agent should do.'), required: true })
    .option(
      'role',
      text(`Review role (${WORKFLOW_PROGRESS_ROLE_VALUES.join(', ')}). Omit for the step.`),
    )
    .option('attempt', text('Harness attempt ID. Required except when waiting to start.'))
    .option('model', text('Exact model ID when starting a role.'))
    .option('provider', text('Authorized provider when starting a role.'))
    .option(
      'result',
      text(
        "Durable result reference on completion. For a reviewer, a findings reference or 'clean'.",
      ),
    )
    .option('reason', text('Why the step or role is waiting, interrupted or uncertain.'))
    .option('ascii', asciiOption)
    .result<ProgressValue>({ views })
    .views({ records: views.records }, { default: 'records' })
    .action(async ({ args, host, options, out }) => {
      const input = parseEngineInput(engineSchemas.recordProgress.input, {
        attempt: options.attempt,
        id: args.id,
        model: options.model,
        next: options.next,
        provider: options.provider,
        reason: options.reason,
        request_id: options['request-id'],
        result: options.result,
        role: options.role,
        state: options.state,
        step: options.step,
        version: options.version,
        work_revision: options['work-revision'],
      });
      const view = await (await ports.engine()).recordProgress(input);
      await out.results({
        presentation: presentationOf(host, options.ascii),
        result: progressEncoder.parse(view),
      });
    });
}
