import { createFileRoute } from '@tanstack/react-router';

import { methodNotAllowed } from '../server/pairing';
import { handleT3Callback } from '../server/runtime';

// Where T3 Code's OAuth flow returns the browser.
export const Route = createFileRoute('/auth/t3/callback')({
  server: {
    handlers: {
      ANY: () => methodNotAllowed('GET'),
      GET: ({ request }) => handleT3Callback(request),
      // A HEAD (a link prefetcher, say) must not consume the state or redeem the code.
      HEAD: () => methodNotAllowed('GET'),
    },
  },
});
