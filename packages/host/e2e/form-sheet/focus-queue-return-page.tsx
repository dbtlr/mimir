import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';

import { reviewQuery } from '../../src/api/view-queries';
import { FocusQueue } from '../../src/components/focus-queue';
import { QuestionWalkthroughDemo } from '../../src/kit/question-walkthrough';
import { useBackToOpener, useOpenerFocus, useOpenerMark } from '../../src/lib/walkthrough-mark';
import { question, report } from '../../src/test/needs-you-fixtures';

/** The queue's one member: a question, so the card's Answer… opens its walkthrough. */
const REPORT = report([question('MMR-731')]);

/** A cache that holds the review read fresh, so the queue opens on it without asking the host. */
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
});
client.setQueryData(reviewQuery().queryKey, REPORT);

/** A question's walkthrough, the /kit demo's real view, at the address Answer… opens; Close goes back to the opener. */
function Questions() {
  const mark = useOpenerMark();
  const back = useBackToOpener();
  const { key, seq } = questionsRoute.useParams();
  return (
    <QuestionWalkthroughDemo
      scenario="questions"
      task={`${key}-${seq}`}
      onClose={() => {
        if (mark !== undefined) {
          back(mark);
        }
      }}
    />
  );
}

const root = createRootRoute({
  component: () => {
    // The shell's focus request after a walkthrough's Close.
    useOpenerFocus();
    return <Outlet />;
  },
});

const questionsRoute = createRoute({
  component: Questions,
  getParentRoute: () => root,
  path: '/p/$key/$seq',
});

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/?mode=focus'] }),
  routeTree: root.addChildren([
    createRoute({
      component: () => <FocusQueue offline={false} />,
      getParentRoute: () => root,
      path: '/',
    }),
    questionsRoute,
  ]),
});

/**
 * The real focus queue over a seeded review read with one question, under a
 * memory router with the question walkthrough's address and the shell's focus
 * request, so Close crosses pages (e2e/focus-queue-return.test.ts).
 */
export function FocusQueueReturnPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
