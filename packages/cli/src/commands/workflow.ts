/** `workflow`: one project's workflow settings, through the Engine's `workflow` read. The console alone saves them. */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { engineSchemas, parseEngineInput, workflowEncoder } from '@mimir/contract';
import type { WorkflowView } from '@mimir/contract';
import { renderWorkflow } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import type { Ports } from '../ports';
import { presentationOf } from '../render/presentation';
import { recordViews } from '../render/views';
import { boardProject } from '../scope';

type WorkflowValue = { presentation: Presentation; workflow: WorkflowView };
const workflowViews = recordViews<WorkflowValue>({
  json: (v) => v.workflow,
  jsonl: 'compact',
  records: (v) => renderWorkflow(v.workflow, v.presentation),
  table: false,
});

function revisionOf(given: string | undefined): number | undefined {
  if (given === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(given) || !Number.isSafeInteger(Number(given))) {
    throw new MimirUsageError(
      `invalid --revision: ${given}`,
      'pass a revision number, or 0 for the defaults; --history lists them',
    );
  }
  return Number(given);
}

export function workflowCommand(ports: Ports) {
  return new Command('workflow', {
    description:
      "Read one project's workflow settings: each step's method and instructions, the merge proposals, and the review models. Only the console changes them.",
    extensions: [
      helpCommand({
        examples: [
          { command: 'workflow', note: "the bound project's settings, and where each comes from" },
          { command: 'workflow -p MMR --history', note: 'when each revision was saved, too' },
          { command: 'workflow -p MMR --revision 2 -f json', note: 'an earlier revision' },
        ],
      }),
    ],
  })
    .option('project', { ...text('The project key; defaults to the clone binding.'), short: 'p' })
    .option('revision', text('An earlier revision, or 0 for the defaults.', 'n'))
    .option('history', { description: 'Add when each revision was saved.', type: 'boolean' })
    .option('ascii', asciiOption)
    .result<WorkflowValue>({ views: workflowViews })
    .views({ records: workflowViews.records }, { default: 'records' })
    .action(async ({ host, options, out }) => {
      const revision = revisionOf(options.revision);
      const project = await boardProject(
        ports,
        options.project,
        'workflow',
        (line) => {
          void out.print(line);
        },
        undefined,
        '-p',
      );
      const engine = await ports.engine();
      const workflow = workflowEncoder.parse(
        await engine.workflow(
          parseEngineInput(engineSchemas.workflow.input, {
            history: options.history,
            project,
            revision,
          }),
        ),
      );
      await out.results({ presentation: presentationOf(host, options.ascii), workflow });
    });
}
