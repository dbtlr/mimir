import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useCreateAccessGrant } from '../api/access-grant-mutations';
import type { CreatedGrant, ListedGrant } from '../api/fns/access-grants';
import { projectsQuery } from '../api/shell-queries';
import {
  createFailure,
  GRANT_TERMS,
  grantWaits,
  newGrantInput,
  termEnd,
} from '../lib/access-grants';
import type { CreateFailure, GrantAccess, GrantDraft, GrantTerm } from '../lib/access-grants';
import { writeClipboard } from '../lib/clipboard';
import { connectText, isLoopbackOrigin, TOKEN_HEADER, TOKEN_VARIABLE } from '../lib/connect-agent';
import type { AgentClient } from '../lib/connect-agent';
import { unread, useBrowserOnline } from '../lib/connectivity';
import { dayName } from '../lib/day-folds';
import { filterProjects } from '../lib/project-switcher';
import { Mono } from './mono';
import { CopyValue } from './patterns/copy-value';
import {
  FormField,
  FormGroup,
  FormMultiRecordPicker,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import type { FormSheetResult } from './patterns/form-sheet';
import { useOpeningKey } from './patterns/opening';
import type { PickerRecord } from './patterns/record-picker';
import { projectListMessage } from './project-options';
import { SegmentedControl } from './ui/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';

/*
 * New grant: the form that creates an access grant, and the step it turns to,
 * which shows the grant's token once with the command that connects the agent
 * (DESIGN.md, Examples). The token lives in this sheet's state alone, and goes
 * as the sheet closes.
 */

const ACCESS_OPTIONS = [
  { label: 'Read', value: 'read' },
  { label: 'Write', value: 'write' },
  { label: 'Manage', value: 'manage' },
] as const satisfies readonly { label: string; value: GrantAccess }[];

const ACCESS_HELP: Record<GrantAccess, string> = {
  manage:
    'Reaches every project, including ones you add later. It also creates, archives and restores projects, and changes their settings. That includes the daily brief, which runs a paid agent.',
  read: 'Reads the work in the projects you choose. It can’t change anything.',
  write:
    'Reads and changes the work in the projects you choose. It can’t archive a project or change its settings.',
};

const CLIENT_OPTIONS = [
  { label: 'Claude Code', value: 'claude' },
  { label: 'Codex', value: 'codex' },
  { label: 'Other', value: 'other' },
] as const satisfies readonly { label: string; value: AgentClient }[];

const zone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "Never", or a term with the day it ends on: "In 90 days, 22 March 2027". */
function termText(term: GrantTerm, from: number): string {
  const end = termEnd(term, from);
  return end === undefined ? term.label : `${term.label}, ${dayName(end, zone(), from)}`;
}

export function NewGrantSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Opening key={useOpeningKey(open)} open={open} onClose={onClose} />;
}

/** One opening of the sheet, so each starts with an empty form and no token. */
function Opening({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateAccessGrant();
  const online = useBrowserOnline();
  // The day a term ends on is the day the form shows, however long it stays open.
  const [from] = useState(() => Date.now());
  const [draft, setDraft] = useState<GrantDraft>({
    access: 'read',
    name: '',
    projects: [],
    term: GRANT_TERMS[0],
  });
  const [failure, setFailure] = useState<CreateFailure>();
  const [created, setCreated] = useState<CreatedGrant>();
  const change = (next: Partial<GrantDraft>) => {
    setDraft({ ...draft, ...next });
    setFailure(undefined);
  };
  const errorAt = (at: CreateFailure['at']) => (failure?.at === at ? failure.message : undefined);
  const standing = online
    ? 'The token shows once, right after this.'
    : 'You’re offline. Reconnect to create the grant.';
  return (
    <FormSheet
      open={open}
      onClose={() => {
        // Blanked as the sheet starts to leave, so neither this state nor the element
        // that slides away, which can outlive the sheet, still holds the token.
        setCreated((made) => (made === undefined ? undefined : { ...made, token: '' }));
        onClose();
      }}
      title="New grant"
      commitLabel="Create grant"
      commitDisabled={grantWaits(draft)}
      stayOpenOnCommit
      note={errorAt('footer') ?? standing}
      noteTone={failure?.at === 'footer' ? 'error' : 'default'}
      onCommit={async () => {
        setFailure(undefined);
        try {
          setCreated(await create(newGrantInput(draft, from)));
        } catch (error) {
          setFailure(createFailure(error));
          throw error;
        }
      }}
      result={created === undefined ? undefined : connectStep(created)}
    >
      <FormField
        label="Name"
        error={errorAt('name')}
        help={
          <>
            History credits its changes to{' '}
            <span className="wrap-anywhere">
              <Mono>grant:{draft.name.trim() === '' ? 'name' : draft.name.trim()}</Mono>
            </span>
            . A name is never used twice.
          </>
        }
      >
        <FormTextInput
          value={draft.name}
          onChange={(event) => change({ name: event.target.value })}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono [font-size-adjust:var(--mono-adjust)]"
        />
      </FormField>
      <FormField label="Access" choice help={ACCESS_HELP[draft.access]}>
        <SegmentedControl<GrantAccess>
          ariaLabel="Access"
          size="field"
          options={ACCESS_OPTIONS}
          value={draft.access}
          onChange={(access) => change({ access })}
        />
      </FormField>
      {draft.access !== 'manage' && (
        <ProjectsField
          value={draft.projects}
          onChange={(projects) => change({ projects })}
          error={errorAt('projects')}
        />
      )}
      <FormField label="Expires" choice>
        <Select
          value={draft.term.value}
          onValueChange={(next) => {
            const term = GRANT_TERMS.find(({ value }) => value === next);
            if (term !== undefined) {
              change({ term });
            }
          }}
        >
          <SelectTrigger>{termText(draft.term, from)}</SelectTrigger>
          <SelectContent label="Expires">
            {GRANT_TERMS.map((term) => (
              <SelectItem key={term.value} value={term.value} label={termText(term, from)}>
                {termText(term, from)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </FormSheet>
  );
}

/** The projects a read or write grant reaches, picked from the host's active ones. */
function ProjectsField({
  value,
  onChange,
  error,
}: {
  value: readonly string[];
  onChange: (keys: string[]) => void;
  error: string | undefined;
}) {
  const projects = useQuery(projectsQuery);
  const [query, setQuery] = useState('');
  const all: PickerRecord[] = (projects.data ?? []).map(({ id, title }) => ({ id, title }));
  const shown = filterProjects(all, query);
  return (
    <FormMultiRecordPicker
      label="Projects"
      openOnPress
      value={value.map((id) => all.find((project) => project.id === id) ?? { id, title: id })}
      onValueChange={(records) => onChange(records.map(({ id }) => id))}
      query={query}
      onQueryChange={setQuery}
      records={shown}
      error={error}
      emptyText={
        projectListMessage({
          failed: projects.data === undefined && unread(projects),
          hasRows: shown.length > 0,
          loading: projects.isPending,
          query,
        }) ?? 'There are no projects yet.'
      }
    />
  );
}

/** "MMR and NORN": the keys in mono, joined as prose joins them. */
function KeyList({ keys }: { keys: readonly string[] }) {
  return new Intl.ListFormat('en-GB', { type: 'conjunction' })
    .formatToParts(keys)
    .map(({ type, value }) => (type === 'element' ? <Mono key={value}>{value}</Mono> : value));
}

/** What a grant reaches, as the token step's context line reads it. */
function Reach({ grant }: { grant: ListedGrant }) {
  if (grant.access === 'manage') {
    return 'Manage access to every project';
  }
  return (
    <>
      {grant.access === 'read' ? 'Read' : 'Write'} access to <KeyList keys={grant.projects} />
    </>
  );
}

/** The step after Create grant: the token, then how the agent connects with it. */
function connectStep({ grant, token }: CreatedGrant): FormSheetResult {
  return {
    children: (
      <>
        <CopyValue
          label="Token"
          value={token}
          copyLabel="Copy token"
          copy={writeClipboard}
          solid
          help="Copy it now. It isn’t shown again. If you lose it, revoke this grant and create another."
        />
        <FormGroup title="Connect the agent">
          <ConnectAgent />
        </FormGroup>
      </>
    ),
    context: <Reach grant={grant} />,
    title: (
      <>
        Connect{' '}
        <span className="ml-0.5 font-mono tracking-normal [font-size-adjust:var(--mono-adjust)]">
          {grant.name}
        </span>
      </>
    ),
  };
}

/** The connect command for the client the operator picks, at the address this console is served from. */
function ConnectAgent() {
  const [client, setClient] = useState<AgentClient>('claude');
  const { origin } = globalThis.location;
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl<AgentClient>
        ariaLabel="Client"
        size="field"
        fit
        options={CLIENT_OPTIONS}
        value={client}
        onChange={setClient}
      />
      <CopyValue
        key={client}
        label={client === 'other' ? 'Server URL' : 'Connect command'}
        ground="machine"
        value={connectText(client, origin)}
        copyLabel={client === 'other' ? 'Copy URL' : 'Copy command'}
        copy={writeClipboard}
        before={<Before client={client} />}
        help={
          isLoopbackOrigin(origin)
            ? 'This address works only on this computer. For an agent anywhere else, put in the address it reaches the host by.'
            : undefined
        }
      />
    </div>
  );
}

/** What to do before the command runs, or how another client takes the URL. */
function Before({ client }: { client: AgentClient }) {
  switch (client) {
    case 'claude': {
      return (
        <>
          First set <Mono>{TOKEN_VARIABLE}</Mono> to the token.
        </>
      );
    }
    case 'codex': {
      return (
        <>
          First set <Mono>{TOKEN_VARIABLE}</Mono> to the token, wherever you start Codex. Codex
          reads it each time.
        </>
      );
    }
    case 'other': {
      return (
        <>
          Choose the Streamable HTTP transport, with this URL and the header{' '}
          <Mono>{TOKEN_HEADER}</Mono>. Leave OAuth off.
        </>
      );
    }
    default: {
      const _exhaustive: never = client;
      return _exhaustive;
    }
  }
}
