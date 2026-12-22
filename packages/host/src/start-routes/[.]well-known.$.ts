import { createFileRoute } from '@tanstack/react-router';

import { noSignInResponse } from '../server/no-sign-in';

// Sign-in discovery: every /.well-known path answers a JSON 404.
export const Route = createFileRoute('/.well-known/$')({
  server: { handlers: { ANY: () => noSignInResponse() } },
});
