import { createFileRoute } from '@tanstack/react-router';

import { handleDeviceMcp } from '../server/runtime';

export const Route = createFileRoute('/device/mcp')({
  server: { handlers: { ANY: ({ request }) => handleDeviceMcp(request) } },
});
