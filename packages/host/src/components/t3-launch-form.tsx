import { useState } from 'react';
import type { ReactNode } from 'react';

import type { T3System } from '../api/fns/t3';
import { useBrowserOnline } from '../lib/connectivity';
import { broadestMode, defaultOptions, startingChoice } from '../lib/t3-defaults';
import type { LaunchChoice, RememberedChoice } from '../lib/t3-defaults';
import { T3_RUNTIME_MODES } from '../server/t3-states';
import type { T3Model, T3OptionChoice, T3RuntimeMode } from '../server/t3-states';
import {
  FormCheckRow,
  FormField,
  FormGroup,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { SegmentedControl } from './ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectTrigger,
} from './ui/select';

type ReachableSystem = Extract<T3System, { status: 'reachable' }>;

const RUNTIME_LABELS: Record<T3RuntimeMode, string> = {
  'approval-required': 'Approval required',
  auto: 'Auto',
  'auto-accept-edits': 'Auto-accept edits',
  'full-access': 'Full access',
};

const modelValue = (instanceId: string, model: string) => JSON.stringify([instanceId, model]);

// At a 390px viewport, four segments leave about 60px for text in each.
const SEGMENT_LABEL_LIMITS = [0, 8, 8, 6, 4];

/** The chosen options in the model's own order, with `chosen` replacing or removing one. */
function withOption(
  model: T3Model | undefined,
  current: T3OptionChoice[],
  id: string,
  value: T3OptionChoice['value'] | undefined,
): T3OptionChoice[] {
  const next = new Map(current.map((option) => [option.id, option.value]));
  if (value === undefined) {
    next.delete(id);
  } else {
    next.set(id, value);
  }
  return (model?.options ?? []).flatMap((option) => {
    const chosen = next.get(option.id);
    return chosen === undefined ? [] : [{ id: option.id, value: chosen }];
  });
}

/** A model option's id as words: T3 names options in camelCase (`reasoningEffort` → "Reasoning effort"). */
export function optionLabel(id: string): string {
  const words = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A model shown as T3 names it: its product name in sans ("Sonnet 5.5"), or,
 * with none, its identifier in mono (`gpt-6.1-sol`), as identifiers always are.
 */
function ModelName({ model }: { model: T3Model }) {
  return model.label === null ? (
    <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{model.id}</span>
  ) : (
    <>{model.label}</>
  );
}

/** A system's label is its host's name, an identifier, so it is mono. */
function SystemName({ label }: { label: string }) {
  return <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{label}</span>;
}

/**
 * Boolean options with a usable default can use a checkbox. Short rows use
 * segments, and longer labels or lists use a Select. Omissible options have Unset.
 */
function OptionField({
  option,
  chosen,
  onChange,
}: {
  option: T3Model['options'][number];
  chosen: T3OptionChoice['value'] | undefined;
  onChange: (value: T3OptionChoice['value'] | undefined) => void;
}) {
  const label = optionLabel(option.id);
  const hasDefault = option.default !== null && option.values.includes(option.default);
  const boolean = option.values.every((value) => typeof value === 'boolean');
  if (boolean && hasDefault && option.values.includes(true)) {
    return (
      <FormCheckRow
        label={label}
        checked={chosen === true}
        onCheckedChange={(checked) => {
          const off = option.values.includes(false) ? false : undefined;
          onChange(checked ? true : off);
        }}
      />
    );
  }
  const index = chosen === undefined ? -1 : option.values.indexOf(chosen);
  const value = index === -1 ? '' : String(index);
  const options = [
    ...(hasDefault ? [] : [{ label: 'Unset', value: '' }]),
    ...option.values.map((item, i) => {
      const booleanLabel = item === true ? 'On' : 'Off';
      return { label: boolean ? booleanLabel : String(item), value: String(i) };
    }),
  ];
  const limit = SEGMENT_LABEL_LIMITS[options.length] ?? 0;
  const fitsTrack =
    limit > 0 && options.every((item) => item.label.length <= limit && !/\s/.test(item.label));
  const choose = (next: string) => onChange(next === '' ? undefined : option.values[Number(next)]);
  return (
    <FormField label={label} choice>
      {fitsTrack ? (
        <SegmentedControl
          size="field"
          ariaLabel={label}
          value={value}
          onChange={choose}
          options={options}
        />
      ) : (
        <Select
          value={index === -1 && hasDefault ? null : value}
          onValueChange={(next) => {
            if (next !== null) {
              choose(next);
            }
          }}
        >
          <SelectTrigger>{options.find((item) => item.value === value)?.label}</SelectTrigger>
          <SelectContent label={label}>
            {options.map((item) => (
              <SelectItem key={item.value} value={item.value} label={item.label}>
                <span className="block wrap-anywhere whitespace-normal">{item.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );
}

/**
 * A launch that is not a task's (a brief piece's start, MMR-870): the sheet's
 * own words, and the fields that lead the form before System.
 */
export type LaunchSheet = {
  /** Names the sheet: a piece's action statement. */
  title: string;
  /** What the launch comes from: "From the brief `MMR-b12`, Thursday". */
  context: ReactNode;
  /** Names the commit: "Start thread". */
  commitLabel: string;
  /** The footer note: what the commit leads to, or why the last one failed. */
  note: ReactNode;
  noteTone?: 'default' | 'error';
  /** The fields before System: a piece's Prompt. */
  lead: ReactNode;
  /** Whether the lead fields hold what the launch needs. */
  leadReady: boolean;
};

export type T3LaunchFormProps = {
  open: boolean;
  systems: readonly ReachableSystem[];
  remembered: RememberedChoice | null;
  initialEnvironmentId?: string;
  /**
   * Hands the complete choice to the caller. A launch that waits for its
   * answer returns its promise: the sheet stays open, values intact, when it
   * rejects.
   */
  onLaunch: (choice: LaunchChoice) => void | Promise<void>;
  onClose: () => void;
  /** Where focus returns on close: the control that asked for the settings. */
  finalFocus?: FinalFocus;
} & (
  | {
      taskId: string;
      /** The task's title, after its id in the context line. */
      taskTitle: string;
      /** What launching this task approves and allows, on a project whose workflow is on. */
      meaning?: ReactNode;
      sheet?: undefined;
    }
  | { sheet: LaunchSheet; meaning?: undefined; taskId?: undefined; taskTitle?: undefined }
);

/**
 * The T3 launch form: every choice a launch
 * takes, started from the chosen system's defaults, in the Form sheet. The
 * common fields fit above the commit; Workspace, Branch (for a new worktree
 * only), and plan mode sit under Advanced, folded at first. It hands back a
 * complete choice; the caller adds the task or the piece, and the attempt.
 * A task's launch is "Launch in T3"; a launch that is not a task's names
 * itself and leads with its own fields (`sheet`, a piece's start, MMR-870).
 */
export function T3LaunchForm({
  open,
  taskId,
  taskTitle,
  meaning,
  sheet,
  systems,
  remembered,
  initialEnvironmentId,
  onLaunch,
  onClose,
  finalFocus,
}: T3LaunchFormProps) {
  // The menu's pick, else the configured server, else the first reachable system.
  const first =
    systems.find((s) => s.environmentId === initialEnvironmentId) ??
    systems.find((s) => s.configured) ??
    systems[0];
  const [choice, setChoice] = useState<LaunchChoice | null>(
    first === undefined ? null : startingChoice(first, remembered),
  );
  const [environmentId, setEnvironmentId] = useState(first?.environmentId ?? '');
  const [branch, setBranch] = useState('');
  const online = useBrowserOnline();
  const note =
    meaning === undefined || online
      ? (sheet?.note ?? meaning)
      : 'You’re offline. Nothing will launch later by itself.';

  const system = systems.find((s) => s.environmentId === environmentId);
  const provider = system?.providers.find((p) => p.providerInstanceId === choice?.model.instanceId);
  const model = provider?.models.find((m) => m.id === choice?.model.model);
  const project = system?.projects.find((p) => p.id === choice?.projectId);
  const complete =
    choice !== null &&
    choice.projectId !== '' &&
    model !== undefined &&
    provider?.runtimeModes.includes(choice.runtimeMode) === true;

  function chooseSystem(next: string) {
    const target = systems.find((s) => s.environmentId === next);
    setEnvironmentId(next);
    setChoice(target === undefined ? null : startingChoice(target, remembered));
  }

  function chooseModel(value: string) {
    const nextProvider = system?.providers.find((p) =>
      p.models.some((m) => modelValue(p.providerInstanceId, m.id) === value),
    );
    const id = nextProvider?.models.find(
      (m) => modelValue(nextProvider.providerInstanceId, m.id) === value,
    )?.id;
    if (choice === null || system === undefined || nextProvider === undefined || id === undefined) {
      return;
    }
    const instanceId = nextProvider.providerInstanceId;
    setChoice({
      ...choice,
      model: { instanceId, model: id, options: defaultOptions(system, { instanceId, model: id }) },
      runtimeMode: nextProvider.runtimeModes.includes(choice.runtimeMode)
        ? choice.runtimeMode
        : (broadestMode(nextProvider) ?? choice.runtimeMode),
    });
  }

  function launch() {
    if (choice === null || !complete || sheet?.leadReady === false) {
      return undefined;
    }
    const trimmed = branch.trim();
    return onLaunch({
      ...choice,
      workspace:
        choice.workspace.type === 'worktree' && trimmed !== ''
          ? { branch: trimmed, type: 'worktree' }
          : choice.workspace,
    });
  }

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title={sheet?.title ?? 'Launch in T3'}
      context={
        sheet === undefined ? (
          <span className="flex items-start gap-2">
            <span className="shrink-0 font-mono whitespace-nowrap">{taskId}</span>{' '}
            <span className="line-clamp-2 min-w-0 wrap-anywhere">{taskTitle}</span>
          </span>
        ) : (
          sheet.context
        )
      }
      commitLabel={sheet?.commitLabel ?? 'Launch'}
      commitDisabled={!complete || sheet?.leadReady === false}
      {...(meaning === undefined ? {} : { commitHeld: !online })}
      note={note}
      noteTone={sheet?.noteTone}
      finalFocus={finalFocus}
      onCommit={launch}
    >
      {sheet?.lead}
      <FormField label="System" choice>
        <Select
          value={environmentId}
          onValueChange={(next) => {
            if (next !== null) {
              chooseSystem(next);
            }
          }}
        >
          <SelectTrigger>
            {system === undefined ? null : <SystemName label={system.label} />}
          </SelectTrigger>
          <SelectContent label="System">
            {systems.map((s) => (
              <SelectItem key={s.environmentId} value={s.environmentId} label={s.label}>
                <SystemName label={s.label} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      {system !== undefined && system.projects.length > 1 && choice !== null && (
        <FormField label="Project" choice>
          <Select
            value={choice.projectId === '' ? null : choice.projectId}
            onValueChange={(next) => {
              if (next !== null) {
                setChoice({ ...choice, projectId: next });
              }
            }}
          >
            <SelectTrigger>
              {project?.title ?? <span className="text-ink-dim">Choose a project…</span>}
            </SelectTrigger>
            <SelectContent label="Project">
              {system.projects.map((p) => (
                <SelectItem key={p.id} value={p.id} label={p.title}>
                  {p.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}
      {system !== undefined && choice === null && (
        <p className="text-meta text-ink-dim">{system.label} offers no model to launch with.</p>
      )}
      {system !== undefined && choice !== null && (
        <>
          <FormField label="Model" choice>
            <Select
              value={modelValue(choice.model.instanceId, choice.model.model)}
              onValueChange={(next) => {
                if (next !== null) {
                  chooseModel(next);
                }
              }}
            >
              <SelectTrigger>
                {model === undefined ? null : <ModelName model={model} />}
              </SelectTrigger>
              <SelectContent label="Model">
                {system.providers.map((p) => (
                  <SelectGroup key={p.providerInstanceId}>
                    <SelectGroupLabel>{p.displayName}</SelectGroupLabel>
                    {p.models.map((m) => (
                      <SelectItem
                        key={m.id}
                        value={modelValue(p.providerInstanceId, m.id)}
                        label={m.label ?? m.id}
                      >
                        <ModelName model={m} />
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {(model?.options ?? [])
            .filter((option) => option.values.length > 0)
            .map((option) => (
              <OptionField
                key={option.id}
                option={option}
                chosen={choice.model.options.find((o) => o.id === option.id)?.value}
                onChange={(value) => {
                  setChoice({
                    ...choice,
                    model: {
                      ...choice.model,
                      options: withOption(model, choice.model.options, option.id, value),
                    },
                  });
                }}
              />
            ))}
          <FormField label="Runtime" choice>
            <Select
              value={choice.runtimeMode}
              onValueChange={(next) => {
                const mode = T3_RUNTIME_MODES.find((m) => m === next);
                if (mode !== undefined) {
                  setChoice({ ...choice, runtimeMode: mode });
                }
              }}
            >
              <SelectTrigger>{RUNTIME_LABELS[choice.runtimeMode]}</SelectTrigger>
              <SelectContent label="Runtime">
                {T3_RUNTIME_MODES.filter((mode) => provider?.runtimeModes.includes(mode)).map(
                  (mode) => (
                    <SelectItem key={mode} value={mode} label={RUNTIME_LABELS[mode]}>
                      {RUNTIME_LABELS[mode]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </FormField>
          <FormGroup title="Advanced" collapsible>
            <FormField label="Workspace" choice>
              <SegmentedControl
                size="field"
                ariaLabel="Workspace"
                value={choice.workspace.type}
                onChange={(type) => {
                  setChoice({ ...choice, workspace: { type } });
                }}
                options={[
                  { label: 'Project checkout', value: 'root' },
                  { label: 'New worktree', value: 'worktree' },
                ]}
              />
            </FormField>
            {choice.workspace.type === 'worktree' && (
              <FormField label="Branch" optional>
                <FormTextInput
                  value={branch}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setBranch(event.target.value);
                  }}
                  className="font-mono"
                />
              </FormField>
            )}
            <FormCheckRow
              label="Plan first"
              checked={choice.interactionMode === 'plan'}
              onCheckedChange={(checked) => {
                setChoice({ ...choice, interactionMode: checked ? 'plan' : 'default' });
              }}
            />
          </FormGroup>
        </>
      )}
    </FormSheet>
  );
}
