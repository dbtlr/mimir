import { describe, expect } from 'vitest';

import {
  idsThatFit,
  kindName,
  kindTagLabel,
  kindTagOptions,
  onColumn,
  recordsTotal,
  splitKindTags,
} from '../lib/artifacts';

describe('an artifact’s kind (MMR-725)', () => {
  it('reads a kind: tag first, before a bare kind tag earlier in the list', () => {
    expect(splitKindTags(['spec', 'doctor', 'kind:shaping'])).toStrictEqual({
      kind: 'shaping',
      rest: ['spec', 'doctor'],
    });
  });

  it('reads the first bare kind tag when no kind: tag is set', () => {
    expect(splitKindTags(['workspace_unconsolidated', 'report', 'spec'])).toStrictEqual({
      kind: 'report',
      rest: ['workspace_unconsolidated', 'spec'],
    });
  });

  it.each(['session_summary', 'plan', 'mock', 'investigation', 'spike', 'audit', 'verification'])(
    'reads the bare %s tag as a kind',
    (tag) => {
      expect(splitKindTags([tag]).kind).toBe(tag);
    },
  );

  it('reads no kind from plain tags, workspace_unconsolidated included', () => {
    expect(splitKindTags(['workspace_unconsolidated', 'doctor'])).toStrictEqual({
      kind: undefined,
      rest: ['workspace_unconsolidated', 'doctor'],
    });
  });

  it('keeps a second kind: tag and a bare "kind:" as plain tags', () => {
    expect(splitKindTags(['kind:spec', 'kind:session', 'kind:'])).toStrictEqual({
      kind: 'spec',
      rest: ['kind:session', 'kind:'],
    });
  });

  it('names a kind in sentence case, as a word', () => {
    expect(kindName('session_summary')).toBe('Session summary');
    expect(kindName('spec')).toBe('Spec');
  });
});

/** The tag the Spec pill filters by, given the loaded rows' tags and the URL's. */
const specTag = (rowTags: string[][], chosen: string | undefined) =>
  kindTagOptions(rowTags, chosen).find((o) => o.label === 'Spec')?.tag;

describe('kind tags as filter values', () => {
  it('names a kind tag by its kind, and a plain tag not at all', () => {
    expect(kindTagLabel('kind:spec')).toBe('spec');
    expect(kindTagLabel('session_summary')).toBe('session_summary');
    expect(kindTagLabel('doctor')).toBeUndefined();
    expect(kindTagLabel('workspace_unconsolidated')).toBeUndefined();
  });

  it('offers the fixed kinds in order, then kind: tags the rows show or the URL chose, once each', () => {
    const options = kindTagOptions([['kind:review', 'spec'], ['kind:review']], 'kind:other');
    expect(options.map((o) => o.label)).toStrictEqual([
      'Session summary',
      'Spec',
      'Plan',
      'Mock',
      'Investigation',
      'Report',
      'Spike',
      'Audit',
      'Verification',
      'Review',
      'Other',
    ]);
    expect(options.at(-2)?.tag).toBe('kind:review');
  });

  it('offers one pill per kind when the rows spell it both ways', () => {
    const specs = kindTagOptions([['kind:spec'], ['spec']], undefined).filter(
      (o) => o.label === 'Spec',
    );
    expect(specs).toStrictEqual([{ label: 'Spec', tag: 'kind:spec' }]);
  });

  it("filters a kind by the spelling the rows use, or the URL's", () => {
    expect(specTag([['kind:spec']], undefined)).toBe('kind:spec');
    expect(specTag([['spec']], undefined)).toBe('spec');
    expect(specTag([], undefined)).toBe('spec');
    expect(specTag([['kind:spec']], 'spec')).toBe('spec');
  });

  it('does not offer a plain tag as a kind', () => {
    const values = kindTagOptions([['doctor']], 'doctor').map((o) => o.tag);
    expect(values).not.toContain('doctor');
  });
});

describe('a wide Artifacts row’s On column (MMR-979)', () => {
  it('names every record when there are three or fewer', () => {
    expect(onColumn([])).toStrictEqual({ more: 0, named: [] });
    expect(onColumn(['a', 'b', 'c'])).toStrictEqual({ more: 0, named: ['a', 'b', 'c'] });
  });

  it('names two and counts the rest from four on', () => {
    expect(onColumn(['a', 'b', 'c', 'd'])).toStrictEqual({ more: 2, named: ['a', 'b'] });
    expect(onColumn(['a', 'b', 'c', 'd', 'e'])).toStrictEqual({ more: 3, named: ['a', 'b'] });
  });
});

describe('an Artifact row’s records (MMR-1011)', () => {
  it('gives the total in words, singular at one', () => {
    expect(recordsTotal(5)).toBe('On 5 records');
    expect(recordsTotal(1)).toBe('On 1 record');
    expect(recordsTotal(1200)).toBe('On 1,200 records');
  });

  it('names the most IDs whose records fit the room', () => {
    const widths = [80, 130, 180];
    expect(idsThatFit(widths, 200)).toBe(3);
    expect(idsThatFit(widths, 180)).toBe(3);
    expect(idsThatFit(widths, 179.5)).toBe(2);
    expect(idsThatFit(widths, 80)).toBe(1);
  });

  it('names none when not even one ID fits, so the line gives the total', () => {
    expect(idsThatFit([80, 130, 180], 79)).toBe(0);
    expect(idsThatFit([80], -8)).toBe(0);
    expect(idsThatFit([], 500)).toBe(0);
  });
});
