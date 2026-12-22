import { createFileRoute } from '@tanstack/react-router';

import { handleMcp } from '../server/runtime';

export const Route = createFileRoute('/mcp')({
  server: { handlers: { ANY: ({ request }) => handleMcp(request) } },
});
