import { useState } from 'react';

import { OfflineBanner } from '../components/offline-banner';
import { ActionMenu } from '../components/patterns/action-menu';
import { Composer } from '../components/patterns/composer';
import { CopyValue } from '../components/patterns/copy-value';
import { DestructiveConfirm } from '../components/patterns/destructive-confirm';
import {
  FormCheckRow,
  FormField,
  FormGroup,
  FormGrowTextArea,
  FormMultiRecordPicker,
  FormProseEditor,
  FormRecordPicker,
  FormSheet,
  FormTextArea,
  FormTextInput,
  FormTokenInput,
} from '../components/patterns/form-sheet';
import { NavigationDrawer } from '../components/patterns/navigation-drawer';
import { toast } from '../components/patterns/notice';
import { NoticeBanner } from '../components/patterns/notice-banner';
import { Reason } from '../components/patterns/reason';
import {
  RecordPicker,
  RecordSwitcher,
  RecordSwitcherAction,
  RecordSwitcherGroup,
  RecordSwitcherItem,
} from '../components/patterns/record-picker';
import {
  Walkthrough,
  WalkthroughBack,
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughChoices,
  WalkthroughCommit,
  WalkthroughHeading,
  WalkthroughNext,
  WalkthroughNote,
  WalkthroughRow,
} from '../components/patterns/walkthrough';
import { ActionButton } from '../components/ui/action-button';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '../components/ui/combobox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import { writeClipboard } from '../lib/clipboard';
import { Sample, Section } from './section';

/** The offline example's last sync, so the console's own banner reads "3m ago". */
const THREE_MINUTES_AGO = Date.now() - 3 * 60_000;

/** The input patterns built on the overlay primitives. */
export function PatternsKit() {
  return (
    <Section title="Patterns">
      <DestructiveConfirmSample />
      <CopyValueSample />
      <ReasonSample label="reason · optional" required={false} commit="Park" />
      <ReasonSample label="reason · required" required commit="Reject" />
      <ReasonSample
        label="reason · destructive commit"
        required
        commit="Abandon delivery"
        destructive
      />
      <TwoCommitSample />
      <ActionMenuSample />
      <NoticeSample />
      <FormSheetSample />
      <EditSheetSample />
      <InvalidFieldsSample />
      <RecordPickerSample />
      <RecordSwitcherSample />
      <ComposerSample />
      <WalkthroughSample />
      <NavigationDrawerSample />
    </Section>
  );
}

function DestructiveConfirmSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="destructive confirm">
      <ActionButton variant="destructiveOutline" onClick={() => setOpen(true)}>
        Unpair valhalla
      </ActionButton>
      <DestructiveConfirm
        open={open}
        onClose={() => setOpen(false)}
        title="Unpair valhalla?"
        commitLabel="Unpair valhalla"
        onConfirm={() => setOpen(false)}
      >
        Its token stops working now, and any waiting request is discarded.
      </DestructiveConfirm>
    </Sample>
  );
}

function CopyValueSample() {
  return (
    <Sample label="copy value · a value, and a command on the machine ground">
      <div className="w-80">
        <CopyValue
          label="Token"
          value="EXAMPLE-mJ2vT5nXc7RkLb0aYhE4sPfZ1uGi3oKxNq8"
          copyLabel="Copy token"
          copy={writeClipboard}
          help="Copy it now. It isn’t shown again."
          solid
        />
      </div>
      <div className="w-80">
        <CopyValue
          label="Connect command"
          before="Run this where the agent runs."
          value="codex mcp add mimir --url https://mimir.example.com/mcp"
          copyLabel="Copy command"
          copy={writeClipboard}
          ground="machine"
        />
      </div>
    </Sample>
  );
}

function ReasonSample({
  label,
  required,
  commit,
  destructive = false,
}: {
  label: string;
  required: boolean;
  commit: string;
  destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sample label={label}>
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        {commit}…
      </ActionButton>
      <Reason
        open={open}
        onClose={() => setOpen(false)}
        title={`${commit} MMR-219`}
        required={required}
        commits={[
          {
            label: commit,
            onCommit: () => undefined,
            variant: destructive ? 'destructiveOutline' : undefined,
          },
        ]}
      />
    </Sample>
  );
}

function TwoCommitSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="reason · two commits (decision note)">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Note…
      </ActionButton>
      <Reason
        open={open}
        onClose={() => setOpen(false)}
        title="Answer MMR-q1"
        description="Keep the rail, or drop it?"
        label="Note"
        required
        commits={[
          { label: 'Confirm with note', onCommit: () => undefined, variant: 'outline' },
          { label: 'Answer with note', onCommit: () => undefined, variant: 'outline' },
        ]}
      />
    </Sample>
  );
}

function ActionMenuSample() {
  const [theme, setTheme] = useState('dark');
  return (
    <Sample label="action menu · a menu from md up, a bottom sheet below it (resize to see both)">
      <ActionMenu
        title="Android · Chrome"
        description="delivered 1d ago"
        trigger={
          <ActionButton variant="outline" aria-label="More">
            More
          </ActionButton>
        }
        entries={[
          { key: 'settings', kind: 'action', label: 'Choose what notifies…' },
          { key: 'test', kind: 'action', label: 'Send test notification' },
          { key: 'sep', kind: 'separator' },
          {
            key: 'theme',
            kind: 'choice',
            label: 'Theme',
            onChange: setTheme,
            options: [
              { label: 'Dark', value: 'dark' },
              { label: 'Light', value: 'light' },
            ],
            value: theme,
          },
          { key: 'sep2', kind: 'separator' },
          { destructive: true, key: 'remove', kind: 'action', label: 'Remove this browser' },
        ]}
      />
      <ActionMenu
        title="MMR-730"
        trigger={<ActionButton variant="outline">More, unavailable</ActionButton>}
        entries={[
          { key: 'copy', kind: 'action', label: 'Copy link' },
          { disabled: true, key: 'edit', kind: 'action', label: 'Edit' },
          { key: 'sep', kind: 'separator' },
          {
            destructive: true,
            disabled: true,
            key: 'abandon',
            kind: 'action',
            label: 'Abandon…',
          },
        ]}
      />
    </Sample>
  );
}

function NavigationDrawerSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="navigation drawer · the sidebar below lg, from the left over the scrim">
      <NavigationDrawer
        open={open}
        onOpenChange={setOpen}
        triggerLabel="Open project menu"
        label="Project"
      >
        <nav aria-label="Project" className="flex flex-col gap-0.5 text-meta text-ink">
          {['Console', 'Engine', 'Releases'].map((name) => (
            <a
              key={name}
              className="flex min-h-11 items-center rounded-md px-2 hover:bg-well-800"
              href="#kit"
              onClick={() => {
                setOpen(false);
              }}
            >
              {name}
            </a>
          ))}
        </nav>
      </NavigationDrawer>
    </Sample>
  );
}

function NoticeSample() {
  return (
    <>
      <Sample label="notice · toast, with Undo or Retry">
        <ActionButton
          variant="outline"
          onClick={() => {
            toast('Archived Mimir', { action: { label: 'Undo', onClick: () => undefined } });
          }}
        >
          Archived (Undo)
        </ActionButton>
        <ActionButton
          variant="outline"
          onClick={() => {
            toast.error("Couldn't save the reason", {
              action: { label: 'Retry', onClick: () => undefined },
            });
          }}
        >
          Failed (Retry)
        </ActionButton>
      </Sample>
      <Sample label="notice · banner, a standing state; its action live, then held">
        <div className="flex w-full flex-col gap-2">
          <NoticeBanner action={{ label: 'Refresh now', onClick: () => undefined }}>
            A new version is ready.
          </NoticeBanner>
          <NoticeBanner
            action={{ disabled: true, label: 'Refresh now', onClick: () => undefined }}
            detail="Held while the host is unreachable."
          >
            A new version is ready.
          </NoticeBanner>
          <OfflineBanner offline lastSync={THREE_MINUTES_AGO} />
        </div>
      </Sample>
    </>
  );
}

function FormSheetSample() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [plan, setPlan] = useState(false);
  return (
    <Sample label="form sheet · full screen on a phone, 640 panel from md">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        New project…
      </ActionButton>
      <FormSheet
        open={open}
        onClose={() => setOpen(false)}
        title="New project"
        note="Joins the project list in the sidebar."
        commitLabel="Create project"
        commitDisabled={title.trim() === ''}
        onCommit={() => undefined}
      >
        <FormField label="Title">
          <FormTextInput value={title} onChange={(event) => setTitle(event.target.value)} />
        </FormField>
        <FormField label="Key" help="It can’t change later: it names every ID.">
          <FormTextInput className="w-32 font-mono" />
        </FormField>
        <FormField label="Description" optional>
          <FormTextArea />
        </FormField>
        <FormGroup title="Advanced" collapsible>
          <FormCheckRow label="Plan first" checked={plan} onCheckedChange={setPlan} />
        </FormGroup>
      </FormSheet>
    </Sample>
  );
}

const KIT_PARENTS = [
  { group: 'Initiatives', id: 'MMR-356', title: 'Console usability' },
  { group: 'Initiatives', id: 'MMR-702', title: 'Web Push' },
  { group: 'Phases', id: 'MMR-717', title: 'One feed system for phone and desktop' },
  { group: 'Phases', id: 'MMR-706', title: 'Web Push notifications for the needs-you set' },
];

/** The edit sheet's parts: a growing Summary, the joined Write and Preview, a grouped picker, tags, and a Save that partly failed. */
function EditSheetSample() {
  const [open, setOpen] = useState(false);
  const [parent, setParent] = useState<string | null>('MMR-706');
  return (
    <Sample label="form sheet · edit, after a Save that partly failed (Close, the error note, a field's error)">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Edit task…
      </ActionButton>
      <FormSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Edit task"
        context={
          <>
            <span className="font-mono">MMR-730</span> The sidebar lists where you are
          </>
        }
        note="Size and tags saved. The move didn't."
        noteTone="error"
        cancelLabel="Close"
        commitLabel="Save"
        onCommit={() => undefined}
      >
        <FormField label="Title">
          <FormTextInput defaultValue="The sidebar lists where you are" />
        </FormField>
        <FormField label="Summary" optional>
          <FormGrowTextArea
            lines={3}
            defaultValue="The current record's siblings, current first."
          />
        </FormField>
        <FormField label="Description" optional>
          <FormProseEditor
            defaultValue="On a task: its **siblings**, current first."
            preview={<p className="text-body text-ink">On a task: its siblings, current first.</p>}
          />
        </FormField>
        <FormGroup title="Planning">
          <FormRecordPicker
            label="Parent"
            records={KIT_PARENTS}
            value={parent}
            onValueChange={setParent}
            placeholder="Choose a parent…"
            searchLabel="Find an initiative or phase"
            emptyText="No initiatives or phases match."
            error="Not moved: the host didn't answer. Save again to move it."
          />
        </FormGroup>
        <FormGroup title="Links">
          <FormField label="Tags" optional help="Press Enter or type a comma to add a tag.">
            <FormTokenInput defaultValue={['navigation']} />
          </FormField>
        </FormGroup>
      </FormSheet>
    </Sample>
  );
}

/** The switcher sample's one retired project, behind its action row. */
const KIT_RETIRED = { id: 'OLD', title: 'Retired' };

const KIT_PROJECTS = [
  { id: 'MMR', title: 'Mimir' },
  { id: 'NRN', title: 'Norn' },
  { id: 'MUN', title: 'Muninn' },
];

const KIT_KINDS = [
  { label: 'Principle', value: 'principle' },
  { label: 'Constraint', value: 'constraint' },
];

/** Every kind of form field with an error: a red edge at rest, the one accent ring on focus. */
function InvalidFieldsSample() {
  const [project, setProject] = useState('MMR');
  const [waits, setWaits] = useState([{ id: 'MMR-40', title: 'Auth tokens' }]);
  const [query, setQuery] = useState('');
  return (
    <Sample label="form fields · invalid">
      <div
        role="group"
        aria-label="Invalid fields"
        className="flex w-full max-w-[576px] flex-col gap-6"
      >
        <FormField label="Title" error="Not saved: the host refused it.">
          <FormTextInput defaultValue="Wire auth" />
        </FormField>
        <FormField label="Summary" error="Not saved: the host refused it.">
          <FormTextArea defaultValue="Tokens first, then the page." />
        </FormField>
        <FormField label="Kind" error="Not saved: the host refused it.">
          <Select items={KIT_KINDS} defaultValue="principle">
            <SelectTrigger />
            <SelectContent>
              {KIT_KINDS.map((kind) => (
                <SelectItem key={kind.value} value={kind.value}>
                  {kind.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Tags" error="Not saved: the host refused it.">
          <FormTokenInput defaultValue={['navigation']} />
        </FormField>
        <FormField label="Parent" error="Not moved: the host refused it.">
          <Combobox defaultValue="MMR" itemToLabel={(id) => id}>
            <ComboboxInput />
            <ComboboxContent>
              <ComboboxList>
                {KIT_PROJECTS.map(({ id, title }) => (
                  <ComboboxItem key={id} value={id}>
                    {title}
                  </ComboboxItem>
                ))}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </FormField>
        <FormRecordPicker
          label="Project"
          records={KIT_PROJECTS}
          value={project}
          onValueChange={setProject}
          placeholder="Choose a project…"
          searchLabel="Find a project"
          emptyText="No projects match."
          error="Not moved: the host refused it."
        />
        <FormMultiRecordPicker
          label="Depends on"
          value={waits}
          onValueChange={setWaits}
          query={query}
          onQueryChange={setQuery}
          records={[]}
          emptyText="No open tasks match."
          error="Not added: the host refused it."
        />
      </div>
    </Sample>
  );
}

function RecordPickerSample() {
  const [project, setProject] = useState<string | null>('MMR');
  return (
    <Sample label="record picker · a form's project field">
      <div className="w-full max-w-[576px]">
        <RecordPicker
          label="Project"
          records={KIT_PROJECTS}
          value={project}
          onValueChange={setProject}
          placeholder="Choose a project…"
          searchLabel="Find a project"
          emptyText="No projects match."
        />
      </div>
    </Sample>
  );
}

function RecordSwitcherSample() {
  const [project, setProject] = useState('MMR');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const needle = query.trim().toLowerCase();
  const searching = needle !== '';
  const matches = (p: { id: string; title: string }) =>
    p.id.toLowerCase().includes(needle) || p.title.toLowerCase().includes(needle);
  const shown = KIT_PROJECTS.filter(matches);
  // As in the switcher: a search lists a matching retired row directly, with no action row.
  const retired = [KIT_RETIRED].filter((p) => (searching ? matches(p) : showRetired));
  // The retired row can be chosen too, so the button names it as well.
  const chosen = [...KIT_PROJECTS, KIT_RETIRED].find((p) => p.id === project);
  return (
    <Sample label="record switcher · a header button's picker (the project switcher)">
      <div className="w-[260px]">
        <RecordSwitcher
          value={project}
          onPick={setProject}
          open={open}
          onOpenChange={setOpen}
          onAction={() => {
            setShowRetired((v) => !v);
          }}
          query={query}
          onQueryChange={setQuery}
          searchLabel="Find a project"
          listLabel="Projects"
          buttonClassName="flex w-full items-center gap-2 rounded-lg bg-well-850 px-3 py-2 text-left inset-ring inset-ring-ink-dim hover:bg-well-800 focus-visible:outline-2 focus-visible:outline-accent"
          button={
            <>
              <span className="font-mono text-meta font-bold text-ink-bright">{chosen?.id}</span>{' '}
              <span className="min-w-0 flex-1 truncate text-label font-semibold text-ink-bright">
                {chosen?.title}
              </span>
            </>
          }
          after={
            searching && shown.length === 0 && retired.length === 0 ? (
              <p className="px-2 py-3 text-meta text-ink-dim">
                No project matches “{query.trim()}”.
              </p>
            ) : undefined
          }
          footer={
            <button
              type="button"
              className="w-full rounded-md px-2 py-2 text-left text-meta leading-5 font-medium text-ink-dim hover:bg-line/50 hover:text-ink-bright"
            >
              + New project
            </button>
          }
        >
          {shown.length > 0 && (
            <RecordSwitcherGroup label="Recent">
              {shown.map((p) => (
                <RecordSwitcherItem key={p.id} value={p.id} label={p.title}>
                  <span className="w-10 shrink-0 font-mono font-bold text-ink-bright">{p.id}</span>{' '}
                  <span className="min-w-0 flex-1 truncate">{p.title}</span>
                </RecordSwitcherItem>
              ))}
            </RecordSwitcherGroup>
          )}
          {/* An action row: it runs onAction and keeps the popup open. */}
          {!searching && (
            <RecordSwitcherAction
              action="retired"
              label={`${showRetired ? 'Hide' : 'Show'} retired · 1`}
            >
              <span className="text-meta font-medium text-ink-dim">
                {showRetired ? 'Hide' : 'Show'} retired · 1
              </span>
            </RecordSwitcherAction>
          )}
          {retired.length > 0 && (
            <RecordSwitcherGroup label="Retired" labelHidden={!searching}>
              {retired.map((p) => (
                <RecordSwitcherItem key={p.id} value={p.id} label={p.title}>
                  <span className="w-10 shrink-0 font-mono font-bold text-ink-dim">{p.id}</span>{' '}
                  <span className="min-w-0 flex-1 truncate text-ink-dim">{p.title}</span>
                </RecordSwitcherItem>
              ))}
            </RecordSwitcherGroup>
          )}
        </RecordSwitcher>
      </div>
    </Sample>
  );
}

/** A promise that resolves after a moment, as a host call would, so the kit shows the pending state. */
function settleSoon(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 1200);
  return promise;
}

function ComposerSample() {
  return (
    <Sample label="composer · inline, one line growing to four; Add note waits for text">
      <div className="w-full max-w-[576px]">
        <Composer
          label="Add a note"
          placeholder="Add a note"
          commitLabel="Add note"
          onCommit={() => settleSoon()}
        />
      </div>
    </Sample>
  );
}

const KIT_STEPS = [
  {
    choices: [
      { label: 'Keep the rail', value: 'keep' },
      {
        detail: 'Drops the rail and its tests; the phone keeps its segmented bar.',
        label: 'Remove it on desktop',
        value: 'remove',
      },
      { label: 'Something else', value: 'custom' },
    ],
    question: 'Keep the rail beside the steps?',
  },
  {
    choices: [
      { label: 'Yes, under their own heading', value: 'yes' },
      { label: 'No, mixed in with the rest', value: 'no' },
    ],
    question: 'Group the refused answers?',
  },
];

function WalkthroughSample() {
  const [open, setOpen] = useState(false);
  return (
    <Sample label="walkthrough · a Dialog over the whole console at every width; arrow keys move the answer">
      <ActionButton variant="outline" onClick={() => setOpen(true)}>
        Review 2 decisions
      </ActionButton>
      {open && <KitWalkthrough onClose={() => setOpen(false)} />}
    </Sample>
  );
}

/** Two questions, then a Send that takes a moment, as a write would. */
function KitWalkthrough({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(['keep', 'yes']);
  const [note, setNote] = useState('');
  const current = KIT_STEPS[step]!;
  const last = step === KIT_STEPS.length - 1;
  return (
    <Walkthrough
      title={
        <>
          <span className="min-w-0 truncate max-md:line-clamp-2 max-md:whitespace-normal">
            Deliver the console
          </span>{' '}
          <span className="shrink-0 font-mono text-meta font-normal whitespace-nowrap text-ink-dim">
            MMR-d3
          </span>
        </>
      }
      progress={`${String(step + 1)} of ${String(KIT_STEPS.length)}`}
      steps={{ count: KIT_STEPS.length, current: step }}
      closeLabel="Close the walkthrough"
      onClose={onClose}
      screen={String(step)}
    >
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">{current.question}</WalkthroughHeading>
        <WalkthroughChoices
          label={`Your answer to MMR-q${String(step + 1)}`}
          choices={current.choices}
          value={answers[step]!}
          onChange={(value) =>
            setAnswers((all) => all.map((answer, index) => (index === step ? value : answer)))
          }
        />
      </WalkthroughBody>
      <WalkthroughBar>
        <WalkthroughBarLine>Confirming changes nothing.</WalkthroughBarLine>
        <WalkthroughRow
          back={<WalkthroughBack disabled={step === 0} onClick={() => setStep(step - 1)} />}
          note={
            <WalkthroughNote
              label="Add a note for the agent (optional)"
              placeholder="Add a note for the agent (optional)"
              value={note}
              onChange={setNote}
            />
          }
        >
          {last ? (
            <WalkthroughCommit
              onCommit={async () => {
                await settleSoon();
                onClose();
              }}
              pendingLabel="Sending…"
            >
              Confirm and send
            </WalkthroughCommit>
          ) : (
            <WalkthroughNext onClick={() => setStep(step + 1)}>
              Confirm and continue
            </WalkthroughNext>
          )}
        </WalkthroughRow>
      </WalkthroughBar>
    </Walkthrough>
  );
}
