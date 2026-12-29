import { describe, expect, it, mock } from 'bun:test';

import { MimirError } from '@mimir/contract';
import type { WorkflowSettings } from '@mimir/contract';

import { sendWorkflow } from '../lib/workflow-save';
import type { WorkflowHost } from '../lib/workflow-save';
import { workflowSettings, workflowView } from '../test/workflow-fixtures';

/*
 * One save of a workflow draft, and what the console can say of it. A save is
 * sent once: every answer but a plain success is settled by reading the host.
 */

const base = workflowView(3);
const mine = workflowSettings({ fields: { task_merge_method: 'rebase' } });
const conflict = new MimirError('conflict', 'the settings are at revision 4, not 3');
const lost = new TypeError('Failed to fetch');

function hostOf({
  read,
  save,
}: {
  read: () => ReturnType<typeof workflowView>;
  save: () => ReturnType<typeof workflowView>;
}) {
  return {
    read: mock<WorkflowHost['read']>(async () => read()),
    save: mock<WorkflowHost['save']>(async () => save()),
  };
}
const fail = (error: Error) => () => {
  throw error;
};
const send = (host: WorkflowHost, settings: WorkflowSettings = mine) =>
  sendWorkflow(host, { base, settings });

describe('sendWorkflow', () => {
  it('sends the draft over the revision and version it was opened from, then reads that revision back', async () => {
    const saved = workflowView(4, mine);
    const host = hostOf({ read: () => saved, save: () => saved });
    expect(await send(host)).toStrictEqual({ kind: 'saved', view: saved });
    expect(host.save.mock.calls).toStrictEqual([[{ revision: 3, settings: mine, version: 'v3' }]]);
    expect(host.read.mock.calls).toStrictEqual([[4]]);
  });

  it('does not call a save confirmed when reading it back fails', async () => {
    const host = hostOf({ read: fail(lost), save: () => workflowView(4, mine) });
    const outcome = await send(host);
    expect(outcome).toMatchObject({ kind: 'failed' });
    expect(outcome).toHaveProperty('note', expect.stringMatching(/reading it back failed/u));
    expect(host.save).toHaveBeenCalledTimes(1);
  });

  it('hands a refused save the newer settings, and sends nothing again', async () => {
    const latest = workflowView(4, workflowSettings({ fields: { merge_owner: 'agent' } }));
    const host = hostOf({ read: () => latest, save: fail(conflict) });
    expect(await send(host)).toStrictEqual({ kind: 'moved', latest });
    expect(host.save).toHaveBeenCalledTimes(1);
  });

  it('treats the same number with other settings, as a restored board has, as moved', async () => {
    const restored = workflowView(3, workflowSettings({ fields: { merge_owner: 'agent' } }), {
      version: 'restored',
    });
    const host = hostOf({ read: () => restored, save: fail(conflict) });
    expect(await send(host)).toStrictEqual({ kind: 'moved', latest: restored });
  });

  it('says so when the newer settings do not load', async () => {
    const outcome = await send(hostOf({ read: fail(lost), save: fail(conflict) }));
    expect(outcome).toHaveProperty('note', expect.stringMatching(/newer settings didn’t load/u));
  });

  it.each([
    [
      'the save landed',
      workflowView(4, mine),
      { kind: 'held' as const, view: workflowView(4, mine) },
    ],
    ['it did not', base, { kind: 'failed' as const, note: expect.stringMatching(/^Not saved\./u) }],
  ])('reads the host when no answer came, and finds that %s', async (_case, newest, outcome) => {
    const host = hostOf({ read: () => newest, save: fail(lost) });
    expect(await send(host)).toStrictEqual(outcome);
    expect(host.save).toHaveBeenCalledTimes(1);
  });

  it('claims neither when no answer comes to the save or the read', async () => {
    const outcome = await send(hostOf({ read: fail(lost), save: fail(lost) }));
    expect(outcome).toHaveProperty('note', expect.stringMatching(/may have saved/u));
  });

  it('gives any other refusal in the host’s words', async () => {
    const refusal = new MimirError('validation', 'a skill name holds letters');
    const host = hostOf({ read: () => base, save: fail(refusal) });
    expect(await send(host)).toStrictEqual({
      kind: 'failed',
      note: 'Not saved: a skill name holds letters. Your draft is still here.',
    });
    expect(host.read).not.toHaveBeenCalled();
  });
});
