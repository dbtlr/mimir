/** `rules`: one project's guidance rules, in force by default, through the Engine's `guidanceRules` read. */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import {
  engineSchemas,
  GUIDANCE_RULE_KIND_VALUES,
  GUIDANCE_RULE_STATE_VALUES,
  guidanceEncoders,
  parseEngineInput,
} from '@mimir/contract';
import type { GuidanceRulesView } from '@mimir/contract';
import { renderGuidanceRules } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { MimirUsageError } from '../failures';
import { asciiOption, text } from '../options';
import type { Ports } from '../ports';
import { presentationOf } from '../render/presentation';
import { recordViews } from '../render/views';
import { boardProject } from '../scope';

type RulesValue = { presentation: Presentation; result: GuidanceRulesView };
const listViews = recordViews<RulesValue>({
  ids: (v) => v.result.rules.map((rule) => rule.id).join('\n'),
  json: (v) => ({ ...v.result, total: v.result.rules.length }),
  jsonl: (v) => v.result.rules,
  records: (v) => renderGuidanceRules(v.result, v.presentation),
});

export function rulesCommand(ports: Ports) {
  return new Command('rules', {
    description:
      "List one project's guidance rules (KEY-gN) and what each applies to; those in force by default.",
    extensions: [
      helpCommand({
        examples: [
          { command: 'rules', note: "the bound project's rules in force; get MMR-g1 reads one" },
          { command: 'rules -p MMR --kind architecture', note: 'one kind of rule' },
          { command: 'rules --state all', note: 'proposed and retired rules too' },
        ],
      }),
    ],
  })
    .option('project', { ...text('The project key; defaults to the clone binding.'), short: 'p' })
    .option('kind', text('principle, architecture, product, or branding.'))
    .option('state', text('in_force (default), proposed, retired, or all.'))
    .option('tag', { ...text('Only rules carrying this tag.', 'tag'), short: 't' })
    .option('related', text('Only rules related to this one.', 'KEY-gN'))
    .option('replaces', text('Only rules that took over from this one.', 'KEY-gN'))
    .option('ascii', asciiOption)
    .result<RulesValue>({ views: listViews })
    .views({ table: listViews.table }, { default: 'table' })
    .action(async ({ host, options, out }) => {
      const kind = GUIDANCE_RULE_KIND_VALUES.find((k) => k === options.kind);
      if (options.kind !== undefined && !kind) {
        throw new MimirUsageError('--kind must be principle, architecture, product, or branding');
      }
      const state = [...GUIDANCE_RULE_STATE_VALUES, 'all' as const].find(
        (s) => s === options.state,
      );
      if (options.state !== undefined && !state) {
        throw new MimirUsageError('--state must be proposed, in_force, retired, or all');
      }
      const project = await boardProject(
        ports,
        options.project,
        'rules',
        (line) => {
          void out.print(line);
        },
        undefined,
        '-p',
      );
      const engine = await ports.engine();
      const result = guidanceEncoders.rules.parse(
        await engine.guidanceRules(
          parseEngineInput(engineSchemas.guidanceRules.input, {
            kind,
            project,
            related: options.related,
            replaces: options.replaces,
            state,
            tag: options.tag,
          }),
        ),
      );
      await out.results({ presentation: presentationOf(host, options.ascii), result });
    });
}
