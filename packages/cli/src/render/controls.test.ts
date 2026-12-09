import { describe, expect, test } from 'bun:test';

import { visibleControls, visibleData } from './controls';

/** Every C0 control but newline and tab, DEL, and every C1 control, as code points. */
const CONTROLS = [
  ...Array.from({ length: 32 }, (_, code) => code).filter((code) => code !== 9 && code !== 10),
  127,
  ...Array.from({ length: 32 }, (_, index) => 128 + index),
];

/** A function holding a control, to show a function passes through. */
const render = (): string => '\u001B';

describe('visibleControls', () => {
  test('a C0 control prints as its hex escape, ESC and BEL included', () => {
    expect(visibleControls('a\u001B[2Jb\u0007c')).toBe(String.raw`a\x1b[2Jb\x07c`);
    expect(visibleControls('\u0000\r\u000B\u000C\u001F')).toBe(String.raw`\x00\x0d\x0b\x0c\x1f`);
  });

  test('DEL prints as its hex escape', () => {
    expect(visibleControls('a\u007Fb')).toBe(String.raw`a\x7fb`);
  });

  test('a C1 control prints as its Unicode escape, CSI and NEL included', () => {
    expect(visibleControls('\u009B2J\u0085\u0080\u009F')).toBe(
      String.raw`\u009b2J\u0085\u0080\u009f`,
    );
  });

  test('newline and tab are kept', () => {
    expect(visibleControls('one\ntwo\tthree')).toBe('one\ntwo\tthree');
  });

  test('ordinary Unicode is untouched', () => {
    const text = 'café ✓ › ∞ 漢字 😀 \u00A0 non-breaking — dash';
    expect(visibleControls(text)).toBe(text);
  });

  test('no control but newline and tab survives the escape', () => {
    for (const control of CONTROLS) {
      const shown = visibleControls(`x${String.fromCharCode(control)}y`);
      const codes = Array.from({ length: shown.length }, (_, index) => shown.charCodeAt(index));
      expect(codes.filter((code) => CONTROLS.includes(code))).toEqual([]);
    }
  });

  test('stored text that spells an escape is set apart from an escaped control', () => {
    // A backslash doubles where it would otherwise read as the start of an escape.
    expect(visibleControls(String.raw`\x1b[2J`)).toBe(String.raw`\\x1b[2J`);
    expect(visibleControls(String.raw`\u009b`)).toBe(String.raw`\\u009b`);
    expect(visibleControls(String.raw`a\\x07`)).toBe(String.raw`a\\\\x07`);
    expect(visibleControls('\\\u001B')).toBe(String.raw`\\\x1b`);
    expect(visibleControls('\u001B')).not.toBe(visibleControls(String.raw`\x1b`));
  });

  test('any other backslash is left as written', () => {
    expect(visibleControls(String.raw`match \s+ and \d, C:\Temp, trailing \ `)).toBe(
      String.raw`match \s+ and \d, C:\Temp, trailing \ `,
    );
    // Code, paths, and quoted escapes that spell no control print as stored (MMR-q19).
    const ordinary = String.raw`C:\Users\xavier \\d+ "\u00e9" \x41 \u0301 a\\b \x7e`;
    expect(visibleControls(ordinary)).toBe(ordinary);
  });
});

describe('visibleData', () => {
  test('every string in nested objects and arrays is escaped, keys too', () => {
    const data: Record<string, unknown> = {
      count: 2,
      items: [{ tags: ['t\u0007'], title: 'a\u001B[31mred' }],
      missing: null,
      on: true,
    };
    data['k\u001B'] = 'v';
    expect(visibleData(data)).toEqual({
      count: 2,
      items: [{ tags: [String.raw`t\x07`], title: String.raw`a\x1b[31mred` }],
      [String.raw`k\x1b`]: 'v',
      missing: null,
      on: true,
    });
  });

  test('data with no control comes back equal, and the input is not changed', () => {
    const data = { nested: { list: ['a', 'b'] }, title: 'Plain' };
    const copy = structuredClone(data);
    expect(visibleData(data)).toEqual(copy);
    const hostile = { title: '\u001B' };
    visibleData(hostile);
    expect(hostile.title).toBe('\u001B');
  });

  test('a value that is not plain data passes through as it is', () => {
    const when = new Date('2026-01-01T00:00:00.000Z');
    const out = visibleData({ render, when });
    expect(out.when).toBe(when);
    expect(out.render).toBe(render);
  });
});
