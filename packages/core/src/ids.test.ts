import { describe, expect, test } from 'bun:test';

import { MimirError, parseEngineInput, engineSchemas } from '@mimir/contract';

import {
  parseId,
  parseIdentity,
  parseSeedRef,
  renderArtifactRef,
  renderChangeRef,
  renderId,
  renderRuleRef,
  renderSeedRef,
} from './ids';

describe('renderId', () => {
  test('joins key and seq as KEY-seq', () => {
    expect(renderId({ key: 'MMR', seq: 16 })).toBe('MMR-16');
  });
});

describe('parseId', () => {
  test('parses a well-formed id', () => {
    expect(parseId('MMR-16')).toEqual({ key: 'MMR', seq: 16 });
    expect(parseId('AB-1')).toEqual({ key: 'AB', seq: 1 });
  });

  test('rejects malformed ids', () => {
    expect(parseId('mmr-16')).toBeNull(); // lowercase key
    expect(parseId('MMR16')).toBeNull(); // no separator
    expect(parseId('MMR-')).toBeNull(); // no seq
    expect(parseId('TOOLONG-1')).toBeNull(); // key length > 4
    expect(parseId('M-1')).toBeNull(); // key length < 2
    expect(parseId('MMR-1x')).toBeNull(); // non-numeric seq
  });

  test('round-trips with renderId', () => {
    const ref = { key: 'WXYZ', seq: 4096 };
    expect(parseId(renderId(ref))).toEqual(ref);
  });
});

describe('renderArtifactRef', () => {
  test('joins key and seq as KEY-aN', () => {
    expect(renderArtifactRef({ key: 'MMR', seq: 3 })).toBe('MMR-a3');
  });
});

describe('renderSeedRef', () => {
  test('joins key and seq as KEY-sN', () => {
    expect(renderSeedRef({ key: 'MMR', seq: 3 })).toBe('MMR-s3');
  });
});

describe('parseSeedRef', () => {
  test('parses a well-formed seed id', () => {
    expect(parseSeedRef('MMR-s7')).toEqual({ key: 'MMR', seq: 7 });
    expect(parseSeedRef('AB-s1')).toEqual({ key: 'AB', seq: 1 });
  });

  test('rejects non-seed tokens', () => {
    expect(parseSeedRef('MMR-7')).toBeNull(); // node
    expect(parseSeedRef('MMR-a7')).toBeNull(); // artifact
    expect(parseSeedRef('mmr-s7')).toBeNull(); // lowercase key
    expect(parseSeedRef('MMR-s')).toBeNull(); // no seq
    expect(parseSeedRef('MMR-s1x')).toBeNull(); // non-numeric seq
  });

  test('round-trips with renderSeedRef', () => {
    const ref = { key: 'WXYZ', seq: 4096 };
    expect(parseSeedRef(renderSeedRef(ref))).toEqual(ref);
  });
});

describe('parseIdentity', () => {
  test('a bare KEY is a project', () => {
    expect(parseIdentity('MMR')).toEqual({ key: 'MMR', kind: 'project' });
    expect(parseIdentity('AB')).toEqual({ key: 'AB', kind: 'project' });
  });

  test('KEY-seq is a node', () => {
    expect(parseIdentity('MMR-16')).toEqual({ key: 'MMR', kind: 'node', seq: 16 });
  });

  test('KEY-aN is an artifact', () => {
    expect(parseIdentity('MMR-a1')).toEqual({ key: 'MMR', kind: 'artifact', seq: 1 });
    expect(parseIdentity(renderArtifactRef({ key: 'WXYZ', seq: 42 }))).toEqual({
      key: 'WXYZ',
      kind: 'artifact',
      seq: 42,
    });
  });

  test('KEY-sN is a seed', () => {
    expect(parseIdentity('MMR-s1')).toEqual({ key: 'MMR', kind: 'seed', seq: 1 });
    expect(parseIdentity(renderSeedRef({ key: 'WXYZ', seq: 42 }))).toEqual({
      key: 'WXYZ',
      kind: 'seed',
      seq: 42,
    });
  });

  test('KEY-gN is a guidance rule and KEY-cN a guidance change', () => {
    expect(parseIdentity('MMR-g7')).toEqual({ key: 'MMR', kind: 'guidance_rule', seq: 7 });
    expect(parseIdentity('MMR-c3')).toEqual({ key: 'MMR', kind: 'guidance_change', seq: 3 });
    expect(parseIdentity(renderRuleRef({ key: 'WXYZ', seq: 42 }))?.kind).toBe('guidance_rule');
    expect(parseIdentity(renderChangeRef({ key: 'WXYZ', seq: 42 }))?.kind).toBe('guidance_change');
  });

  test('rejects malformed tokens', () => {
    expect(parseIdentity('mmr')).toBeNull(); // lowercase key
    expect(parseIdentity('M')).toBeNull(); // key too short
    expect(parseIdentity('TOOLONG')).toBeNull(); // key too long
    expect(parseIdentity('MMR-')).toBeNull(); // dangling separator
    expect(parseIdentity('MMR-a')).toBeNull(); // artifact marker, no seq
    expect(parseIdentity('MMR-s')).toBeNull(); // seed marker, no seq
    expect(parseIdentity('MMR-x1')).toBeNull(); // unknown marker
    expect(parseIdentity('MMR-b')).toBeNull(); // brief marker, no seq
    expect(parseIdentity('#1')).toBeNull(); // the dead Phase-3 echo form
  });
});

describe('a leading-zero sequence is not an id', () => {
  const spellings = [
    ['MMR-01', 'MMR-1', 'node'],
    ['MMR-s01', 'MMR-s1', 'seed'],
    ['MMR-a01', 'MMR-a1', 'artifact'],
    ['MMR-d01', 'MMR-d1', 'delivery'],
    ['MMR-q01', 'MMR-q1', 'decision'],
    ['MMR-b01', 'MMR-b1', 'brief'],
    ['MMR-g01', 'MMR-g1', 'guidance_rule'],
    ['MMR-c01', 'MMR-c1', 'guidance_change'],
  ] as const;

  test.each(spellings)('%s does not parse as any identity', (token) => {
    expect(parseIdentity(token)).toBeNull();
  });

  test.each(spellings)(
    '%s parses nowhere, but %s still parses as a %s',
    (_bad, canonical, kind) => {
      expect(parseIdentity(canonical)?.kind).toBe(kind);
    },
  );

  test('a lone zero keeps parsing, as it did', () => {
    expect(parseId('MMR-0')).toEqual({ key: 'MMR', seq: 0 });
    expect(parseIdentity('MMR-b0')?.kind).toBe('brief');
  });

  test.each(spellings)('an Engine input naming %s is refused naming %s', (bad, canonical) => {
    const refusals: (() => unknown)[] = [
      () => parseEngineInput(engineSchemas.getNode.input, { id: bad }),
      () => parseEngineInput(engineSchemas.tag.input, { ids: [bad], tags: ['x'] }),
      () => parseEngineInput(engineSchemas.depend.input, { id: 'MMR-1', on: [bad] }),
      () => parseEngineInput(engineSchemas.seedPromote.input, { id: 'MMR-s1', link: bad }),
      () =>
        parseEngineInput(engineSchemas.list.input, {
          filters: [{ field: 'parent', op: 'eq', value: bad }],
          project: 'MMR',
        }),
      () =>
        parseEngineInput(engineSchemas.next.input, {
          filters: [{ field: 'id', op: 'in', value: `MMR-2, ${bad}` }],
          project: 'MMR',
        }),
      () =>
        parseEngineInput(engineSchemas.list.input, {
          filters: [{ field: 'upstream', op: 'not-eq', value: bad }],
          project: 'MMR',
        }),
    ];
    for (const refuse of refusals) {
      let error: unknown;
      try {
        refuse();
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(MimirError);
      expect((error as MimirError).code).toBe('validation');
      expect((error as MimirError).message).toBe(`${bad} is not a canonical id; use ${canonical}`);
    }
  });

  test('a padded id anywhere in a guidance draft is refused, naming the canonical id', () => {
    const over = { action: 'reword', base_version: 1, rule: 'MMR-g1' } as const;
    for (const draft of [
      { ...over, rule: 'MMR-g01' },
      { ...over, replaces: 'MMR-g01' },
      { action: 'add', related: ['MMR-g2', 'MMR-g01'] },
      { action: 'add', sources: ['MMR-g01'] },
    ] as const) {
      for (const [method, input] of [
        ['guidanceDraft', { draft, id: 'MMR-c1' }],
        ['guidanceOpen', { drafts: [over, draft], project: 'MMR', reason: 'r', title: 't' }],
      ] as const) {
        expect(() => parseEngineInput(engineSchemas[method].input, input)).toThrow(
          'MMR-g01 is not a canonical id; use MMR-g1',
        );
      }
    }
    for (const field of ['relate', 'unrelate', 'source', 'unsource']) {
      expect(() =>
        parseEngineInput(engineSchemas.guidanceEditRule.input, {
          [field]: ['MMR-g01'],
          id: 'MMR-g2',
        }),
      ).toThrow('MMR-g01 is not a canonical id');
    }
  });

  test('canonical ids and free text pass the Engine input check', () => {
    expect(parseEngineInput(engineSchemas.getNode.input, { id: 'MMR-10' })).toEqual({
      id: 'MMR-10',
    });
    expect(parseEngineInput(engineSchemas.getBrief.input, { id: 'MMR-b0' })).toEqual({
      id: 'MMR-b0',
    });
    expect(
      parseEngineInput(engineSchemas.search.input, { project: 'MMR', query: 'MMR-01' }),
    ).toMatchObject({ query: 'MMR-01' });
    expect(
      parseEngineInput(engineSchemas.list.input, {
        filters: [{ field: 'title', op: 'eq', value: 'MMR-01' }],
        project: 'MMR',
      }),
    ).toMatchObject({ filters: [{ value: 'MMR-01' }] });
  });

  test("a phase's target is free text, so one that reads as a padded id passes", () => {
    expect(
      parseEngineInput(engineSchemas.create.input, {
        parent: 'MMR-1',
        target: 'SEP-01',
        title: 'Ship',
        type: 'phase',
      }),
    ).toMatchObject({ target: 'SEP-01' });
    expect(
      parseEngineInput(engineSchemas.update.input, { id: 'MMR-2', target: 'DEC-05' }),
    ).toMatchObject({ target: 'DEC-05' });
  });
});
