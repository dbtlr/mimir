import { describe, expect, it } from 'vitest';

import { replyPins } from '../components/patterns/feed/preview-panel';

/*
 * Where a preview's reply sits (DESIGN.md, Reply): pinned over the footer, or
 * in the scrolling body under the reason.
 */

/** A 600 room under a 100 header, whose body must keep 90 in view beside a 140 field. */
const ROOM = { body: 900, field: 140, header: 100, minBody: 90, room: 600, typing: false };

describe('replyPins', () => {
  it.each([
    ['a long body keeps its least view above the field', {}, true],
    ['exactly the least view is left', { room: 330 }, true],
    ['the field would take from the least view', { room: 329 }, false],
    ['everything fits, however short the panel', { body: 220, room: 320 }, true],
    ['the phone keyboard is open on the box', { typing: true }, false],
    ['the keyboard is open, though everything fits', { body: 220, typing: true }, false],
  ])('%s', (_when, change, pinned) => {
    expect(replyPins({ ...ROOM, ...change })).toBe(pinned);
  });
});
