// Pure Node test setup: pin check + server-function stubs so client modules
// that transitively import `api/fns/engine` never pull `bun:sqlite` into Node.
// oxlint-disable vitest/require-hook
import { vi } from 'vitest';

import { PINNED_TIME_ZONE } from './global-setup';

vi.mock('@tanstack/react-start', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the factory runs hoisted; it owns its helpers
  const noop = () => async () => undefined;
  const builder = {
    handler: noop,
    middleware: () => builder,
    validator: () => builder,
  };
  return { ...actual, createServerFn: () => builder };
});

vi.mock('../api/fns/engine', () => ({
  accessGrantStore: vi.fn(),
  agentConsole: vi.fn(),
  deviceTokens: vi.fn(),
  engine: vi.fn(),
  pushNotifications: vi.fn(),
  requestOrigin: vi.fn(),
  requestOriginHeader: vi.fn(),
  t3Integration: vi.fn(),
}));

const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
if (zone !== PINNED_TIME_ZONE) {
  throw new Error(
    `host tests expect the ${PINNED_TIME_ZONE} time zone, not ${zone}: run them through the package's vite.config.ts, which pins it in src/test/global-setup.ts`,
  );
}
