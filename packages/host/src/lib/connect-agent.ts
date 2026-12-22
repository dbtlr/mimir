/*
 * How a remote agent connects with an access grant's token, for each client
 * the token sheet offers. The commands are those of docs/guides/remote-mcp.md.
 */

export type AgentClient = 'claude' | 'codex' | 'other';

/** The variable the commands read the token from, so no command holds it. */
export const TOKEN_VARIABLE = 'MIMIR_GRANT_TOKEN';

/** The one header a client without a command of its own sends. */
export const TOKEN_HEADER = 'Authorization: Bearer <token>';

/** What to run, or for another client the URL to give it, in `client` to reach the host whose console is served from `origin`. */
export function connectText(client: AgentClient, origin: string): string {
  const url = `${origin}/mcp`;
  switch (client) {
    case 'claude': {
      return `claude mcp add --transport http mimir ${url} --header "Authorization: Bearer $${TOKEN_VARIABLE}"`;
    }
    case 'codex': {
      return `codex mcp add mimir --url ${url} --bearer-token-env-var ${TOKEN_VARIABLE}`;
    }
    case 'other': {
      return url;
    }
    default: {
      const _exhaustive: never = client;
      return _exhaustive;
    }
  }
}

/** Whether `origin` names the computer that opens it, so it leads an agent on another one astray. */
export function isLoopbackOrigin(origin: string): boolean {
  const { hostname } = new URL(origin);
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.startsWith('127.') ||
    hostname === '[::1]'
  );
}
