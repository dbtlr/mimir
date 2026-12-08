import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { pairedDevicesQuery, pendingPairingsQuery } from '../../src/api/device-queries';
import { DevicesPage } from '../../src/routes/settings-devices';

/**
 * A cache whose device reads are in flight and never answer, so the page holds
 * its loading placeholders: the page's own reads join these fetches instead of
 * asking the stubbed host.
 */
function loadingClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  for (const { queryKey } of [pendingPairingsQuery, pairedDevicesQuery]) {
    void client.prefetchQuery({ queryFn: () => new Promise<never>(() => undefined), queryKey });
  }
  return client;
}

const client = loadingClient();

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/settings/devices'] }),
  routeTree: createRootRoute({
    component: () => (
      <div className="flex min-h-dvh flex-col bg-well-900">
        <DevicesPage />
      </div>
    ),
  }),
});

/**
 * Settings › Devices while its reads load, under a bare memory router, since
 * the page's back link is a router link (e2e/skeleton-line.test.ts).
 */
export function DevicesLoadingPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
