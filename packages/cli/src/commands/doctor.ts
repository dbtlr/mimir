/**
 * `doctor`: report read-only diagnostics of this client and its host.
 * The composition root supplies the checks; this command renders
 * them and keeps the non-gating contract: a
 * finished run exits 0 whatever it found, and only a diagnosis that cannot be
 * read fails. In a terminal the findings print on stderr and a clean run one
 * line on stdout; `json` and `jsonl` carry the findings on stdout.
 */
import { Command } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import type { Presentation } from '@mimir/render';
import { okLine } from '@mimir/render/marks';

import type { Diagnosis } from '../machine';
import type { Ports } from '../ports';
import { proseViews } from '../render/machine';
import { presentationOf } from '../render/presentation';

/** The diagnosis and how this invocation styles it. */
export type DoctorValue = { diagnosis: Diagnosis; presentation: Presentation };

const views = proseViews(
  ({ diagnosis, presentation }: Readonly<DoctorValue>) =>
    diagnosis.findings.length === 0 ? okLine(presentation, 'doctor: no problems found') : '',
  {
    json: ({ diagnosis }) => diagnosis.findings,
    // One finding per line, the NDJSON contract every Mimir surface honors.
    jsonl: ({ diagnosis }) => diagnosis.findings,
  },
);

export function doctorCommand(ports: Ports) {
  return new Command('doctor', {
    description:
      'Check this install and its host, read-only: config, credentials, host reachability, version, and token. Record health is checked on the host with mimir-host doctor. Non-gating: findings exit 0. Prints prose on a terminal and json when piped.',
    extensions: [
      helpCommand({
        examples: [
          { command: 'doctor', note: 'findings are output, not the exit status' },
          { command: 'doctor -f json', note: 'the findings as an array' },
        ],
      }),
    ],
  })
    .result<DoctorValue>({ views })
    .views({ records: views.records }, { default: 'records', piped: 'json' })
    .action(async ({ host, options, out }) => {
      const diagnosis = await ports.machine.doctor.diagnose();
      const presentation = presentationOf(host, false);
      // Findings are the loud channel: each on stderr, tagged by its informational
      // severity. Under json and jsonl they fill stdout alone, so a merged stream stays parseable.
      const view =
        Reflect.get(options, 'format') ?? (host.terminal.stdout.isTTY ? 'records' : 'json');
      if (view !== 'json' && view !== 'jsonl') {
        for (const check of diagnosis.passed ?? []) {
          await out.print(okLine(presentation, check));
        }
        for (const line of diagnosis.lines) {
          await out.print(line);
        }
        if (diagnosis.guidance !== undefined) {
          await out.print(diagnosis.guidance);
        }
      }
      await out.results({ diagnosis, presentation });
    });
}
