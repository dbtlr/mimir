import { MimirError } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import {
  CONTAINER_EDIT,
  containerDraft,
  containerSaveWaits,
  containerSummaryError,
} from '../lib/container-edit';
import type { ContainerDraft } from '../lib/container-edit';
import { engineContainer, engineTag } from './node-fixtures';

const stamp = '2026-06-01T00:00:00.000Z';

const phase = engineContainer({
  description: 'Old prose.',
  id: 'MMR-805',
  open_ended: false,
  parent: 'MMR-717',
  status: 'in_progress',
  summary: 'Every record page moves.',
  tags: [engineTag('console', stamp)],
  target: 'Dec 15',
  title: 'Phase 4: Record pages',
  type: 'phase',
});

const baseline = containerDraft(phase);
const edit = (change: Partial<ContainerDraft>): ContainerDraft => ({ ...baseline, ...change });
const { writes, settle, writeError, saveReport } = CONTAINER_EDIT;

describe('containerDraft', () => {
  it('holds the saved values, an unset target and summary as empty text', () => {
    expect(baseline).toStrictEqual({
      description: 'Old prose.',
      openEnded: false,
      parent: 'MMR-717',
      summary: 'Every record page moves.',
      tags: ['console'],
      target: 'Dec 15',
      title: 'Phase 4: Record pages',
    });
    const bare = containerDraft({ ...phase, open_ended: null, summary: null, target: null });
    expect(bare).toMatchObject({ openEnded: false, summary: '', target: '' });
  });
});

describe('container writes', () => {
  it('sends nothing when nothing changed', () => {
    expect(writes(baseline, baseline)).toStrictEqual([]);
  });

  it('sends the changed content fields, completion and target among them, in one update', () => {
    expect(
      writes(baseline, edit({ openEnded: true, target: ' Jan 5 ', title: 'Record pages ' })),
    ).toStrictEqual([
      {
        fields: { openEnded: true, target: 'Jan 5', title: 'Record pages' },
        kind: 'content',
        touched: ['title', 'openEnded', 'target'],
      },
    ]);
  });

  it('clears an emptied summary, target, or description with null', () => {
    expect(writes(baseline, edit({ description: '', summary: ' ', target: '' }))).toStrictEqual([
      {
        fields: { description: null, summary: null, target: null },
        kind: 'content',
        touched: ['summary', 'description', 'target'],
      },
    ]);
  });

  it('diffs the tags, and moves a phase whose parent changed', () => {
    expect(writes(baseline, edit({ parent: 'MMR-1', tags: ['feed'] }))).toStrictEqual([
      { kind: 'tag', name: 'feed' },
      { kind: 'untag', name: 'console' },
      { kind: 'move', to: 'MMR-1' },
    ]);
  });

  it('takes what saved into the snapshot, so a second save sends only what failed', () => {
    const draft = edit({ openEnded: true, parent: 'MMR-1' });
    const [content, moved] = writes(baseline, draft);
    expect(writes(settle(baseline, draft, [content!]), draft)).toStrictEqual([moved]);
  });
});

describe('container save rules and reports', () => {
  it('holds Save on an empty title or a summary past 256 characters', () => {
    expect(containerSaveWaits(baseline)).toBe(false);
    expect(containerSaveWaits(edit({ title: '  ' }))).toBe(true);
    expect(containerSummaryError(edit({ summary: 'x'.repeat(257) }))).toBe(
      'Summary must be 256 characters or fewer',
    );
    expect(containerSaveWaits(edit({ summary: 'x'.repeat(257) }))).toBe(true);
  });

  it('names Completion and Target in the footer note', () => {
    const content = {
      fields: { openEnded: true, target: 'Jan 5' },
      kind: 'content',
      touched: ['openEnded', 'target'],
    } as const;
    expect(saveReport([content], [{ kind: 'move', to: 'MMR-1' }])).toBe(
      "Completion and target saved. The move didn't.",
    );
  });

  it('puts a refusal that names the target under Target', () => {
    const content = {
      fields: { target: 'x', title: 'y' },
      kind: 'content',
      touched: ['title', 'target'],
    } as const;
    expect(
      writeError(content, new MimirError('validation', 'target applies only to phases')),
    ).toStrictEqual({ field: 'target', message: 'Not saved: target applies only to phases.' });
  });
});
