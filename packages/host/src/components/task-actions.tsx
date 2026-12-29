import type { EngineNode, EngineTree } from '@mimir/contract';
import { onlineManager, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { taskWrites, useTransition } from '../api/node-mutations';
import { nodeQuery } from '../api/node-queries';
import { treeQuery } from '../api/shell-queries';
import { heldForAgreement } from '../lib/agreement';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { useFocusHandoff } from '../lib/focus-main';
import { projectKeyOf } from '../lib/project-key';
import { heldReason, heldVerb, standingLabel } from '../lib/task-standing';
import { transitionLabel } from '../lib/transitions';
import type { VerbSpec } from '../lib/transitions';
import { useMediaQuery } from '../lib/use-media-query';
import { useRecordEditGate } from '../lib/use-record-edit';
import { mainVerbLabel, mainVerbs, moreVerbs } from './node-record';
import type { ActionMenuAction, ActionMenuEntry } from './patterns/action-menu';
import { Reason } from './patterns/reason';
import { RecordMore, moreEntries } from './record-head';
import {
  T3LaunchSettingsHost,
  canLaunchOnT3,
  explainedRow,
  useT3LaunchEntries,
} from './t3-launch-control';
import { agreementAction, retryLeads, useTaskAgreement } from './task-agreement';
import type { PendingLaunch, TaskAgreement } from './task-agreement';
import { TaskEditSheet } from './task-edit-sheet';
import { usePreviewedDescription } from './task-preview-record';
import { TaskReplyButton } from './task-reply';
import type { ShownReply } from './task-reply';
import { ActionButton, HeldWhy } from './ui/action-button';
import type { ActionButtonProps } from './ui/action-button';

/*
 * A task's actions: its main verbs, More's groups, and the reason dialog and
 * edit sheet they open. The record header and the desktop Tasks inspector
 * share them. From 768 a review offers Stage, Mark done and Send back…; a
 * phone keeps Approve and Send back…, with Stage in More.
 */

/** From 768 a task offers the desktop's actions. */
export const DESKTOP = '(min-width: 768px)';

/** What a task offers, and the overlays its actions open, for a view to place. */
type TaskActionModel = {
  main: { verb: VerbSpec; label: string }[];
  /** What the operator answers before Start is the header's to offer, in its place (MMR-1211). */
  agrees: 'begin' | 'review' | undefined;
  /** Offline: the main actions disable. */
  offline: boolean;
  /** A write to this task is pending: the main actions hold, keeping focus. */
  pending: boolean;
  /** Why a verb is held until the task is checked against the rules, naming it by its label, if it is (MMR-1108). */
  heldWhy: (verb: VerbSpec, label: string) => string | undefined;
  fire: (verb: VerbSpec, from?: HTMLElement) => void;
  more: ActionMenuEntry[];
  /** More's button, kept through its unmount, where focus goes when a pressed action leaves. */
  moreRef: RefObject<HTMLButtonElement | null>;
  setMore: (button: HTMLButtonElement | null) => void;
  overlays: ReactNode;
};

/** A More row for a verb held until the task is checked or approved: it says why in place, and does nothing. */
function heldRow({ label, verb }: VerbSpec, why: string): ActionMenuAction {
  return {
    disabled: true,
    key: verb,
    kind: 'action',
    label: explainedRow(label, `Held: ${why}`),
  };
}

/** A verb as a More row: its label, with "…" when it asks for a reason first. */
function verbRow(
  v: VerbSpec,
  held: boolean,
  fire: (v: VerbSpec) => void,
  destructive = false,
): ActionMenuAction {
  return {
    destructive,
    disabled: held,
    key: v.verb,
    kind: 'action',
    label: v.needsReason ? `${v.label}…` : v.label,
    onSelect: () => {
      fire(v);
    },
  };
}

/**
 * A task's actions, each bound to the task it was opened for. A write holds
 * every verb of its task until its refetches land, read from the mutation
 * cache, so a view that remounts, or a return to the task, finds it held. A
 * reason opened for one task never shows over another or writes to it. Offline
 * nothing is sent and nothing waits for reconnect; a refusal toasts and keeps
 * the view.
 */
function useTaskActions({
  node,
  tree,
  offline: hostOffline,
  leaveTo,
  onReplying,
  onWhyHeld,
  agreement,
  agreementReady,
  answersHere = false,
  sent,
}: {
  node: EngineNode;
  /** The task's agreement, while its project's workflow is on, and whether that is known yet. */
  agreement: TaskAgreement | undefined;
  agreementReady: boolean;
  /** This view answers the agreement itself; another holds Start, which leads to the page that does. */
  answersHere?: boolean;
  /** Shows why the verb pressed is held, from its button. */
  onWhyHeld: (from: HTMLElement) => void;
  /** The board, for the edit sheet's parent choices; `read` reads it once Edit opens. */
  tree: EngineTree | undefined | 'read';
  offline: boolean;
  /** Where a closing reason dialog sends focus once its opener and More have left with the task. */
  leaveTo?: RefObject<HTMLElement | null>;
  /** Told as a lifecycle or hold write is sent; what it returns is told whether it succeeded (MMR-976). */
  sent?: (key: string) => (succeeded: boolean) => void;
  /** Told the task while a reply to it is typed in Unblock…, and null after. */
  onReplying?: (id: string | null) => void;
}): TaskActionModel {
  const id = node.id;
  const desktop = useMediaQuery(DESKTOP);
  const online = useBrowserOnline();
  const offline = hostOffline || !online;
  const qc = useQueryClient();
  const { mutateAsync } = useTransition(id);
  // Send a verb, telling `sent` when it goes and whether it landed; a failure is already shown by the hook.
  const send = async (input: Parameters<typeof mutateAsync>[0]) => {
    const settle = sent?.(id);
    try {
      await mutateAsync(input);
      settle?.(true);
    } catch (error) {
      settle?.(false);
      throw error;
    }
  };
  const sendQuietly = async (input: Parameters<typeof mutateAsync>[0]) => {
    try {
      await send(input);
    } catch {
      // The transition's own error handler has shown it.
    }
  };
  const pending = useIsMutating(taskWrites(id)) > 0;
  // The reason asked for, kept through its close so the dialog can hand focus back to its opener.
  const [reason, setReason] = useState<{
    id: string;
    verb: VerbSpec;
    opener: Element | null;
    open: boolean;
    /** The block's reason as the page showed it, which an Unblock names. */
    request: string;
  }>();
  const [editing, setEditing] = useState<string>();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const t3 = useT3LaunchEntries(node, hostOffline, { agreement, ready: agreementReady });
  const agrees = answersHere ? agreementAction(agreement, node) : undefined;
  /** Why a verb waits, as its row says it and as its button's description does: a check first, then an approval. */
  const heldBy = ({ verb }: VerbSpec, label: string) => {
    const standing = heldVerb(node, verb);
    if (standing !== undefined) {
      return { row: standingLabel(standing).toLowerCase(), why: heldReason(label, standing) };
    }
    const row = heldForAgreement(agreement?.pickup, node, verb);
    return row === undefined ? undefined : { row, why: `${label} is held: ${row}.` };
  };
  const edit = useRecordEditGate(nodeQuery(id).queryKey);
  // The board is read once, as the record page reads it.
  const board = useQuery({
    ...treeQuery(projectKeyOf(id)),
    enabled: tree === 'read' && editing === id,
    refetchInterval: false,
  });

  // Read at the press, not the render: a second press can land before the hold renders.
  const sendable = () =>
    !hostOffline && onlineManager.isOnline() && qc.isMutating(taskWrites(id)) === 0;

  const fire = (v: VerbSpec, from?: HTMLElement) => {
    if (heldBy(v, v.label) !== undefined) {
      if (from !== undefined) {
        onWhyHeld(from);
      }
      return;
    }
    if (!sendable()) {
      return;
    }
    if (v.needsReason) {
      setReason({
        id,
        open: true,
        opener: document.activeElement,
        request: node.holdReason?.trim() ?? '',
        verb: v,
      });
    } else {
      void sendQuietly({ verb: v.verb });
    }
  };

  const grouped = moreVerbs(node, desktop);
  const held = offline || pending;
  const more = moreEntries([
    [
      {
        disabled: offline || edit.disabled,
        key: 'edit',
        kind: 'action',
        label: 'Edit',
        onSelect: () => {
          if (edit.ready()) {
            setEditing(id);
          }
        },
      },
    ],
    [
      // An answer in Start's place leaves Start here, saying what it waits for.
      ...[...(agrees === undefined ? [] : mainVerbs(node, desktop)), ...grouped.status].map((v) => {
        const why = heldBy(v, v.label);
        return why === undefined ? verbRow(v, held, fire) : heldRow(v, why.row);
      }),
      ...t3,
    ],
    grouped.holds.map((v) => verbRow(v, held, fire)),
    grouped.abandon.map((v) => verbRow(v, held, fire, true)),
  ]);

  const asking = reason?.id === id && reason.open ? reason : undefined;
  // The inspector keeps a task whose reply is being typed: a block cleared elsewhere can take
  // the task off the list, before the send or with its refusal, and the words with it.
  const replying = asking?.verb.verb === 'unblock';
  useEffect(() => {
    if (!replying || onReplying === undefined) {
      return undefined;
    }
    onReplying(id);
    return () => {
      onReplying(null);
    };
  }, [id, onReplying, replying]);
  const overlays = (
    <>
      <Reason
        title={asking === undefined ? '' : transitionLabel(asking.verb.verb)}
        label={asking?.verb.verb === 'unblock' ? 'Your reply' : undefined}
        required={asking?.verb.verb === 'unqueue'}
        open={asking !== undefined}
        commitHeld={offline}
        onClose={() => {
          setReason((asked) => asked && { ...asked, open: false });
        }}
        finalFocus={() =>
          focusable(reason?.opener) ?? focusable(moreRef.current) ?? focusable(leaveTo?.current)
        }
        commits={[
          {
            label: 'Confirm',
            onCommit: async (text) => {
              if (asking === undefined || !sendable()) {
                return;
              }
              const { verb } = asking.verb;
              await send({
                verb,
                ...(text === '' ? {} : { reason: text }),
                ...(verb === 'unblock' ? { request: asking.request } : {}),
              });
            },
          },
        ]}
      />
      <TaskEditSheet
        node={node}
        tree={tree === 'read' ? board.data : tree}
        open={editing === id}
        offline={hostOffline}
        finalFocus={() => moreRef.current}
        onClose={(rewrote) => {
          setEditing(undefined);
          if (rewrote) {
            agreement?.catchUp();
          }
        }}
      />
    </>
  );

  return {
    agrees,
    fire,
    heldWhy: (verb, label) => heldBy(verb, label)?.why,
    main:
      agrees === undefined
        ? mainVerbs(node, desktop).map((verb) => ({ label: mainVerbLabel(verb, desktop), verb }))
        : [],
    more,
    moreRef,
    offline,
    overlays,
    pending,
    // More's trigger unmounts with its menu's view; keep the last one so a leaving action can find it.
    setMore: (button) => {
      if (button !== null) {
        moreRef.current = button;
      }
    },
  };
}

/** The element when it is still on the page and can take focus, else nothing. */
function focusable(element: Element | null | undefined): HTMLElement | null {
  return element instanceof HTMLElement &&
    element.isConnected &&
    !(element instanceof HTMLButtonElement && element.disabled)
    ? element
    : null;
}

/**
 * A main action. While a write to its task is pending, or the verb waits for
 * a check, it holds with `aria-disabled`, so focus stays on it; a press on one
 * that waits leads to the reason, which describes it too; when it leaves holding focus (the
 * write moved the task on), More takes the focus.
 */
function MainAction({
  model,
  verb,
  label,
  size,
  variant,
}: {
  model: TaskActionModel;
  verb: VerbSpec;
  label: string;
  size: ActionButtonProps['size'];
  variant: ActionButtonProps['variant'];
}) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusHandoff({ block: button, to: model.moreRef });
  const whyId = useId();
  const why = model.heldWhy(verb, label);
  return (
    <>
      <ActionButton
        ref={button}
        size={size}
        variant={variant}
        disabled={model.offline}
        aria-disabled={model.pending || why !== undefined ? true : undefined}
        aria-describedby={why === undefined ? undefined : whyId}
        aria-haspopup={verb.needsReason ? 'dialog' : undefined}
        onClick={(event) => {
          model.fire(verb, event.currentTarget);
        }}
      >
        {label}
      </ActionButton>
      {why !== undefined && <HeldWhy id={whyId}>{why}</HeldWhy>}
    </>
  );
}

/**
 * The answer a task's agreement waits for, in Start's place: Review and
 * approve opens the sheet, and Let it begin gives the go-ahead at once. As it
 * leaves, More takes the focus, never the Start that comes after it.
 */
function AgreementAction({
  model,
  agreement,
  variant,
}: {
  model: TaskActionModel;
  agreement: TaskAgreement;
  variant: ActionButtonProps['variant'];
}) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusHandoff({ block: button, to: model.moreRef });
  const begins = model.agrees === 'begin';
  const held = begins && (model.offline || model.pending);
  return (
    <ActionButton
      ref={button}
      size="header"
      variant={variant}
      // It wraps where large text leaves one line too short.
      className="max-w-full py-2 whitespace-normal"
      aria-disabled={held ? true : undefined}
      aria-haspopup={begins ? undefined : 'dialog'}
      onClick={(event) => {
        if (held) {
          return;
        }
        if (begins) {
          agreement.begin(event.currentTarget);
        } else {
          agreement.review(event.currentTarget);
        }
      }}
    >
      {begins ? 'Let it begin' : 'Review and approve'}
    </ActionButton>
  );
}

/**
 * A task record's header actions: the main actions at the header's 36, the
 * first solid and the rest page outlines, then the ⋯ More. The page renders
 * `overlays`, the reason dialog and the edit sheet, beside its column. Call it
 * under a `T3LaunchSettingsHost`.
 */
export function useTaskHeaderActions(
  node: EngineNode,
  tree: EngineTree | undefined,
  offline: boolean,
  onWhyHeld: () => void,
  {
    agreement,
    pending,
    ready,
  }: {
    agreement: TaskAgreement | undefined;
    pending: PendingLaunch | undefined;
    ready: boolean;
  },
): { actions: ReactNode; overlays: ReactNode } {
  const model = useTaskActions({
    agreement,
    agreementReady: ready,
    answersHere: true,
    node,
    offline,
    onWhyHeld,
    tree,
  });
  // An unfinished launch's Retry is the page's one solid button (seed MMR-s404).
  const solid = retryLeads(agreement ?? pending) ? 'pageOutline' : 'action';
  return {
    actions: (
      <>
        {agreement !== undefined && model.agrees !== undefined && (
          <AgreementAction key={model.agrees} model={model} agreement={agreement} variant={solid} />
        )}
        {model.main.map(({ verb, label }, index) => (
          <MainAction
            key={verb.verb}
            model={model}
            verb={verb}
            label={label}
            size="header"
            variant={index === 0 ? solid : 'pageOutline'}
          />
        ))}
        <RecordMore
          title={node.title}
          recordId={node.id}
          triggerRef={model.setMore}
          entries={model.more}
        />
      </>
    ),
    overlays: model.overlays,
  };
}

/**
 * The desktop Tasks inspector's actions, for
 * its footer's two columns: the main actions, the first solid and the rest
 * form outlines, then More with its ellipsis and word. More alone takes the
 * second column. Launch in T3's form lives here, above More.
 */
export function TaskInspectorActions(props: InspectorActionsProps) {
  return (
    <T3LaunchSettingsHost eligible={canLaunchOnT3(props.node)}>
      <InspectorActions {...props} />
    </T3LaunchSettingsHost>
  );
}

type InspectorActionsProps = {
  node: EngineNode;
  offline: boolean;
  /** The inspector's toggle, which takes focus from a reason dialog whose task left the list. */
  leaveTo: RefObject<HTMLElement | null>;
  /**
   * The reply the panel shows. Its button leads in place of the main actions
   * while the block waits for it, and above them once it cannot be sent.
   */
  reply?: ShownReply;
  /** Told the task while a reply to it is typed in More's Unblock…, and null after. */
  onReplying?: (id: string | null) => void;
  /** Opens the task's page, which shows why the verb pressed is held, from its button. */
  onWhyHeld: (from: HTMLElement) => void;
  /** The inspection told of each write sent, so it can keep or move the selection (MMR-976). */
  sent?: (key: string) => (succeeded: boolean) => void;
};

/** The reply's button in the footer, which hands the focus it held to More as it leaves. */
function ReplyCell({
  reply,
  moreRef,
  sent,
}: {
  reply: ShownReply;
  moreRef: TaskActionModel['moreRef'];
  sent: InspectorActionsProps['sent'];
}) {
  const cell = useRef<HTMLSpanElement>(null);
  useFocusHandoff({ block: cell, to: moreRef });
  return (
    <span ref={cell} className={cn('grid', !reply.answers && 'col-span-2')}>
      <TaskReplyButton {...reply} size="panel" sent={sent} />
    </span>
  );
}

function InspectorActions({
  node,
  offline,
  leaveTo,
  onReplying,
  onWhyHeld,
  reply,
  sent,
}: InspectorActionsProps) {
  const { agreement, ready } = useTaskAgreement({
    node,
    offline,
    openTask: () => {
      onWhyHeld(document.body);
    },
    words: { description: usePreviewedDescription(node.id), title: node.title },
  });
  const model = useTaskActions({
    agreement,
    agreementReady: ready,
    leaveTo,
    node,
    offline,
    onReplying,
    onWhyHeld,
    sent,
    tree: 'read',
  });
  const main = reply?.answers === true ? [] : model.main;
  return (
    <>
      {reply !== undefined && (
        <ReplyCell key={String(reply.answers)} reply={reply} moreRef={model.moreRef} sent={sent} />
      )}
      {main.map(({ verb, label }, index) => (
        <MainAction
          key={verb.verb}
          model={model}
          verb={verb}
          label={label}
          size="panel"
          variant={index === 0 ? 'action' : 'formOutline'}
        />
      ))}
      {/* One cell whatever comes before it, so a change of state keeps More mounted. */}
      <span className={cn('grid', main.length === 0 && 'col-start-2')}>
        <RecordMore
          labelled
          title={node.title}
          recordId={node.id}
          finalFocus={() => focusable(model.moreRef.current) ?? focusable(leaveTo.current)}
          triggerRef={model.setMore}
          entries={model.more}
        />
      </span>
      {model.overlays}
    </>
  );
}
