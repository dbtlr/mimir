import { validation } from './errors';
import { refuseUnstorableText } from './mutations/stored-text';

/**
 * `git@host:path` — the scp-like form Git accepts for ssh remotes. The host must
 * carry a dot or a `user@`, so `foo:bar` and a Windows `C:\\path` are not remotes.
 * The user part ends at the last `@`, as OpenSSH reads it, so a username that is
 * an email address works. A user part holding `:` is refused, since Git reads
 * the host as everything before the first `:`. A host holding `?`, `#`, or a
 * backslash is refused, since the stored form cannot hold one (MMR-612). A
 * bracketed host such as `[::1]` is refused, since its `:` would split it
 * (MMR-613).
 */
const SCP_LIKE = /^(?:([^/\s:]+)@)?([^:/\s\\@?#[\]]+):(?!\/\/)(.+)$/;
/**
 * `scheme://[userinfo@]host[:port]/path`. The userinfo ends at the last `@` and
 * holds no `?`, `#`, or backslash, which end a URL's authority; the host follows
 * the same rule as the scp form (MMR-612, MMR-613).
 */
const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/\s\\?#]*@)?([^:/\s\\@?#[\]]+)(?::\d+)?\/(.+)$/i;

/**
 * Drop trailing slashes, whitespace, and a `.git` suffix (any case) until none
 * remain, so `repo / .git /` settles and no trailing space survives (MMR-612).
 * One backward scan, so a long run of suffixes costs linear time (MMR-827).
 */
function stripSuffixes(path: string | undefined): string | undefined {
  if (path === undefined) {
    return undefined;
  }
  let end = path.length;
  while (end > 0) {
    if (/[\s/]/.test(path.charAt(end - 1))) {
      end -= 1;
    } else if (end >= 4 && path.slice(end - 4, end).toLowerCase() === '.git') {
      end -= 4;
    } else {
      break;
    }
  }
  return path.slice(0, end);
}

/**
 * A host that starts with `.`, `~`, or `$` reads as a local path, such as
 * `../repo` or `~/repo`, and Git refuses a host that starts with `-`.
 */
const NOT_A_HOST_START = /^[.~$-]/;

/**
 * Reduce a Git remote URL to the identity of its repository: `host/path`, with
 * the scheme, credentials, and port dropped, the host lowercased, and a trailing
 * `/`, whitespace, or `.git` removed. The user part ends at the last `@`, as
 * OpenSSH reads it. A host holding `?`, `#`, a backslash, or a bracket (an IPv6
 * literal such as `[::1]`, MMR-613) is refused, so every accepted result is one
 * `normalizeStoredRemote` keeps unchanged (MMR-612). A host that starts with
 * `.`, `~`, `$`, or `-` is refused, so no accepted result starts the way a local
 * path such as `../repo` or `~/repo` does, and every one is a remote
 * `normalizeRemoteInput` keeps unchanged (MMR-827). A `file:` URL is a local
 * path, even with a host, and is refused. A NUL, which no remote holds and a
 * PostgreSQL text column cannot store, is refused by the shared stored-text rule (MMR-831). The ssh and https forms of one
 * repository compare equal.
 * The path keeps its case, since hosting paths can be case-sensitive. Anything
 * that is not a recognizable remote is refused.
 */
export function normalizeRemote(raw: string): string {
  refuseUnstorableText(raw, 'remote');
  const text = raw.trim();
  const url = URL_LIKE.exec(text);
  const scp = url === null ? SCP_LIKE.exec(text) : null;
  const scpHostOk = scp !== null && (scp[1] !== undefined || (scp[2] ?? '').includes('.'));
  const host = (url?.[1] ?? (scpHostOk ? scp[2] : undefined))?.toLowerCase();
  const path = stripSuffixes((url?.[2] ?? (scpHostOk ? scp[3] : undefined))?.replace(/^\/+/, ''));
  if (
    host === undefined ||
    NOT_A_HOST_START.test(host) ||
    /^file:/i.test(text) ||
    path === undefined ||
    path === '' ||
    /[?#]/.test(path)
  ) {
    throw validation(
      `not a Git remote: ${JSON.stringify(raw)}`,
      'use the clone URL, such as git@github.com:owner/repo.git or https://github.com/owner/repo',
    );
  }
  return `${host}/${path}`;
}

/**
 * A scheme-less `host/path`, the form `normalizeRemote` produces: no scheme, user
 * part, or port. Reading it as `https://host/path` applies `normalizeRemote`'s
 * host rule, which refuses a local path such as `../upstream/repo`.
 */
const SCHEMELESS = /^[^:@/]+\/./;

/**
 * Normalize a remote a client writes to a project: a clone URL or scp form, as
 * `normalizeRemote` takes, or the stored `host/path` form a read returns, so a
 * remote read back can be written back. The stored form is read as
 * `https://host/path`, so the result is the same however often it is applied.
 * Only writes take the scheme-less form: a git origin goes through
 * `normalizeRemote`, so a local-path origin is never read as a remote (MMR-827).
 */
export function normalizeRemoteInput(raw: string): string {
  const text = raw.trim();
  const remote =
    tryNormalizeRemote(text) ??
    (SCHEMELESS.test(text) ? tryNormalizeRemote(`https://${text}`) : undefined);
  // A refusal names the remote as written, not the `https://` reading of it.
  return remote ?? normalizeRemote(raw);
}

/** `normalizeRemote`, or `undefined` when `raw` is not a recognizable network remote. */
export function tryNormalizeRemote(raw: string): string | undefined {
  try {
    return normalizeRemote(raw);
  } catch {
    return undefined;
  }
}

/**
 * The `host/path` form `normalizeRemote` produces, with no scheme, credentials,
 * or port. The path may hold inner whitespace, as a written one may, but no
 * line break, which a written one never holds (MMR-609).
 */
const STORED_FORM = /^[^\s:@/?#\\]+\/[^\r\n\u2028\u2029?#]*[^\s?#/]$/;

/**
 * Normalize a remote read back from an export: an already-normalized `host/path`
 * is kept, anything else is normalized as a written remote. Refused when it is
 * not a remote.
 */
export function normalizeStoredRemote(raw: string): string {
  const text = raw.trim();
  return STORED_FORM.test(text) && !/\.git$/i.test(text) ? text : normalizeRemote(text);
}
