/**
 * Access-grant administration: `grant` gives a remote client a token for some
 * projects at one level, or for every project at the `manage` level, `grants`
 * lists what was given, and `revoke` takes it back. The serving host verifies a
 * grant on every call, so a change needs no restart.
 */
import { Command } from '@loomcli/core';
import type { View } from '@loomcli/core';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { table } from '@loomcli/plugins/table';
import { MimirUsageError } from '@mimir/cli/src/failures';
import { proseViews } from '@mimir/cli/src/render/machine';
import { presentationOf } from '@mimir/cli/src/render/presentation';
import { jsonViews } from '@mimir/cli/src/render/views';
import { MimirError } from '@mimir/contract';
import { ACCESS_LEVELS } from '@mimir/core';
import type { AccessGrant, AccessLevel } from '@mimir/core';
import { formatDay } from '@mimir/helpers';
import type { Presentation } from '@mimir/render';
import { noteLabel, okLine } from '@mimir/render/marks';

import type { AdminPorts } from '../ports';
import { span } from '../render';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ten years: past this a grant is meant not to expire. */
const MAX_DAYS = 3650;

// ---------------------------------------------------------------------------
// grant
// ---------------------------------------------------------------------------

/** The projects a grant reaches, for a reader. */
const projectsText = (grant: AccessGrant): string =>
  grant.access === 'manage' ? 'every project' : grant.projects.join(', ');

type GrantedValue = { grant: AccessGrant; token: string; presentation: Presentation };

const grantedViews = proseViews<GrantedValue>(
  ({ grant, presentation, token }) =>
    [
      okLine(
        presentation,
        `granted ${grant.name} ${grant.access} access to ${projectsText(grant)}`,
      ),
      `token: ${token}`,
      `${noteLabel(presentation.plain)} store the token now; the host cannot show it again`,
    ].join('\n'),
  { json: ({ grant, token }) => ({ ...grant, token }), jsonl: 'compact' },
);

function accessOf(input: string) {
  const level = ACCESS_LEVELS.find((value) => value === input);
  if (level === undefined) {
    throw new MimirUsageError(
      `unknown access level: ${input}`,
      `use one of: ${ACCESS_LEVELS.join(', ')}`,
    );
  }
  return level;
}

/** The level with its projects: a manage grant covers them all, and the others must name theirs. */
function reachOf(access: AccessLevel, projects: string[]) {
  if (access === 'manage') {
    if (projects.length > 0) {
      throw new MimirUsageError(
        'a manage grant covers every project, so it takes no --project',
        'leave out --project, or pass --access read or write',
      );
    }
    return { access };
  }
  if (projects.length === 0) {
    throw new MimirUsageError('pass --project KEY for each project the grant reaches');
  }
  return { access, projects };
}

/** The instant `days` from now, or undefined for a grant that does not expire. */
function expiryOf(days: string | undefined, now: Date): string | undefined {
  if (days === undefined) {
    return undefined;
  }
  if (!/^[1-9]\d*$/.test(days) || Number(days) > MAX_DAYS) {
    throw new MimirUsageError(`--days must be a whole number from 1 to ${String(MAX_DAYS)}`);
  }
  return new Date(now.getTime() + Number(days) * DAY_MS).toISOString();
}

export function grantCommand(ports: AdminPorts) {
  return new Command('grant', {
    description:
      'Give a remote client access to the projects you name, and print its token once. A read grant changes nothing; a write grant can also change those projects. A manage grant takes no --project: it covers every project, now and later, and can create, archive, and restore projects and change their settings. The name shows in history and is never reused.',
    extensions: [
      helpCommand({
        examples: [
          { command: 'grant judge --project MMR --access read', note: 'a read-only reviewer' },
          {
            command: 'grant builder --project MMR --project NRN --access write --days 30',
            note: 'two projects, for a month',
          },
          { command: 'grant fleet --access manage', note: 'an agent that runs the board' },
        ],
      }),
    ],
  })
    .argument('name', { description: 'What to call the grant.', required: true })
    .option('project', {
      description:
        'A project a read or write grant reaches; repeat for several. Not for a manage grant.',
      extensions: [helpInput({ placeholder: 'KEY' })],
      multiple: true,
      type: 'string',
    })
    .option('access', {
      description: 'read, write, or manage.',
      extensions: [helpInput({ placeholder: 'level' })],
      required: true,
      type: 'string',
    })
    .option('days', {
      description: 'Stop the grant after this many days; without it, the grant does not expire.',
      extensions: [helpInput({ placeholder: 'n' })],
      type: 'string',
    })
    .result<GrantedValue>({ views: grantedViews })
    .views({ records: grantedViews.records }, { default: 'records', piped: 'json' })
    .action(async ({ args, host, options, out }) => {
      const reach = reachOf(accessOf(options.access), options.project);
      const expiresAt = expiryOf(options.days, ports.now());
      const created = await (
        await ports.accessGrants()
      ).create({ ...reach, expiresAt, name: args.name });
      await out.results({ ...created, presentation: presentationOf(host, false) });
    });
}

// ---------------------------------------------------------------------------
// grants
// ---------------------------------------------------------------------------

type GrantsValue = {
  grants: AccessGrant[];
  all: boolean;
  now: Date;
  presentation: Presentation;
};

type GrantRow = {
  name: string;
  access: string;
  projects: string;
  lastUsed: string;
  created: string;
  expires: string;
  revoked: string;
};

const ACTIVE_COLUMNS = [
  { header: 'NAME', key: 'name' },
  { header: 'ACCESS', key: 'access' },
  { header: 'PROJECTS', key: 'projects' },
  { header: 'LAST USED', key: 'lastUsed' },
  { header: 'CREATED', key: 'created' },
  { header: 'EXPIRES', key: 'expires' },
] as const;

const activeTable = table<GrantRow>({ columns: ACTIVE_COLUMNS });
const allTable = table<GrantRow>({
  columns: [...ACTIVE_COLUMNS, { header: 'REVOKED', key: 'revoked' }],
});

function expiryText(expiresAt: string | null, now: Date, zone: string): string {
  if (expiresAt === null) {
    return 'never';
  }
  const day = formatDay(expiresAt, zone);
  return Date.parse(expiresAt) <= now.getTime() ? `expired ${day}` : day;
}

function grantRow(grant: AccessGrant, now: Date, zone: string): GrantRow {
  return {
    access: grant.access,
    created: formatDay(grant.created_at, zone),
    expires: expiryText(grant.expires_at, now, zone),
    lastUsed:
      grant.last_used_at === null
        ? 'never'
        : `${span(now.getTime() - Date.parse(grant.last_used_at))} ago`,
    name: grant.name,
    projects: projectsText(grant),
    revoked: grant.revoked_at === null ? '-' : formatDay(grant.revoked_at, zone),
  };
}

/** The grants as a Loom table, or the line that says there are none. */
const grantsTable: View<GrantsValue> = {
  render: ({ all, grants, now, presentation }, context) => {
    if (grants.length === 0) {
      return context.style.escape('No access grants\n');
    }
    const rows = grants.map((grant) => grantRow(grant, now, presentation.zone));
    return (all ? allTable : activeTable).render(rows, context);
  },
};

export function grantsCommand(ports: AdminPorts) {
  const views = {
    ...jsonViews<GrantsValue>({ json: ({ grants }) => grants, jsonl: ({ grants }) => grants }),
    records: grantsTable,
    table: grantsTable,
  };
  return new Command('grants', {
    description:
      'List the access grants: name, access level, projects, last use, creation date, and expiry, plus the revoked date under --all. Prints a table on a terminal and json when piped.',
    extensions: [
      helpCommand({
        examples: [
          { command: 'grants', note: 'the grants not revoked' },
          { command: 'grants --all', note: 'revoked grants too' },
        ],
      }),
    ],
  })
    .option('all', { description: 'Include revoked grants.', type: 'boolean' })
    .result<GrantsValue>({ views })
    .views({ table: views.table }, { default: 'table', piped: 'json' })
    .action(async ({ host, options, out }) => {
      const grants = await (await ports.accessGrants()).list({ all: options.all });
      await out.results({
        all: options.all,
        grants,
        now: ports.now(),
        presentation: presentationOf(host, false),
      });
    });
}

// ---------------------------------------------------------------------------
// revoke
// ---------------------------------------------------------------------------

type RevokedValue = { grant: AccessGrant; presentation: Presentation };

const revokedViews = proseViews<RevokedValue>(
  ({ grant, presentation }) => okLine(presentation, `revoked ${grant.name}`),
  { compact: true, json: ({ grant }) => grant },
);

export function revokeCommand(ports: AdminPorts) {
  return new Command('revoke', {
    description:
      "Revoke an access grant. Its token is refused from the client's next call, and its row stays, marked revoked.",
    extensions: [
      helpCommand({ examples: [{ command: 'revoke judge', note: 'the token stops working' }] }),
    ],
  })
    .argument('name', { description: "The grant's name.", required: true })
    .result<RevokedValue>({ views: revokedViews })
    .views({ records: revokedViews.records }, { default: 'records', piped: 'json' })
    .action(async ({ args, host, out }) => {
      const grant = await (await ports.accessGrants()).revoke(args.name);
      if (grant === null) {
        throw new MimirError(
          'not_found',
          `no active grant named ${args.name}`,
          "'mimir-host grants' lists the access grants",
        );
      }
      await out.results({ grant, presentation: presentationOf(host, false) });
    });
}
