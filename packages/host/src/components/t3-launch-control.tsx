import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import type { T3Catalog, T3System } from '../api/fns/t3';
import { t3CatalogQuery, t3OriginQuery, useConnectT3, useLaunchT3 } from '../api/t3-queries';
import { mayBegin } from '../lib/agreement';
import { dropLaunchAttempt } from '../lib/launch-attempts';
import { projectKeyOf } from '../lib/project-key';
import { newAttempt } from '../lib/t3-attempt';
import {
  defaultsForSystem,
  launchDefaults,
  recallChoice,
  rememberChoice,
} from '../lib/t3-defaults';
import type { LaunchChoice, RememberedChoice } from '../lib/t3-defaults';
import { Mono } from './mono';
import type { ActionMenuAction } from './patterns/action-menu';
import { toast } from './patterns/notice';
import { announceLaunch } from './t3-launch-answers';
import { T3LaunchForm } from './t3-launch-form';
import type { TaskAgreement } from './task-agreement';

type ReachableSystem = Extract<T3System, { status: 'reachable' }>;

/** Where Start is offered and the task can be queued: ready or awaiting (todo, not held). */
export function canLaunchOnT3(node: EngineNode): boolean {
  return node.type === 'task' && (node.status === 'ready' || node.status === 'awaiting');
}

/** What the settings form opens with, and the launch it hands its choice to. */
type SettingsRequest = {
  taskId: string;
  taskTitle: string;
  systems: ReachableSystem[];
  remembered: RememberedChoice | null;
  environmentId?: string;
  /** What launching the version on screen approves and allows, once the project's workflow is on. */
  meaning?: ReactNode;
  run: (choice: LaunchChoice) => void;
};

const OpenSettings = createContext<((request: SettingsRequest) => void) | null>(null);

/** The element when it is still on the page and can take focus, else nothing. */
function usable(element: HTMLElement | null | undefined): HTMLElement | null {
  return element?.isConnected === true &&
    !(element instanceof HTMLButtonElement && element.disabled)
    ? element
    : null;
}

/** The newest element of `trail` still usable: what focus left last that is still there. */
function lastUsable(trail: readonly HTMLElement[]): HTMLElement | null {
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const found = usable(trail[i]);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** How many recent focus targets the host keeps. */
const TRAIL_LENGTH = 8;

/**
 * The elements that last took focus, newest last. The More row that asked for
 * the settings is gone by the time the form closes, with the menu or sheet it
 * sat in, so focus walks back to the newest one still on the page, the More
 * button that opened them, never to the page's body.
 *
 * This stays with T3 rather than in `opener.ts`: the general rule there
 * (`useFinalFocus`) leaves focus to the page's own handoff once the opener is
 * gone. Only this host outlives the menu that held its row, so only
 * it knows a chain of openers to walk back through; another overlay's opener
 * names its own fallback, as Settings › Notifications names a row.
 */
function useFocusTrail(trail: RefObject<HTMLElement[]>) {
  useEffect(() => {
    const record = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) {
        trail.current = [...trail.current, event.target].slice(-TRAIL_LENGTH);
      }
    };
    document.addEventListener('focusin', record);
    return () => {
      document.removeEventListener('focusin', record);
    };
  }, [trail]);
}

/**
 * Holds Launch in T3's settings form above the More menu that opens it. The
 * menu closes on the choice and unmounts its row, so a form the row held would
 * close with it; one held here outlives the menu. It closes when the task
 * loses launch eligibility.
 */
export function T3LaunchSettingsHost({
  children,
  eligible = true,
}: {
  children: ReactNode;
  eligible?: boolean;
}) {
  // The request stays through the form's close, so its exit and focus return can run.
  const [request, setRequest] = useState<
    (SettingsRequest & { id: number; opener: () => HTMLElement | null }) | null
  >(null);
  const [open, setOpen] = useState(false);
  const requestId = useRef(0);
  const trail = useRef<HTMLElement[]>([]);
  useFocusTrail(trail);
  const openSettings = useCallback((next: SettingsRequest) => {
    requestId.current += 1;
    // Where focus was on the way here, newest last: the row, the menu it sat in, the
    // More button that opened it. Read now, before the form takes focus.
    const before = [...trail.current];
    setRequest({
      ...next,
      id: requestId.current,
      opener: () => lastUsable(before),
    });
    setOpen(true);
  }, []);
  if (!eligible && open) {
    setOpen(false);
  }
  return (
    <OpenSettings.Provider value={openSettings}>
      {children}
      {request !== null && (
        <T3LaunchForm
          key={request.id}
          open={eligible && open}
          taskId={request.taskId}
          taskTitle={request.taskTitle}
          systems={request.systems}
          remembered={request.remembered}
          initialEnvironmentId={request.environmentId}
          meaning={request.meaning}
          finalFocus={request.opener}
          onClose={() => {
            setOpen(false);
          }}
          onLaunch={(choice) => {
            setOpen(false);
            request.run(choice);
          }}
        />
      )}
    </OpenSettings.Provider>
  );
}

/** The systems that can take a launch now; none while T3 is not connected or the project has no git remote. */
export const launchableSystems = (catalog: T3Catalog | undefined): ReachableSystem[] =>
  catalog?.state === 'connected' && !catalog.noRemote ? catalog.systems.filter(reachable) : [];

/** What starting this version in T3 does now, in the same words in More and in the settings form. */
function launchMeaning(pickup: TaskAgreement['shown']): [lead: string, rest: string] {
  if (!pickup.approved) {
    return ['Approves nothing.', 'Opens a thread to groom the task.'];
  }
  return mayBegin(pickup)
    ? ['The thread may begin.', 'You already approved this version and let it begin.']
    : [
        'This also lets the task begin,',
        'once it’s queued for the thread. You already approved this version.',
      ];
}

/** A row's words with what it leads to under them. */
export const explainedRow = (label: ReactNode, says: ReactNode): ReactNode => (
  <span className="flex max-w-72 min-w-0 flex-col py-1">
    {label} <span className="text-meta leading-5 text-pretty">{says}</span>
  </span>
);

/**
 * The More rows that start this task in a new T3 thread. Once T3 can launch, each catalog
 * system has a one-click "Start on
 * <System>" row, the system the defaults name first: it launches with that
 * system's defaults, or opens the settings form set to it when it has none.
 * "Start in T3…" follows and opens the settings form at the defaults. The rows
 * are offered only where Start is and the host has an Open in T3 origin, so an
 * unconfigured console makes no catalog call and shows none. A state T3 cannot
 * launch from reads as one disabled row that says why, except one the row can
 * mend: a lapsed connection reconnects, and an unanswered catalog read asks
 * again. Call it under a {@link T3LaunchSettingsHost}.
 *
 * With an `agreement` each row says what it approves and allows, names the
 * version that was on screen, and waits for a launch left unfinished, or for
 * the task's description, which a launch must not send unread.
 */
export function useT3LaunchEntries(
  node: EngineNode,
  offline: boolean,
  { agreement, ready = true }: { agreement?: TaskAgreement | undefined; ready?: boolean } = {},
): ActionMenuAction[] {
  const eligible = canLaunchOnT3(node);
  const project = projectKeyOf(node.id);
  const openSettings = useContext(OpenSettings);
  const origin = useQuery({ ...t3OriginQuery, enabled: eligible }).data?.origin ?? null;
  // T3 is another service, so its catalog is read on mount and on demand, not polled.
  const catalog = useQuery({
    ...t3CatalogQuery(project),
    enabled: eligible && origin !== null,
    refetchInterval: false,
  });
  const connect = useConnectT3((answer) => {
    toast.error(
      answer.state === 'misconfigured'
        ? `T3 is not set up: ${answer.setting} is ${answer.problem}.`
        : 'Connect T3 is not available.',
    );
  });
  const launch = useLaunchT3((answer, input, retry) => {
    if (answer.state === 'launched') {
      // One left from while the workflow was on is over: this launch's thread has the task now.
      dropLaunchAttempt(node.id);
      rememberChoice(project, input);
    }
    if (origin !== null) {
      announceLaunch(answer, input, { origin, retry });
    }
  });
  if (!eligible || origin === null) {
    return [];
  }
  const row: ActionMenuAction = {
    key: 't3-launch',
    kind: 'action',
    label: 'Start in T3…',
  };
  const reread: ActionMenuAction = {
    ...row,
    disabled: offline,
    label: 'T3 unreachable, try again',
    onSelect: () => void catalog.refetch(),
  };
  const data = catalog.data;
  if (data === undefined) {
    return [catalog.isError ? reread : { ...row, disabled: true }];
  }
  switch (data.state) {
    case 'unconfigured': {
      return [];
    }
    case 'misconfigured': {
      return [
        {
          ...row,
          disabled: true,
          label: `Start in T3: ${data.setting} is ${data.problem}`,
        },
      ];
    }
    case 'disconnected': {
      return [
        {
          ...row,
          disabled: offline || connect.isPending,
          label: 'Reconnect T3',
          onSelect: () => {
            connect.mutate();
          },
        },
      ];
    }
    case 'unreachable': {
      return [reread];
    }
    case 'connected': {
      const systems = launchableSystems(data);
      if (data.noRemote) {
        return [
          {
            ...row,
            disabled: true,
            label: 'Start in T3: this project has no git remote',
          },
        ];
      }
      if (systems.length === 0) {
        return [
          {
            ...row,
            disabled: true,
            label: 'Start in T3: no T3 system has this project',
          },
        ];
      }
      const remembered = recallChoice(project);
      const defaults = launchDefaults(data.systems, remembered);
      const unfinished = agreement?.attempt !== undefined;
      const busy =
        offline ||
        !ready ||
        launch.isPending ||
        agreement?.launching === true ||
        agreement?.unread === true ||
        unfinished;
      const shown = agreement?.shown;
      const run = (choice: LaunchChoice) => {
        const label = systems.find((s) => s.environmentId === choice.environmentId)?.label;
        if (agreement === undefined || shown === undefined) {
          launch.mutate({ ...choice, attempt: newAttempt(), task: node.id });
        } else {
          agreement.launch(choice, label ?? 'T3', shown);
        }
      };
      const [lead, rest] = shown === undefined ? ['', ''] : launchMeaning(shown);
      const words = (label: ReactNode, before = '') => {
        if (shown === undefined) {
          return label;
        }
        if (unfinished) {
          return explainedRow(label, 'Finish the launch on this page first.');
        }
        return explainedRow(
          label,
          agreement?.unread === true
            ? 'Its description hasn’t loaded here. Open the task to read it.'
            : `${before}${lead} ${rest}`,
        );
      };
      const settings = (environmentId: string | undefined) => {
        openSettings?.({
          environmentId,
          ...(shown === undefined
            ? {}
            : {
                meaning: (
                  <>
                    <b className="font-semibold text-ink-bright">{lead}</b> {rest}
                  </>
                ),
              }),
          remembered,
          run,
          systems,
          taskId: node.id,
          taskTitle: node.title,
        });
      };
      const startOn = (system: T3System): ActionMenuAction => ({
        disabled: busy || !reachable(system),
        key: `t3-start-${system.environmentId}`,
        kind: 'action',
        label:
          shown === undefined
            ? `Start on ${system.label}`
            : words(
                <span>
                  Start on <Mono>{system.label}</Mono>
                </span>,
              ),
        onSelect: () => {
          const choice = defaultsForSystem(system, remembered);
          if (choice === null) {
            settings(system.environmentId);
          } else {
            run(choice);
          }
        },
      });
      return [
        ...defaultFirst(data.systems, defaults?.environmentId).map(startOn),
        {
          ...row,
          disabled: busy,
          label: words(row.label, 'Choose the settings first. '),
          onSelect: () => settings(defaults?.environmentId),
        },
      ];
    }
    default: {
      const _exhaustive: never = data;
      return _exhaustive;
    }
  }
}

/** The catalog's systems in order, the one the defaults name moved to the front. */
function defaultFirst(systems: readonly T3System[], environmentId: string | undefined) {
  const first = systems.filter((system) => system.environmentId === environmentId);
  return [...first, ...systems.filter((system) => system.environmentId !== environmentId)];
}

/** A system that can take the launch: reachable, with a project matching this one. */
const reachable = (system: T3System): system is ReachableSystem =>
  system.status === 'reachable' && system.projects.length > 0;
