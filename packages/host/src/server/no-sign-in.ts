/**
 * The answer to a probe under `/.well-known/`. An MCP client that gets a 401
 * looks there for a sign-in to offer. The host has none, so the client must
 * read a refusal, not the console's HTML shell with a 200.
 */
export function noSignInResponse(): Response {
  return Response.json(
    {
      error: {
        code: 'not_found',
        hint: "send an access grant's token to /mcp as Authorization: Bearer <token>",
        message: 'the host has no sign-in to discover',
      },
    },
    { headers: { 'cache-control': 'no-store' }, status: 404 },
  );
}
