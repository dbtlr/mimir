import { afterEach, describe, expect, it } from 'bun:test';

import { placeName, settingsOf, valueAt } from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';
import {
  changesIn,
  dropDraft,
  editPlace,
  forgetWorkflowDrafts,
  keepDraft,
  keptDraft,
  moveOnto,
  openDraft,
  replaceDraft,
  unsettled,
} from '../lib/workflow-open-draft';
import { workflowSettings, workflowView } from '../test/workflow-fixtures';

/* The draft a project has open: what it was opened from, and what settles it. */

const MERGES: WorkflowPlace = { part: 'merge_owner', step: 'deliver' };
const JUDGE: WorkflowPlace = { part: 'judge_model', step: 'review' };
const names = (places: readonly WorkflowPlace[]) => places.map(placeName);

const base = workflowView(3);
const latest = workflowView(4, workflowSettings({ fields: { judge_model: 'theirs' } }));
/** The save after `latest`. */
const after = (settings: Parameters<typeof workflowSettings>[0]) =>
  workflowView(5, workflowSettings(settings));

afterEach(forgetWorkflowDrafts);

describe('an open workflow draft', () => {
  it('stays over the settings it was opened from while newer ones arrive', () => {
    const edited = editPlace(openDraft(undefined, base), MERGES, 'agent');
    expect(openDraft(edited, latest).base).toBe(base);
  });

  it('starts from the newest settings while it changes nothing', () => {
    const undone = editPlace(editPlace(openDraft(undefined, base), MERGES, 'agent'), MERGES, null);
    expect(openDraft(undone, latest)).toStrictEqual(openDraft(undefined, latest));
  });

  it('keeps the base when an earlier revision or every default is put in it', () => {
    const earlier = workflowSettings({ fields: { judge_model: 'earlier' } });
    const put = replaceDraft(openDraft(undefined, latest), earlier);
    expect(put.base).toBe(latest);
    expect(names(changesIn(put))).toStrictEqual(['judge_model']);
  });

  it('waits on a clash until the operator settles it, by a choice or an edit of its own', () => {
    const mine = editPlace(openDraft(undefined, base), JUDGE, 'mine');
    const moved = moveOnto(mine, latest);
    expect(moved.base).toBe(latest);
    expect(moved.moved).toMatchObject({ restored: false, revision: 4 });
    expect(names(unsettled(moved))).toStrictEqual(['judge_model']);
    expect(valueAt(settingsOf(moved.draft), JUDGE)).toBe('mine');
    expect(names(unsettled(editPlace(moved, MERGES, 'agent')))).toStrictEqual(['judge_model']);
    expect(unsettled(editPlace(moved, JUDGE, 'theirs'))).toStrictEqual([]);
  });

  it.each([null, 'operator'])(
    'takes a default and the same choice set by the project for two values, and keeps %o',
    (kept) => {
      const agent = workflowView(3, workflowSettings({ fields: { merge_owner: 'agent' } }));
      const operator = workflowView(4, workflowSettings({ fields: { merge_owner: 'operator' } }));
      const moved = moveOnto(editPlace(openDraft(undefined, agent), MERGES, null), operator);
      expect(names(unsettled(moved))).toStrictEqual(['merge_owner']);
      const settled = editPlace(moved, MERGES, kept);
      expect(unsettled(settled)).toStrictEqual([]);
      expect(settingsOf(settled.draft).fields.merge_owner).toBe(kept);
    },
  );

  describe('moved again, as when two stale saves were out at once', () => {
    const theirs = { judge_model: 'theirs' };
    const mine = editPlace(openDraft(undefined, base), JUDGE, 'mine');
    const moved = moveOnto(mine, latest);

    it('changes nothing for a second answer with the same revision, settled or not', () => {
      expect(moveOnto(moved, latest, base)).toStrictEqual(moved);
      const settled = editPlace(moved, JUDGE, 'mine');
      expect(moveOnto(settled, latest, base)).toStrictEqual(settled);
    });

    it('still waits on the clash after an unrelated save, and says whose value it is against', () => {
      const again = moveOnto(moved, after({ fields: { ...theirs, merge_owner: 'agent' } }), base);
      expect(again.base.revision).toBe(5);
      expect(again.moved?.clashes).toStrictEqual([
        { mine: 'mine', place: JUDGE, settled: false, theirs: 'theirs' },
      ]);
      expect(settingsOf(again.draft).fields).toMatchObject({
        judge_model: 'mine',
        merge_owner: 'agent',
      });
      expect(unsettled(editPlace(again, JUDGE, 'mine'))).toStrictEqual([]);
    });

    it('sets the clash against the newest value of that place', () => {
      const again = moveOnto(moved, after({ fields: { judge_model: 'theirs again' } }), base);
      expect(again.moved?.clashes).toStrictEqual([
        { mine: 'mine', place: JUDGE, settled: false, theirs: 'theirs again' },
      ]);
    });

    it('stays held when that place goes back to what the draft was opened from', () => {
      expect(names(unsettled(moveOnto(moved, after({}), base)))).toStrictEqual(['judge_model']);
    });

    it('lets go of the clash once both hold the same value', () => {
      const again = moveOnto(moved, after({ fields: { judge_model: 'mine' } }), base);
      expect(again.moved?.clashes).toStrictEqual([]);
      expect(changesIn(again)).toStrictEqual([]);
    });

    it('does not ask again about a clash the operator settled, unless it changed since', () => {
      const settled = editPlace(moved, JUDGE, 'mine');
      const unrelated = after({ fields: { ...theirs, merge_owner: 'agent' } });
      expect(unsettled(moveOnto(settled, unrelated, base))).toStrictEqual([]);
      const changed = after({ fields: { judge_model: 'theirs again' } });
      expect(names(unsettled(moveOnto(settled, changed, base)))).toStrictEqual(['judge_model']);
    });

    it('ignores an older answer that arrives late, and still takes a restored board', () => {
      const newest = after({ fields: { judge_model: 'theirs again' } });
      const ahead = moveOnto(mine, newest);
      expect(moveOnto(ahead, latest, base)).toStrictEqual(ahead);
      // The same answer to a save sent from where the draft now stands is the board put back.
      expect(moveOnto(ahead, latest, newest).moved).toMatchObject({ restored: true, revision: 4 });
    });
  });

  it('tells a restored board from a newer save', () => {
    const mine = editPlace(openDraft(undefined, base), JUDGE, 'mine');
    const restored = { ...latest, latest_revision: 3, revision: 3 };
    expect(moveOnto(mine, restored).moved).toMatchObject({ restored: true, revision: 3 });
  });

  it('drops what a save sent, and nothing typed since', () => {
    const sent = editPlace(openDraft(undefined, base), MERGES, 'agent');
    keepDraft('MMR', sent);
    const newer = editPlace(sent, JUDGE, 'mine');
    keepDraft('MMR', newer);
    dropDraft('MMR', sent);
    expect(keptDraft('MMR')).toBe(newer);
    dropDraft('MMR', newer);
    expect(keptDraft('MMR')).toBeUndefined();
  });
});
