import { INBOX_KIND_VALUES } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import { decideHeal } from '../lib/push-heal';
import type { HealInput } from '../lib/push-heal';
import { deviceMeta, mutedText, stateCaption } from '../lib/push-text';
import {
  couldSuggestTurningOn,
  deriveThisDevice,
  notificationsValue,
  suggestsTurningOn,
} from '../lib/push-this-device';
import type { DeriveInput, ThisDeviceState } from '../lib/push-this-device';
import { device, READY, SERVED_KEY, SUBSCRIPTION } from './push-fns';

const chrome = { browser: 'Chrome', installed: false, platform: 'Mac' } as const;
const iphone = { browser: 'Safari', installed: false, platform: 'iPhone' } as const;
const mine = device({ endpoint: SUBSCRIPTION.endpoint, lastSuccessAt: '2026-11-19T09:00:00.000Z' });

const derive = (overrides: Partial<DeriveInput> = {}): ThisDeviceState =>
  deriveThisDevice({
    browser: { identity: chrome, permission: 'default', pushSupported: true },
    devices: { devices: [], state: 'listed' },
    record: null,
    status: READY,
    subscription: null,
    ...overrides,
  });

describe('deriveThisDevice', () => {
  it.each<[string, Partial<DeriveInput>, ThisDeviceState['kind'], string]>([
    ['status still loading', { status: undefined }, 'loading', ''],
    ['host not set up', { status: { state: 'unconfigured' } }, 'unconfigured', 'Push unavailable'],
    [
      'host set up wrong',
      { status: { problem: 'unset', setting: 'MIMIR_URL', state: 'misconfigured' } },
      'misconfigured',
      'Push unavailable',
    ],
    ['key unusable', { status: { state: 'key_unusable' } }, 'key_unusable', 'Push unavailable'],
    [
      'iPhone outside the Home Screen',
      { browser: { identity: iphone, permission: 'default', pushSupported: false } },
      'ios_needs_home_screen',
      'Add to Home Screen',
    ],
    [
      'a browser without push',
      { browser: { identity: chrome, permission: 'unsupported', pushSupported: false } },
      'unsupported',
      'Push unavailable',
    ],
    [
      'permission denied',
      { browser: { identity: chrome, permission: 'denied', pushSupported: true } },
      'denied',
      'Blocked',
    ],
    ['a removed record', { record: { state: 'removed' } }, 'removed', 'Off'],
    ['permission not asked', {}, 'off', 'Off'],
    [
      'granted but unknown to the host',
      {
        browser: { identity: chrome, permission: 'granted', pushSupported: true },
        subscription: SUBSCRIPTION,
      },
      'off',
      'Off',
    ],
    [
      'subscribed and listed',
      {
        browser: { identity: chrome, permission: 'granted', pushSupported: true },
        devices: { devices: [mine], state: 'listed' },
        subscription: SUBSCRIPTION,
      },
      'on',
      'On',
    ],
  ])('%s', (_name, overrides, kind, value) => {
    const state = derive(overrides);
    expect(state.kind).toBe(kind);
    expect(notificationsValue(state)).toBe(value);
  });

  it('matches this browser to its row by the endpoint the host stores', () => {
    const raw = { ...SUBSCRIPTION, endpoint: 'https://PUSH.example/this' };
    expect(
      derive({
        browser: { identity: chrome, permission: 'granted', pushSupported: true },
        devices: { devices: [mine], state: 'listed' },
        subscription: raw,
      }).kind,
    ).toBe('on');
  });

  it('puts the host before the browser, and the browser before the record', () => {
    const blocked = { identity: iphone, permission: 'denied', pushSupported: false } as const;
    expect(
      derive({ browser: blocked, record: { state: 'removed' }, status: { state: 'key_unusable' } })
        .kind,
    ).toBe('key_unusable');
    expect(derive({ browser: blocked, record: { state: 'removed' } }).kind).toBe(
      'ios_needs_home_screen',
    );
    expect(
      derive({
        browser: { identity: chrome, permission: 'denied', pushSupported: true },
        record: { state: 'removed' },
      }).kind,
    ).toBe('denied');
  });
});

describe('suggestsTurningOn (MMR-734)', () => {
  const snapshotOf = (overrides: Partial<DeriveInput>) => ({
    identity: chrome,
    permission: 'default' as const,
    pushSupported: true,
    ...overrides.browser,
  });

  it.each<[string, Partial<DeriveInput>, boolean]>([
    ['off and never asked', {}, true],
    ['still loading', { status: undefined }, false],
    ['host not set up', { status: { state: 'unconfigured' } }, false],
    ['key unusable', { status: { state: 'key_unusable' } }, false],
    [
      'iPhone outside the Home Screen',
      { browser: { identity: iphone, permission: 'default', pushSupported: false } },
      false,
    ],
    [
      'permission denied',
      { browser: { identity: chrome, permission: 'denied', pushSupported: true } },
      false,
    ],
    [
      'asked before and off',
      { browser: { identity: chrome, permission: 'granted', pushSupported: true } },
      false,
    ],
    ['removed from another device', { record: { state: 'removed' } }, false],
    [
      'already on',
      {
        browser: { identity: chrome, permission: 'granted', pushSupported: true },
        devices: { devices: [mine], state: 'listed' },
        subscription: SUBSCRIPTION,
      },
      false,
    ],
  ])('%s', (_name, overrides, expected) => {
    expect(suggestsTurningOn(derive(overrides), snapshotOf(overrides))).toBe(expected);
  });

  it('needs nothing from the host to rule out a browser that cannot or has asked', () => {
    expect(couldSuggestTurningOn(snapshotOf({}))).toBe(true);
    for (const permission of ['granted', 'denied'] as const) {
      expect(couldSuggestTurningOn({ identity: chrome, permission, pushSupported: true })).toBe(
        false,
      );
    }
    expect(
      couldSuggestTurningOn({ identity: iphone, permission: 'default', pushSupported: false }),
    ).toBe(false);
  });
});

describe('stateCaption', () => {
  const now = Date.parse('2026-11-19T11:00:00.000Z');

  it('says Turn on sends what needs you, and promises no morning push, which is off by default', () => {
    expect(stateCaption({ kind: 'off' }, chrome, now).text).toMatch(
      /^Turn on to get a notification on this device when something needs you\./,
    );
  });

  it('names the setting and the problem, never a value', () => {
    expect(
      stateCaption({ kind: 'misconfigured', problem: 'unset', setting: 'MIMIR_URL' }, chrome, now)
        .text,
    ).toBe("Notifications can't start: MIMIR_URL is unset. Fix it on the host and restart it.");
  });

  it('adds the macOS path for Chrome on a Mac, and the last delivery', () => {
    expect(stateCaption({ device: mine, kind: 'on' }, chrome, now).text).toBe(
      'Last one arrived 2h ago. Notifications arrive while Chrome is running. If a test shows nothing, check System Settings › Notifications › Google Chrome.',
    );
  });

  it('reports a newer failure over an older delivery, and no desktop hint on a phone', () => {
    const failed = device({
      ...mine,
      lastFailure: 'HTTP 410',
      lastFailureAt: '2026-11-19T10:30:00.000Z',
    });
    expect(
      stateCaption({ device: failed, kind: 'on' }, { ...iphone, installed: true }, now).text,
    ).toBe('Last attempt failed 30m ago: HTTP 410.');
  });

  it('gives the three Home Screen steps, with the platform named', () => {
    const caption = stateCaption({ kind: 'ios_needs_home_screen', platform: 'iPad' }, iphone, now);
    expect(caption.text).toContain('On iPad,');
    expect(caption.steps).toHaveLength(3);
  });

  it.each([
    [iphone, "iPhone's Settings › Notifications › Mimir"],
    [chrome, 'Site settings › Notifications › Allow'],
    [{ ...chrome, browser: 'Firefox' as const }, 'clear the Notifications block'],
    [{ ...chrome, browser: 'Safari' as const }, "browser's site settings"],
  ])('says how to undo a block', (identity, words) => {
    expect(stateCaption({ kind: 'denied' }, identity, now).text).toContain(words);
  });
});

describe('deviceMeta', () => {
  const now = Date.parse('2026-11-19T11:00:00.000Z');

  it('marks this device and the old key, and dates a failure', () => {
    expect(deviceMeta(mine, { kinds: [], now, thisDevice: true }).text).toBe(
      'This device · delivered 2h ago',
    );
    const old = device({
      currentKey: false,
      endpoint: 'x',
      lastFailure: 'HTTP 410',
      lastFailureAt: '2026-11-17T12:00:00.000Z',
    });
    expect(deviceMeta(old, { kinds: [], now, thisDevice: false })).toStrictEqual({
      oldKey: true,
      text: 'Old key · failed Nov 17: HTTP 410',
    });
  });
});

describe('mutedText', () => {
  it.each([
    [[], ''],
    [['blocked_holding'], 'Blocked, holding up work\u00A0off'],
    [['blocked'], 'Other blocked tasks\u00A0off'],
    [['delivery_stopped'], 'Stopped deliveries\u00A0off'],
    [['decisions_milestone'], 'Decisions at milestone\u00A0off'],
    [['decisions'], 'Other decisions\u00A0off'],
    [['needs_answers'], 'Tasks that need answers\u00A0off'],
    [['brief'], 'Briefs\u00A0off'],
    [['blocked', 'decisions'], '2 kinds\u00A0off'],
    [INBOX_KIND_VALUES.slice(1), '7 kinds\u00A0off'],
    [INBOX_KIND_VALUES, 'Every kind\u00A0off'],
  ] as const)('%j reads %j', (muted, text) => {
    expect(mutedText(muted, INBOX_KIND_VALUES)).toBe(text);
  });

  it('counts only the kinds with Notify on', () => {
    const notify = ['blocked_holding', 'delivery_stopped'] as const;
    expect(mutedText(['blocked', 'brief'], notify)).toBe('');
    expect(mutedText(['blocked', 'delivery_stopped'], notify)).toBe('Stopped deliveries\u00A0off');
    expect(mutedText(['blocked_holding', 'delivery_stopped'], notify)).toBe('Every kind\u00A0off');
  });
});

describe('decideHeal', () => {
  const OLD = 'https://push.example/old';
  const base: HealInput = {
    devices: { devices: [mine], state: 'listed' },
    permission: 'granted',
    pushSupported: true,
    record: { endpoint: SUBSCRIPTION.endpoint, serverKey: SERVED_KEY, state: 'on' },
    status: READY,
    subscription: SUBSCRIPTION,
  };

  it.each<[string, Partial<HealInput>, ReturnType<typeof decideHeal>]>([
    ['everything agrees', {}, { kind: 'none' }],
    [
      'case 1: the served key changed',
      { subscription: { ...SUBSCRIPTION, applicationServerKey: 'BOld' } },
      { kind: 'resubscribe', reason: 'key_changed' },
    ],
    [
      'case 2a: the browser dropped it',
      { subscription: null },
      { kind: 'resubscribe', reason: 'dropped' },
    ],
    [
      'case 2b: the browser replaced it',
      { record: { endpoint: OLD, serverKey: SERVED_KEY, state: 'on' } },
      { kind: 'adopt', staleEndpoint: OLD },
    ],
    [
      'case 3: the host no longer lists it',
      { devices: { devices: [], state: 'listed' } },
      { kind: 'mark_removed' },
    ],
    [
      'an unknown subscription key on a current-key row',
      { subscription: { ...SUBSCRIPTION, applicationServerKey: null } },
      { kind: 'none' },
    ],
    [
      'an unknown subscription key on an old-key row',
      {
        devices: { devices: [{ ...mine, currentKey: false }], state: 'listed' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'resubscribe', reason: 'key_changed' },
    ],
    [
      'an unknown subscription key with no row',
      {
        devices: { devices: [], state: 'listed' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'mark_removed' },
    ],
    [
      'an unknown subscription key whose record names another key, with no row',
      {
        devices: { devices: [], state: 'listed' },
        record: { endpoint: SUBSCRIPTION.endpoint, serverKey: 'BOld', state: 'on' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'resubscribe', reason: 'key_changed' },
    ],
    [
      'an unknown subscription key whose record names another key, on a current-key row',
      {
        record: { endpoint: SUBSCRIPTION.endpoint, serverKey: 'BOld', state: 'on' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'resubscribe', reason: 'key_changed' },
    ],
    [
      'an unknown subscription key and a record without its key, on an old-key row',
      {
        devices: { devices: [{ ...mine, currentKey: false }], state: 'listed' },
        record: { endpoint: SUBSCRIPTION.endpoint, serverKey: null, state: 'on' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'resubscribe', reason: 'key_changed' },
    ],
    [
      'an unknown subscription key and a record without its key, with no row',
      {
        devices: { devices: [], state: 'listed' },
        record: { endpoint: SUBSCRIPTION.endpoint, serverKey: null, state: 'on' },
        subscription: { ...SUBSCRIPTION, applicationServerKey: null },
      },
      { kind: 'mark_removed' },
    ],
    [
      'an endpoint spelled differently from the host’s and the record’s',
      {
        record: { endpoint: 'https://Push.Example/this', serverKey: SERVED_KEY, state: 'on' },
        subscription: { ...SUBSCRIPTION, endpoint: 'https://PUSH.example/this' },
      },
      { kind: 'none' },
    ],
    ['no record', { record: null }, { kind: 'none' }],
    ['a removed record', { record: { state: 'removed' } }, { kind: 'none' }],
    ['permission not granted', { permission: 'default' }, { kind: 'none' }],
    ['status not ready', { status: { state: 'key_unusable' } }, { kind: 'none' }],
    ['push not supported', { pushSupported: false }, { kind: 'none' }],
  ])('%s', (_name, overrides, action) => {
    expect(decideHeal({ ...base, ...overrides })).toStrictEqual(action);
  });
});
