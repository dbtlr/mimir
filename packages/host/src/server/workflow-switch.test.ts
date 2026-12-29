import { describe, expect, it, mock } from 'bun:test';

import { MimirError } from '@mimir/contract';

import { movedSince, sendSwitch } from '../lib/workflow-switch';
import type { SwitchHost } from '../lib/workflow-switch';
import { workflowSettings, workflowView } from '../test/workflow-fixtures';

/*
 * One press of Turn on or Turn off, and what the console can say of it. It is
 * sent once: a refusal and a lost answer are both settled by reading the host.
 */

const off = workflowView(3, workflowSettings(), { generation: 2 });
const on = workflowView(3, workflowSettings(), { enabled: true, generation: 3 });
const rebase = workflowSettings({ fields: { task_merge_method: 'rebase' } });
const conflict = new MimirError('conflict', 'the workflow changed before the switch');
const lost = new TypeError('Failed to fetch');

type View = typeof off;
const fail = (error: Error) => () => {
  throw error;
};
const hostOf = (set: () => View, read: () => View = fail(new Error('no read expected'))) => ({
  read: mock<SwitchHost['read']>(async () => read()),
  set: mock<SwitchHost['set']>(async () => set()),
});

describe('sendSwitch', () => {
  it.each([
    ['on', off, on],
    ['off', on, { ...off, generation: 4 }],
  ])(
    'turns the workflow %s over exactly what was reviewed, and reads nothing',
    async (_, reviewed, answer) => {
      const host = hostOf(() => answer);
      expect(await sendSwitch(host, reviewed)).toStrictEqual({ kind: 'switched', view: answer });
      expect(host.set.mock.calls).toStrictEqual([
        [
          {
            enabled: !reviewed.enabled,
            generation: reviewed.generation,
            revision: 3,
            version: 'v3',
          },
        ],
      ]);
      expect(host.read).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['newer settings', off, workflowView(4, rebase, { generation: 2 })],
    ['newer settings while on', on, workflowView(4, rebase, { enabled: true, generation: 3 })],
    ['a switch there and back', off, { ...off, generation: 4 }],
  ])('hands a stale press %s to review, and sends nothing again', async (_, reviewed, latest) => {
    const host = hostOf(fail(conflict), () => latest);
    expect(await sendSwitch(host, reviewed)).toStrictEqual({ kind: 'moved', latest });
    expect(host.set).toHaveBeenCalledTimes(1);
  });

  it('says a switch someone else had already made was already made', async () => {
    const host = hostOf(fail(conflict), () => on);
    expect(await sendSwitch(host, off)).toStrictEqual({ kind: 'already', view: on });
  });

  it('says nothing was switched when a refused press cannot read what changed', async () => {
    expect(await sendSwitch(hostOf(fail(conflict), fail(lost)), off)).toMatchObject({
      kind: 'failed',
      note: expect.stringMatching(/^Nothing was switched\. .+ didn’t load/u),
    });
  });

  it('gives the host’s own reason for any other refusal, and reads nothing', async () => {
    const host = hostOf(fail(new MimirError('validation', 'only the console can switch it')));
    expect(await sendSwitch(host, off)).toStrictEqual({
      kind: 'failed',
      note: 'Nothing was switched: only the console can switch it.',
    });
    expect(host.read).not.toHaveBeenCalled();
  });

  describe('when no answer comes', () => {
    it('reads that the press landed', async () => {
      expect(
        await sendSwitch(
          hostOf(fail(lost), () => on),
          off,
        ),
      ).toStrictEqual({
        kind: 'switched',
        view: on,
      });
    });

    it.each([
      ['off', off],
      ['on', on],
    ])('reads that the workflow is still %s, and does not send again', async (word, reviewed) => {
      const host = hostOf(fail(lost), () => reviewed);
      expect(await sendSwitch(host, reviewed)).toStrictEqual({
        kind: 'failed',
        note: `The host didn’t answer. A new read shows the workflow is still ${word}. You can try again.`,
      });
      expect(host.set).toHaveBeenCalledTimes(1);
    });

    it('hands over newer settings found instead', async () => {
      const latest = workflowView(4, rebase, { generation: 2 });
      expect(
        await sendSwitch(
          hostOf(fail(lost), () => latest),
          off,
        ),
      ).toStrictEqual({
        kind: 'moved',
        latest,
      });
    });

    it('does not claim either way when the read fails too', async () => {
      expect(await sendSwitch(hostOf(fail(lost), fail(lost)), off)).toStrictEqual({
        kind: 'failed',
        note: 'The host didn’t answer, so the workflow may be on. Try again to make sure.',
        unsure: true,
      });
    });
  });
});

describe('movedSince', () => {
  it('names each changed place', () => {
    expect(movedSince(off, workflowView(4, rebase, { generation: 2 }))).toStrictEqual({
      changes: [{ part: 'task_merge_method', step: 'deliver' }],
      resaved: true,
      restored: false,
      switched: false,
    });
  });

  it('tells a restored board from a newer save', () => {
    const latest = workflowView(3, rebase, { generation: 2, version: 'restored' });
    expect(movedSince(off, latest)).toMatchObject({ resaved: true, restored: true });
  });

  it('tells a switch there and back from a save', () => {
    expect(movedSince(off, { ...off, generation: 4 })).toStrictEqual({
      changes: [],
      resaved: false,
      restored: false,
      switched: true,
    });
  });
});
