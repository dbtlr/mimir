/// <reference types="vitest/jsdom" />

// Global test setup (matchers + afterEach cleanup), not a test body.
// oxlint-disable vitest/require-top-level-describe
// The matchers entry ships only named exports, so a namespace import is the
// one way to hand the whole set to expect.extend.
// oxlint-disable-next-line import/no-namespace
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';

import { forgetReadings } from '../lib/last-reading';
import { forgetLaunchAttempts } from '../lib/launch-attempts';
import { forgetReplyDrafts } from '../lib/reply-drafts';
import { forgetOpenerFocusRequest } from '../lib/walkthrough-mark';
import { forgetWhyHeld } from '../lib/why-held';
import { forgetWorkflowDrafts } from '../lib/workflow-open-draft';
import { PINNED_TIME_ZONE } from './global-setup';

// Register jest-dom's matchers by hand instead of importing
// '@testing-library/jest-dom/vitest': that entry's type augmentation predates
// Vitest 5's `Assertion<R, T>` and loses the matcher types. The corrected
// augmentation lives in jest-dom-vitest.d.ts.
// oxlint-disable-next-line vitest/require-hook
expect.extend(jestDomMatchers);

// The data-layer test seam (MMR-537). A read or write that runs through a
// server function (api/fns/<area>.ts) is mocked by function, never by path:
//
//   vi.mock('../api/fns/shell');                      // every export is a vi.fn
//   import { projects } from '../api/fns/shell';
//   vi.mocked(projects).mockResolvedValue([engineProject({ id: 'MMR' })]);
//   expect(projects).toHaveBeenCalledWith({ data: { ... } });
//
// Answers are the Engine's own output types (engine-fixtures.ts), with `Date`
// instants. An area's helper serves a whole world at once (shell-fns.ts's
// `serveShell`); a new area adds its own `<area>-fns.ts` beside it. The
// host's own `/health` probe is the one read that is not an Engine method; it
// answers a fixed build here, and a test that cares mocks `../api/health`.
//
// A server function a test forgot to mock never reaches the host: every
// server function built in a test is a stub that refuses its call. A refused
// read only errors its query, which a test can pass straight through, so each
// refusal is also recorded and fails the test in afterEach.
const unmocked = vi.hoisted(() => ({ calls: [] as string[] }));
// oxlint-disable-next-line vitest/require-hook
vi.mock('@tanstack/react-start', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // A fresh stub per server function, so a module mock gives each its own vi.fn.
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the factory runs hoisted; it owns its helpers
  const refuse = () => async () => {
    unmocked.calls.push(expect.getState().currentTestName ?? 'a test');
    throw new Error(
      'an unmocked server function was called: mock its module by function (see test/setup.ts)',
    );
  };
  const builder = {
    handler: refuse,
    middleware: () => builder,
    validator: () => builder,
  };
  return { ...actual, createServerFn: () => builder };
});
// The host's server graph (its store and core) never loads in the browser test
// environment; no stubbed server function reaches it.
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/engine', () => ({
  accessGrantStore: vi.fn(),
  agentConsole: vi.fn(),
  deviceTokens: vi.fn(),
  engine: vi.fn(),
  inboxPage: vi.fn(),
  kindSettings: vi.fn(),
  pushNotifications: vi.fn(),
  requestOrigin: vi.fn(),
  requestOriginHeader: vi.fn(),
  setKindSetting: vi.fn(),
  t3Integration: vi.fn(),
}));
// Every page reads the inbox for the alert's and the sidebar's count, and a page that
// shows a record reads it to mark the record's entry, so every file gets an empty
// inbox by default; a test of any of them mocks the module itself
// (`vi.mock('../api/fns/attention')`) and serves its own (inbox-fns.ts).
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/attention', () => ({
  dismissInboxEntry: vi.fn(),
  inboxPage: vi.fn(async () => []),
  kindSettings: vi.fn(async () => []),
  readInboxEntry: vi.fn(async () => null),
  setKindSetting: vi.fn(),
}));
// The Open in T3 origin is read wherever a task's agent context shows, so every
// file gets the unconfigured T3 integration by default; a T3 test mocks the
// module itself (`vi.mock('../api/fns/t3')`) and serves its own state.
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/t3', () => ({
  connectT3: vi.fn(),
  launchChangeT3: vi.fn(),
  launchPieceT3: vi.fn(),
  launchT3: vi.fn(),
  t3Catalog: vi.fn(),
  t3Origin: vi.fn(async () => ({ origin: null })),
  t3Status: vi.fn(),
}));
// The agent card and the work pages' Now read the agent runtime, so every file
// gets the unconfigured runtime with nothing running by default; an agent test
// mocks the module itself (`vi.mock('../api/fns/agent')`) and serves its own state.
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/agent', () => ({
  agentActivity: vi.fn(async () => ({ running: null })),
  briefRun: vi.fn(async () => ({ state: 'unconfigured' })),
  cancelGroom: vi.fn(),
  groomCard: vi.fn(async () => ({ state: 'unconfigured' })),
  startBrief: vi.fn(),
  startGroom: vi.fn(),
}));
// Every project page reads its latest brief for the Brief tab's dot, so every
// file gets a project with no brief by default; a brief test mocks the module itself
// (`vi.mock('../api/fns/briefs')`) and serves its own briefs (brief-fixtures.ts).
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/briefs', () => ({
  briefChanges: vi.fn(async () => null),
  briefRecords: vi.fn(async () => []),
  getBrief: vi.fn(),
  latestBrief: vi.fn(async () => null),
}));
// Every project page counts the rules in force for its Guidance tab, so every file
// gets a project with none by default; a guidance test mocks the module itself
// (`vi.mock('../api/fns/guidance')`) and serves its own (guidance-fns.ts).
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/guidance', () => ({
  getGuidanceChange: vi.fn(),
  getGuidanceRule: vi.fn(),
  guidanceAnswer: vi.fn(),
  guidanceApprove: vi.fn(),
  guidanceChanges: vi.fn(async () => []),
  guidanceDecline: vi.fn(),
  guidanceDraft: vi.fn(),
  guidanceEditChange: vi.fn(),
  guidanceEditRule: vi.fn(),
  guidanceFollowUps: vi.fn(),
  guidanceOpen: vi.fn(),
  guidanceRemove: vi.fn(),
  guidanceRules: vi.fn(async () => ({ guidance_number: 0, rules: [] })),
  guidanceSearch: vi.fn(),
  guidanceSendBack: vi.fn(),
}));
// A project's Details tab reads its workflow, so every file gets one with nothing saved by
// default; a workflow test mocks the module itself (`vi.mock('../api/fns/workflow')`).
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/workflow', async () => {
  const { workflowView } = await import('./workflow-fixtures');
  return { saveWorkflow: vi.fn(), workflow: vi.fn(async () => workflowView(0)) };
});
// A task page reads its task's pickup, so every file gets a project whose workflow is off by
// default; an agreement test mocks the module itself (`vi.mock('../api/fns/pickup')`).
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/fns/pickup', () => ({ answerPickup: vi.fn(), pickup: vi.fn(async () => null) }));
// oxlint-disable-next-line vitest/require-hook
vi.mock('../api/health', () => ({
  fetchHealth: async () => ({
    minClient: '0.26.0-next',
    schema: 1,
    status: 'ok',
    version: '0.0.0',
  }),
}));

// The zone is pinned in global-setup.ts, before any worker starts; a test file
// cannot change it. Fail fast when a run skipped the global setup, rather than
// letting every date assertion fail one by one.
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
if (zone !== PINNED_TIME_ZONE) {
  throw new Error(
    `host tests expect the ${PINNED_TIME_ZONE} time zone, not ${zone}: run them through the package's vite.config.ts, which pins it in src/test/global-setup.ts`,
  );
}

// Node 26 defines its own global localStorage, so Vitest does not replace it
// while copying jsdom's globals. Point the browser global at jsdom's in-memory
// storage instead of requiring Node's persistent --localstorage-file.
const jsdomStorage = jsdom.window.localStorage;
// This must run during setup, before test modules import browser code.
// oxlint-disable-next-line vitest/require-hook
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  get: () => jsdomStorage,
});

// jsdom exposes scrollTo but reports every call as "not implemented". Tests do
// not observe viewport position, so use the browser-shaped no-op and keep the
// suite free of false error output from router scroll restoration.
// oxlint-disable-next-line vitest/require-hook
Object.defineProperty(globalThis, 'scrollTo', {
  configurable: true,
  value: () => {},
});

// jsdom has no scrollIntoView. The jump palette scrolls its highlighted row
// into view; tests do not observe scroll position, so a no-op stands in.
// oxlint-disable-next-line vitest/require-hook
Object.defineProperty(Element.prototype, 'scrollIntoView', {
  configurable: true,
  value: () => {},
});

// UI SDK's overlays (the Dialog and Alert Dialog primitives) ask the DOM for
// animations and popover support that jsdom lacks (the ui-sdk skill's
// testing reference lists these stubs). With none running, a closing overlay
// unmounts at once, and the stubs change nothing about what a test observes.
// oxlint-disable-next-line vitest/require-hook
Object.defineProperties(Element.prototype, {
  checkVisibility: { configurable: true, value: () => true },
  getAnimations: { configurable: true, value: () => [] },
});
// oxlint-disable-next-line vitest/require-hook
Object.defineProperties(HTMLElement.prototype, {
  hidePopover: { configurable: true, value: () => {} },
  showPopover: { configurable: true, value: () => {} },
});
// jsdom hides [popover] content; UI SDK renders its overlays as popovers.
// oxlint-disable-next-line vitest/require-hook
document.head.append(
  Object.assign(document.createElement('style'), {
    textContent: '[popover] { display: block !important }',
  }),
);
// UI SDK reads paint timing from `performance` when an overlay opens. jsdom has
// none, and Vitest's fake clock swaps `performance` for a fake without it, so
// the stub is applied again each time a test installs fake timers.
function stubPaintTiming() {
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] });
  }
}
// oxlint-disable-next-line vitest/require-hook
stubPaintTiming();
const installFakeTimers = vi.useFakeTimers.bind(vi);
vi.useFakeTimers = (...args: Parameters<typeof vi.useFakeTimers>) => {
  const result = installFakeTimers(...args);
  stubPaintTiming();
  return result;
};

// Every media query answers "no match": the phone layout and the dark theme, whatever the
// environment. Installed unconditionally because jsdom 31.1 ships a matchMedia that matches
// its 1024 × 768 window, which would switch every suite to the desktop layout.
// theme.test.ts stubs it per-case for OS-pref tests.
if (typeof globalThis !== 'undefined') {
  globalThis.matchMedia = (query: string) =>
    ({
      addEventListener: () => {},
      addListener: () => {},
      dispatchEvent: () => false,
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: () => {},
      removeListener: () => {},
    }) as MediaQueryList;
}

// jsdom has no ResizeObserver; UI SDK's Drawer and Toast measure with one. A stub never reports a size.
if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom has no Web Animations; UI SDK's sheet presentation (a Select's bottom list on a phone)
// holds its backdrop's dim with `animate()`. A paused, finished animation stands in for it.
function stubAnimate() {
  return {
    addEventListener() {},
    cancel() {},
    currentTime: 0,
    finish() {},
    finished: Promise.resolve(),
    onfinish: null,
    pause() {},
    play() {},
    playbackRate: 1,
    removeEventListener() {},
    reverse() {},
  };
}
if (typeof Element.prototype.animate !== 'function') {
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: stubAnimate });
}

// Keep test-environment costs out of the first test's waits (MMR-525).
// beforeAll runs after the test file's imports.
beforeAll(() => {
  // Each file's fresh jsdom parses its default stylesheet on the first
  // getComputedStyle, and each worker loads ICU data on the first
  // Intl.DateTimeFormat. Pay both here, once, instead of inside whichever
  // test's findBy reaches them first.
  getComputedStyle(document.body).getPropertyValue('direction');
  new Intl.DateTimeFormat().resolvedOptions();
});

afterEach(() => {
  cleanup();
  forgetOpenerFocusRequest();
  forgetWhyHeld();
  forgetReadings();
  forgetLaunchAttempts();
  forgetReplyDrafts();
  forgetWorkflowDrafts();
  // Ends a watch for a double press's second (double-press.ts), which outlives its test: every
  // jsdom press lands at 0, 0, so the next test's first would count as one.
  document.dispatchEvent(new MouseEvent('pointerdown', { clientX: 10_000 }));
  const calls = unmocked.calls.splice(0);
  if (calls.length > 0) {
    throw new Error(
      `${calls[0] ?? 'a test'} called an unmocked server function ${String(calls.length)}×: mock its module by function (see test/setup.ts)`,
    );
  }
});

// Each file gets a fresh global under vmThreads, but process.env belongs to the
// worker and outlives the file. Put it back after every file, so a test that
// writes it cannot reach the next file in the same worker.
const envAtStart = { ...process.env };
afterAll(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in envAtStart)) {
      Reflect.deleteProperty(process.env, key);
    }
  }
  Object.assign(process.env, envAtStart);
});
