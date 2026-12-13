import type { Priority, SeedKind, Size } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { tasksQuery } from '../api/browse-queries';
import { DEPEND_OFFLINE, useCreateNode, useDepend } from '../api/node-mutations';
import type { CreateNodeInput } from '../api/node-mutations';
import { usePromoteSeed } from '../api/seed-mutations';
import type { PromoteSeedInput } from '../api/seed-mutations';
import { projectsQuery, treeQuery } from '../api/shell-queries';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { homeOptions } from '../lib/parent-options';
import type { AuthoringType, HomeOption } from '../lib/parent-options';
import { projectKeyOf } from '../lib/project-key';
import { nodeLink } from '../lib/record-url';
import { BLOCK_PROPS } from './patterns/form-block';
import {
  FormCheckRow,
  FormField,
  FormGroup,
  FormGrowTextArea,
  FormMultiRecordPicker,
  FormRecordPicker,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import { toast } from './patterns/notice';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import type { PickerRecord } from './patterns/record-picker';
import { TagsField } from './record-edit-fields';
import { PriorityField, SizeField } from './signal-fields';
import { SegmentedControl } from './ui/segmented-control';

const TYPE_OPTIONS = [
  { label: 'Task', value: 'task' },
  { label: 'Phase', value: 'phase' },
  { label: 'Initiative', value: 'initiative' },
] as const satisfies readonly { label: string; value: AuthoringType }[];

const SEARCH_DEBOUNCE_MS = 250;
const DEP_CANDIDATES = 8;
const DEP_HELP = "This task won't read ready until these are done.";

/** The hairline field shell (mock 19a's .16 border on the page well). */
const FIELD_SHELL = 'rounded-[9px] border border-line-bright bg-well-900';

/** A home as the Record picker lists it: initiatives, then phases, as Edit task's Parent does. */
function homeRecords(homes: readonly HomeOption[]): PickerRecord[] {
  const records = homes.map((home) => ({
    group: home.type === 'initiative' ? 'Initiatives' : 'Phases',
    id: home.id,
    title: home.label,
  }));
  return [
    ...records.filter((record) => record.group === 'Initiatives'),
    ...records.filter((record) => record.group === 'Phases'),
  ];
}

/** MMR-248 seam: the promote flow pre-fills these without forking the sheet. */
export type AuthoringPrefill = {
  title?: string;
  description?: string;
  /** A parent node id (task/phase) or project KEY (initiative) to land in. */
  home?: string;
};

/**
 * MMR-248 promote mode: the same sheet, germinating a seed into a task. Its
 * presence locks the type to `task`, swaps the submit to
 * the seed promotion, and turns on the provenance strip + promote
 * footer. `kind` drives the honest home suggestion (bug → the project's lone
 * standing container, else no suggestion).
 */
export type AuthoringPromote = {
  seedId: string;
  kind: SeedKind;
  /**
   * Told as the promotion is sent; what it returns is told whether it
   * landed, so the desktop Seeds inspector can keep or move its selection
   * (ADR 0050, MMR-976 and MMR-978 refinements).
   */
  sent?: (seedId: string) => (succeeded: boolean) => void;
};

export type AuthoringSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The scope's project — the work page pre-fills it; omitted, the first project wins. */
  projectKey?: string;
  offline?: boolean;
  prefill?: AuthoringPrefill;
  /**
   * MMR-248: the prefill description is still loading (the promote body read is
   * in flight). The sheet shows a pending affordance and folds the body in once
   * it lands — unless the user has already started editing.
   */
  descriptionPending?: boolean;
  /** MMR-248 seam: the context line under the title, naming the record acted on (the seed). */
  context?: ReactNode;
  /** MMR-248: present in promote mode — germinate a seed rather than create a node. */
  promote?: AuthoringPromote;
  /** Where focus lands when the sheet closes, when its opener leaves with a menu (More › New task). */
  finalFocus?: FinalFocus;
};

/**
 * The authoring sheet (Meridian 19a, MMR-227) — one create surface for
 * task / phase / initiative behind a type selector, with Parent (and Project only with no project scope)
 * Record pickers, always-visible markdown description, and Depends on as a
 * Record picker of several tasks, in the Form sheet (ADR 0019, MMR-736;
 * MMR-819; MMR-846). Every field holds while a commit runs. Nodes are born
 * `new`; no status control exists here (ADR 0019 §5). "Create & open", the
 * sheet's second commit, lands on the new node's page.
 * Deps apply post-create (`/depend`) — accepted non-atomicity: on a depend
 * failure the node survives, the error toasts, and the sheet holds a
 * retry-deps posture pinned to the created node (never a duplicate create).
 * Promote seed holds the same posture, pinned to the spawned task (never a
 * second promote, MMR-946).
 * Each opening starts a fresh form (`useOpeningKey`).
 */
export function AuthoringSheet(props: AuthoringSheetProps) {
  const opening = useOpeningKey(props.open);
  return <AuthoringForm key={`${String(opening)}:${props.promote?.seedId ?? ''}`} {...props} />;
}

function AuthoringForm({
  open,
  onOpenChange,
  projectKey,
  offline,
  prefill,
  descriptionPending,
  context,
  promote,
  finalFocus,
}: AuthoringSheetProps) {
  const [type, setType] = useState<AuthoringType>('task');
  const [title, setTitle] = useState(prefill?.title ?? '');
  const [description, setDescription] = useState(prefill?.description ?? '');
  const [projectPick, setProjectPick] = useState(() =>
    prefill?.home !== undefined ? projectKeyOf(prefill.home) : (projectKey ?? ''),
  );
  const [parentPick, setParentPick] = useState(prefill?.home ?? '');
  const [deps, setDeps] = useState<PickerRecord[]>([]);
  const [depSearch, setDepSearch] = useState('');
  const [depQ, setDepQ] = useState('');
  const [priority, setPriority] = useState<Priority | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [createAnother, setCreateAnother] = useState(false);
  // Partial-failure marker: the id of the node a prior submit created (or the
  // task a promote spawned) whose depend failed — the next submit retries the
  // attach instead of creating or promoting again.
  const [created, setCreated] = useState<string | null>(null);
  // The depend write refused because the browser was offline (not a server refusal).
  const [createdOffline, setCreatedOffline] = useState(false);
  // A promotion that landed whose dependencies have not attached yet: the
  // inspector holds the seed until it is told, so Retry deps stays on screen.
  const promoteLanding = useRef<((succeeded: boolean) => void) | undefined>(undefined);
  const settlePromote = () => {
    promoteLanding.current?.(true);
    promoteLanding.current = undefined;
  };
  // Promote's folded Depends on group; the retry posture opens it, so Retry deps
  // never writes dependencies the form is hiding.
  const [depsOpen, setDepsOpen] = useState(false);
  // The offline wording follows the connection, so it never says offline once Retry deps can run.
  const online = useBrowserOnline();
  // Bumped by Create another's reset; the effect below focuses Title once the
  // fieldset a retry left disabled has rendered enabled again.
  const [titleFocusTick, setTitleFocusTick] = useState(0);
  const navigate = useNavigate();
  const titleRef = useRef<HTMLInputElement>(null);
  // The description auto-fills from the (late) promote body only until the user
  // types — this guards the sync effect from clobbering an in-progress edit.
  const descriptionTouched = useRef(false);

  const projects = useQuery({ ...projectsQuery, enabled: open });
  const projectItems = projects.data ?? [];
  // A task never moves to another project: opened in one (its page, the jump palette
  // inside it, a seed's, a prefilled parent's), the sheet takes that project, even one
  // that arrives after it opened, names it in its context line, and offers no Project
  // field. Only an opening with no project scope chooses one, the first listed by default.
  const fixedProject = prefill?.home !== undefined ? projectKeyOf(prefill.home) : projectKey;
  const projectFixed = fixedProject !== undefined;
  const projKey = fixedProject ?? (projectPick !== '' ? projectPick : (projectItems[0]?.id ?? ''));
  const projName = projectItems.find((p) => p.id === projKey)?.title;
  const projTitle = projName ?? projKey;

  const tree = useQuery({
    ...treeQuery(projKey),
    enabled: open && projKey !== '' && type !== 'initiative',
  });
  const homes =
    type !== 'initiative' && tree.data !== undefined ? homeOptions(type, tree.data) : [];
  // MMR-248 honest home suggestion: a bug germinates into the project's standing
  // (open-ended) container — but ONLY when exactly one determinate candidate
  // exists. Any other kind (or an ambiguous set) yields no suggestion, so the
  // picker's normal first-home default stands and no "suggested" label is shown.
  const suggestedHome =
    promote !== undefined && promote.kind === 'bug'
      ? (() => {
          const standing = homes.filter((h) => h.openEnded);
          return standing.length === 1 ? standing[0] : undefined;
        })()
      : undefined;
  // A prefilled home can arrive after the sheet opened: a narrowed list confirms its
  // container only once the project's tree loads (MMR-975). The form adopts it once,
  // when its homes first arrive, so a later change to the page's narrowing never
  // moves an open form's parent.
  const [homesArrived, setHomesArrived] = useState(homes.length > 0);
  if (!homesArrived && homes.length > 0) {
    setHomesArrived(true);
    if (parentPick === '' && prefill?.home !== undefined) {
      setParentPick(prefill.home);
    }
  }
  // A stale pick (after a type/project switch) falls back to the suggestion, then
  // the first legal home. Until the user picks, the suggestion is the effective home.
  const pickedHome = homes.find((h) => h.id === parentPick) ?? suggestedHome ?? homes[0];
  const effectiveParent = type === 'initiative' ? projKey : (pickedHome?.id ?? '');
  const homesPending = type !== 'initiative' && projKey !== '' && tree.isPending;

  // Debounced dep search (the tasks-browser pattern): box updates now, query trails.
  useEffect(() => {
    if (depSearch === depQ) {
      return undefined;
    }
    const t = setTimeout(() => {
      setDepQ(depSearch);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
    };
  }, [depSearch, depQ]);
  // MMR-248: the promote body read lands after the sheet is already open — fold
  // the seed description into the field once it arrives, unless the user has
  // already edited it (the touched guard keeps a late read from clobbering).
  const prefillDescription = prefill?.description;
  useEffect(() => {
    if (!descriptionTouched.current && prefillDescription !== undefined) {
      setDescription(prefillDescription);
    }
  }, [prefillDescription]);
  const depQuery = useQuery({
    ...tasksQuery({ q: depQ }),
    enabled: type === 'task' && depQ.trim() !== '',
  });
  // A chosen task leaves the list, so it does not crowd out the other matches.
  const depOptions = (depQuery.data ?? [])
    .filter(({ id }) => !deps.some((dep) => dep.id === id))
    .slice(0, DEP_CANDIDATES)
    .map(({ id, title: depTitle }) => ({ id, title: depTitle }));
  // Searching while the typed text runs ahead of the read, or the read has no answer yet;
  // a background refetch of the same search keeps its rows (MMR-846).
  const depSearching =
    depSearch !== depQ || (depQ.trim() !== '' && depQuery.isPending && !depQuery.isPaused);
  // A search paused offline with nothing read yet waits for the connection, not a reply.
  const depEmpty =
    depQuery.isPaused && depQuery.data === undefined
      ? "You're offline, so tasks can't be searched."
      : 'No open tasks match.';

  const create = useCreateNode();
  // MMR-273: create mode has no other narrator for a depend failure, so the
  // hook keeps owning that toast. Promote mode recaps the outcome itself
  // (the honest partial-failure message below, naming the spawned task) —
  // silencing the hook here is what keeps that outcome to one toast, not two.
  const depend = useDepend({ silent: promote !== undefined });
  const promoteSeed = usePromoteSeed(promote?.seedId ?? '');
  // The Form sheet holds both commits while one runs, so this is the form alone. A retry
  // attaches to the task already saved, so the form's Parent no longer decides it.
  const canCreate =
    offline !== true &&
    (created !== null || (!homesPending && title.trim() !== '' && effectiveParent !== ''));

  // The shared signal assembly (MMR-248) — description/tags plus the task-only
  // priority/size — folded onto whichever payload (create or promote) so the two
  // builders can't drift. Priority/size gate on `type` (containers omit them;
  // promote is always a task, so they ride there).
  function assignSignals(
    input: Pick<CreateNodeInput, 'description' | 'tags' | 'priority' | 'size'>,
  ) {
    const desc = description.trim();
    if (desc !== '') {
      input.description = desc;
    }
    if (tags.length > 0) {
      input.tags = tags;
    }
    if (type === 'task') {
      if (priority !== null) {
        input.priority = priority;
      }
      if (size !== null) {
        input.size = size;
      }
    }
  }

  function buildInput(): CreateNodeInput {
    const input: CreateNodeInput = { parent: effectiveParent, title: title.trim(), type };
    assignSignals(input);
    return input;
  }

  function buildPromoteInput(): PromoteSeedInput {
    const input: PromoteSeedInput = { parent: effectiveParent, title: title.trim() };
    assignSignals(input);
    return input;
  }

  // MMR-248 promote submit: one POST to the promote endpoint (never the create
  // route). A first attempt that succeeds toasts the spawned task id, invalidates
  // seeds + node keys via the hook, and the Form sheet closes; a successful Retry
  // deps closes it silently, as New task's does. "& open" lands on the spawned
  // task's page only once its dependencies are attached.
  async function handlePromote(openAfter: boolean) {
    if (promote === undefined) {
      return;
    }
    // A prior promote already spawned this task and only the depend failed —
    // retry the attach against it; never promote again (a second spawned task).
    if (created !== null) {
      try {
        await attachDeps(created);
      } catch (error) {
        // The hook is silenced in promote mode (MMR-273), so the retry toasts its
        // cause here, as New task's Retry deps does through the hook.
        toast.error(error instanceof Error ? error.message : String(error));
        throw error;
      }
      settlePromote();
      finish(created, openAfter);
      return;
    }
    // A refusal is toasted by the hook and rejects, so the sheet stays, fields intact.
    const settle = promote.sent?.(promote.seedId);
    let result: Awaited<ReturnType<typeof promoteSeed.mutateAsync>>;
    try {
      result = await promoteSeed.mutateAsync(buildPromoteInput());
      // Told only once the dependencies attach, so a failed attach keeps the sheet in its retry posture.
      promoteLanding.current = settle;
    } catch (error) {
      settle?.(false);
      throw error;
    }
    const spawnedId = result.created;
    // The promote endpoint takes no deps, so declared blockers are chained onto
    // the spawned task (create's create-then-depend seam). A partial failure —
    // task created, deps didn't attach — keeps the sheet in the retry posture.
    if (spawnedId !== undefined) {
      try {
        await attachDeps(spawnedId);
      } catch (error) {
        // The hook is silenced in promote mode (MMR-273) — this recap is the
        // only toast for the outcome, so it carries the cause, as New task's
        // first failure does. Offline, the status line already says why.
        const cause = error instanceof Error ? error.message : String(error);
        const why = cause === DEPEND_OFFLINE ? '' : `: ${cause.replace(/\.$/, '')}`;
        toast.error(
          `Promoted ${promote.seedId} → ${spawnedId}, but its dependencies didn't attach${why}.`,
        );
        throw error;
      }
    }
    settlePromote();
    toast.success(
      spawnedId !== undefined
        ? `Promoted ${promote.seedId} → ${spawnedId}`
        : `Promoted ${promote.seedId}`,
    );
    if (openAfter && spawnedId !== undefined) {
      void navigate(nodeLink(spawnedId));
    }
  }

  // The follow-on depend write for a node the commit has just saved. A failure
  // leaves the sheet in the retry-deps posture pinned to that node (accepted
  // non-atomicity) and rethrows, so the Form sheet stays open. An offline
  // refusal (the write itself refuses, MMR-845) takes its reason into the status line.
  async function attachDeps(nodeId: string) {
    if (type !== 'task' || deps.length === 0) {
      return;
    }
    try {
      await depend.mutateAsync({ id: nodeId, on: deps.map((d) => d.id) });
    } catch (error) {
      setCreated(nodeId);
      setCreatedOffline(error instanceof Error && error.message === DEPEND_OFFLINE);
      setDepsOpen(true);
      throw error;
    }
  }

  // After a retry lands: leave the posture, then open the node when asked.
  function finish(nodeId: string, openAfter: boolean) {
    setCreated(null);
    setCreatedOffline(false);
    if (openAfter) {
      void navigate(nodeLink(nodeId));
    }
  }

  // Footer labels — a helper each to keep the JSX free of nested ternaries.
  function openActionLabel(): string {
    if (created !== null) {
      return 'Retry deps & open';
    }
    return promote !== undefined ? 'Promote & open' : 'Create & open';
  }
  function submitActionLabel(): string {
    if (created !== null) {
      return 'Retry deps';
    }
    return promote !== undefined ? 'Promote' : 'Create';
  }

  function resetForNext() {
    setTitle('');
    setDescription('');
    setDeps([]);
    setDepSearch('');
    setDepQ('');
    setPriority(null);
    setSize(null);
    setTags([]);
    setTitleFocusTick((n) => n + 1);
  }

  useEffect(() => {
    if (titleFocusTick > 0) {
      titleRef.current?.focus();
    }
  }, [titleFocusTick]);

  // The Form sheet closes when this resolves, unless Create another keeps it
  // open for the next record; a rejection keeps it open, fields intact.
  async function handleCreate(openAfter: boolean) {
    // A prior submit already created this node and only the depend failed —
    // retry the attach against it; never re-create (a duplicate node). A
    // refused create is toasted by the hook and rejects: nothing was written.
    // A depend failure is toasted by the hook (promote mode recaps it itself,
    // above), and the created node stays visible + linked below the fields.
    const nodeId = created ?? (await create.mutateAsync(buildInput())).id;
    await attachDeps(nodeId);
    finish(nodeId, openAfter);
    if (!openAfter && createAnother) {
      resetForNext();
    }
  }

  return (
    <FormSheet
      open={open}
      onClose={() => {
        // Closing in the retry posture still ends a promotion that landed.
        settlePromote();
        onOpenChange(false);
      }}
      {...(finalFocus === undefined ? {} : { finalFocus })}
      title={promote !== undefined ? 'Promote seed' : `New ${type}`}
      context={
        context ??
        (projectFixed && projKey !== '' ? (
          <>
            <span className="font-mono">{projKey}</span>
            {/* The key alone until the project's name is read, never the key twice. */}
            {projName === undefined ? null : ` ${projName}`}
          </>
        ) : undefined)
      }
      commitLabel={submitActionLabel()}
      onCommit={() => (promote !== undefined ? handlePromote(false) : handleCreate(false))}
      secondaryCommit={{
        label: openActionLabel(),
        onCommit: () => (promote !== undefined ? handlePromote(true) : handleCreate(true)),
      }}
      stayOpenOnCommit={promote === undefined && createAnother}
      commitDisabled={!canCreate}
      note={
        promote === undefined ? undefined : (
          <>
            The seed stays in the queue as <i>promoted</i>.
          </>
        )
      }
      initialFocus={titleRef}
    >
      <>
        {/* Retry posture (node created, deps pending) freezes everything the
            already-created node can no longer absorb — only Depends on and the
            commits stay live. */}
        <fieldset
          disabled={created !== null}
          className="flex min-w-0 flex-col gap-6 disabled:opacity-40"
        >
          {/* A seed germinates into a task — the type is fixed, so the selector is
              hidden in promote mode (the type stays `task`, its initial value). */}
          {promote === undefined && (
            <FormField label="Type" choice>
              <SegmentedControl
                size="field"
                ariaLabel="Type"
                options={TYPE_OPTIONS}
                value={type}
                onChange={setType}
              />
            </FormField>
          )}

          <FormField label="Title">
            <FormTextInput
              ref={titleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </FormField>

          {/* Parent is type-governed: an initiative lives in the project itself, a phase in an
              initiative, a task in either. Project is a field only with no project scope. */}
          {!projectFixed && (
            <FormRecordPicker
              label="Project"
              records={projectItems.map((p) => ({ id: p.id, title: p.title }))}
              value={projKey === '' ? null : projKey}
              onValueChange={(id) => {
                setProjectPick(id);
                setParentPick('');
              }}
              placeholder="Choose a project…"
              searchLabel="Find a project"
              emptyText="No projects match."
              disabled={created !== null}
            />
          )}
          {type !== 'initiative' && (
            <FormRecordPicker
              label="Parent"
              records={homeRecords(homes)}
              value={pickedHome?.id ?? null}
              onValueChange={setParentPick}
              placeholder={homePlaceholder(homesPending, tree.isError, projTitle)}
              searchLabel={type === 'phase' ? 'Find an initiative' : 'Find an initiative or phase'}
              emptyText={
                type === 'phase' ? 'No initiatives match.' : 'No initiatives or phases match.'
              }
              help={
                suggestedHome !== undefined && pickedHome?.id === suggestedHome.id
                  ? 'Suggested for a bug: the project’s one standing container.'
                  : undefined
              }
              disabled={created !== null}
            />
          )}

          {/* ── description — always visible, markdown ok ──────────────────── */}
          <FormField
            label="Description"
            optional
            help={descriptionPending === true ? 'loading the seed body…' : 'markdown ok'}
          >
            <FormGrowTextArea
              value={description}
              aria-busy={descriptionPending === true}
              placeholder={descriptionPending === true ? 'loading the seed body…' : undefined}
              onChange={(e) => {
                descriptionTouched.current = true;
                setDescription(e.target.value);
              }}
            />
          </FormField>
        </fieldset>

        {/* Depends on, tasks only: in create mode it shows, and stays editable in the retry
            posture; in promote mode (MMR-248) it folds, as the promote endpoint takes no deps
            and they are chained onto the spawned task after it germinates. */}
        {type === 'task' && promote === undefined && (
          <FormMultiRecordPicker
            label="Depends on"
            optional
            help={DEP_HELP}
            value={deps}
            onValueChange={setDeps}
            query={depSearch}
            onQueryChange={setDepSearch}
            records={depOptions}
            searching={depSearching}
            emptyText={depEmpty}
          />
        )}
        {type === 'task' && promote !== undefined && (
          // Promote seed folds Depends on, as the form folds Signals (DESIGN.md, New task).
          <FormGroup
            title="Depends on"
            optional
            collapsible
            open={depsOpen}
            onOpenChange={setDepsOpen}
          >
            <FormMultiRecordPicker
              label="Tasks"
              help={DEP_HELP}
              value={deps}
              onValueChange={setDeps}
              query={depSearch}
              onQueryChange={setDepSearch}
              records={depOptions}
              searching={depSearching}
              emptyText={depEmpty}
            />
          </FormGroup>
        )}

        {/* Signals, folded behind the form's collapsible group heading. The
            fieldset freezes it with the rest in the retry posture. */}
        <fieldset disabled={created !== null} className="min-w-0 disabled:opacity-40">
          <FormGroup title="Signals" optional collapsible>
            {/* The edit sheet's Size and Priority (MMR-795), so a value reads the
                same when a task is created and when it is edited. */}
            {type === 'task' && (
              <>
                <SizeField value={size} onChange={setSize} />
                <PriorityField value={priority} onChange={setPriority} />
              </>
            )}
            {/* Edit task's Tags; Create another starts it empty again. */}
            <TagsField key={titleFocusTick} value={tags} onChange={setTags} />
          </FormGroup>
        </fieldset>

        {/* ── retry posture — the created node stays visible + linked ────── */}
        {created !== null && (
          <p
            {...BLOCK_PROPS}
            role="status"
            className={cn(BLOCK_PROPS.className, FIELD_SHELL, 'px-3 py-2 text-xs text-ink')}
          >
            <RetryStatus id={created} refusedOffline={createdOffline} online={online} />{' '}
            <Link
              {...nodeLink(created)}
              onClick={(e) => {
                // A modified click opens a new tab; keep the retry posture here.
                if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) {
                  onOpenChange(false);
                }
              }}
              className="rounded text-accent-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              open it
            </Link>
          </p>
        )}

        {/* ── provenance contract (promote only) — the link-back verdict pact ─ */}
        {promote !== undefined && (
          <p
            {...BLOCK_PROPS}
            className={cn(
              BLOCK_PROPS.className,
              'rounded-[9px] bg-accent/5 px-[13px] py-2.5 text-meta leading-[1.5] text-ink-dim inset-ring inset-ring-accent/18',
            )}
          >
            The task links back to{' '}
            <span className="font-mono text-accent-foreground">{promote.seedId}</span>; when it
            settles, the seed surfaces as ready to resolve — your verdict, never auto-closed.
          </p>
        )}

        {/* ── create another — the commit then stays open for the next record ─ */}
        {promote === undefined && (
          <FormCheckRow
            label="Create another"
            checked={createAnother}
            onCheckedChange={setCreateAnother}
          />
        )}
      </>
    </FormSheet>
  );
}

/**
 * The retry posture's account of a partial create. A dependency write refused
 * offline says so while the browser is offline, and drops "offline" once it is
 * back, when Retry deps can run (ADR 0013 §5, MMR-845).
 */
function RetryStatus({
  id,
  refusedOffline,
  online,
}: {
  id: string;
  refusedOffline: boolean;
  online: boolean;
}) {
  const mono = <span className="font-mono text-tag text-ink-dim">{id}</span>;
  if (!refusedOffline) {
    return <>{mono} created — dependencies not yet attached.</>;
  }
  if (!online) {
    return (
      <>
        Created {mono}, but you're offline, so its dependencies weren't added. Retry deps once
        you're back online.
      </>
    );
  }
  return (
    <>
      Created {mono}, but its dependencies weren't added while you were offline. Retry deps to add
      them.
    </>
  );
}

/** What Parent says with no parent to show: still loading, unread, or none in the project yet. */
function homePlaceholder(pending: boolean, failed: boolean, projectTitle: string): string {
  if (pending) {
    return 'Loading…';
  }
  if (failed) {
    return `Couldn't load the initiatives and phases in ${projectTitle}`;
  }
  return `No initiatives in ${projectTitle} yet`;
}
