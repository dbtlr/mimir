import { MERGE_METHOD_VALUES, MERGE_OWNER_VALUES } from '@mimir/contract';
import type { WorkflowStep } from '@mimir/contract';
import type { MouseEvent } from 'react';

import type { WorkflowDraft, WorkflowFault, WorkflowPlace } from '../lib/workflow-draft';
import type { OfferedModel } from '../lib/workflow-models';
import { Fact, Facts } from './patterns/facts';
import { FormField, FormGroup, FormGrowTextArea, FormTextInput } from './patterns/form-sheet';
import { FormSuggestInput } from './patterns/suggest-input';
import { SegmentedControl } from './ui/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import { EQUAL_SEGMENTS, TextAction } from './workflow-parts';
import { STEP_DOES, mergeWord, stepName, stepText } from './workflow-words';

/** The models T3 offers, as far as the page knows: still asking, no T3 to ask, or the list. */
export type ModelOffer = 'asking' | 'unconnected' | readonly OfferedModel[];

type Edit = (place: WorkflowPlace, value: string | null) => void;

type StepFormProps = {
  step: WorkflowStep;
  draft: WorkflowDraft;
  faults: readonly WorkflowFault[];
  offer: ModelOffer;
  onEdit: Edit;
};

const METHODS = [
  { label: 'Default', value: 'default' },
  { label: 'Replacement', value: 'replacement' },
] as const;

/** Empties a field, or gives it back its default, and leaves focus on the field, since the button goes. */
function ClearAction({
  label,
  name,
  onClear,
}: {
  label: string;
  name: string;
  onClear: () => void;
}) {
  const clear = (event: MouseEvent<HTMLButtonElement>) => {
    event.currentTarget
      .closest('[data-form-block]')
      ?.querySelector<HTMLElement>('input, textarea, [role="combobox"]')
      ?.focus();
    onClear();
  };
  return (
    <TextAction reach="up" aria-label={name} onClick={clear}>
      {label}
    </TextAction>
  );
}

const lowerFirst = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

/** One step's form, in place under its head: what it is held to, its method, its instructions, and its fields. */
export function StepForm(props: StepFormProps) {
  const { draft, faults, onEdit, step } = props;
  const { leaves, starts } = stepText(step);
  const title = stepName(step);
  const { instructions, replaced, skill } = draft.steps[step];
  const skillPlace: WorkflowPlace = { part: 'skill', step };
  return (
    <div className="flex flex-col gap-6">
      <Facts>
        <Fact label="Starts with">{starts}</Fact>
        <Fact label="Leaves">{leaves}</Fact>
      </Facts>
      <FormField label="Method" choice help={replaced ? undefined : STEP_DOES[step]}>
        <SegmentedControl
          size="field"
          fit
          segmentClassName={EQUAL_SEGMENTS}
          ariaLabel={`Method for ${title}`}
          options={METHODS}
          value={replaced ? 'replacement' : 'default'}
          onChange={(method) => {
            onEdit(skillPlace, method === 'replacement' ? skill : null);
          }}
        />
      </FormField>
      {replaced && (
        <FormField
          label="Replacement skill"
          error={faultAt(faults, skillPlace)}
          help={`It has to leave what ${title} leaves: ${lowerFirst(leaves)}. If an agent can’t find it, the step pauses.`}
        >
          <FormTextInput
            value={skill}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="font-mono [font-size-adjust:var(--mono-adjust)]"
            onChange={(event) => {
              onEdit(skillPlace, event.target.value);
            }}
          />
        </FormField>
      )}
      <FormField
        label="Extra instructions"
        optional
        action={
          instructions.trim() !== '' && (
            <ClearAction
              label="Clear"
              name={`Clear extra instructions for ${title}`}
              onClear={() => {
                onEdit({ part: 'instructions', step }, null);
              }}
            />
          )
        }
        help="Kept with either method. If they conflict with it, the step pauses for your ruling."
      >
        <FormGrowTextArea
          value={instructions}
          onChange={(event) => {
            onEdit({ part: 'instructions', step }, event.target.value);
          }}
        />
      </FormField>
      {step === 'review' && (
        <FormGroup
          title="Models"
          level={4}
          explanation="Any authorized provider that offers the exact ID can run it. If none does, the review pauses. Leave a model empty and the agent picks."
        >
          <ModelField {...props} part="reviewer_model" label="Reviewer model" />
          <ModelField {...props} part="judge_model" label="Judge model" />
        </FormGroup>
      )}
      {step === 'deliver' && (
        <FormGroup
          title="Merge proposal"
          level={4}
          explanation="These open the conversation when you agree to a task or a group. Repository policy still applies, and an agent merges only when that agreement says so."
        >
          <MergeField {...props} part="merge_owner" label="Who merges" />
          <div className="grid gap-x-4 gap-y-6 md:grid-cols-2">
            <MergeField {...props} part="task_merge_method" label="Merge method for one task" />
            <MergeField {...props} part="group_merge_method" label="Merge method for a group" />
          </div>
        </FormGroup>
      )}
    </div>
  );
}

const faultAt = (faults: readonly WorkflowFault[], { part, step }: WorkflowPlace) =>
  faults.find(({ place }) => place.part === part && place.step === step)?.text;

/** What the field says of its ID: why there is no list, or that the list does not hold it. */
function modelHelp(offer: ModelOffer, id: string): string | undefined {
  if (offer === 'asking') {
    return undefined;
  }
  if (offer === 'unconnected') {
    return 'T3 isn’t connected, so there are no suggestions. Type the exact model ID.';
  }
  if (offer.length === 0) {
    return 'T3 lists no models for this project. Type the exact model ID.';
  }
  return id === '' || offer.some((each) => each.id === id) ? undefined : UNLISTED;
}

const UNLISTED = 'T3 doesn’t list this ID now. It saves as typed.';

function ModelField({
  part,
  label,
  draft,
  faults,
  offer,
  onEdit,
}: StepFormProps & { part: 'judge_model' | 'reviewer_model'; label: string }) {
  const place: WorkflowPlace = { part, step: 'review' };
  const value = draft.fields[part];
  return (
    <FormField
      label={label}
      optional
      error={faultAt(faults, place)}
      help={modelHelp(offer, value.trim())}
      action={
        value.trim() !== '' && (
          <ClearAction
            label="Clear"
            name={`Clear ${lowerFirst(label)}`}
            onClear={() => {
              onEdit(place, null);
            }}
          />
        )
      }
    >
      <FormSuggestInput
        value={value}
        onValueChange={(next) => {
          onEdit(place, next);
        }}
        suggestions={
          typeof offer === 'string'
            ? undefined
            : offer.map(({ id, providers }) => ({ detail: providers.join(', '), value: id }))
        }
        showLabel="Show models T3 lists"
        emptyText={UNLISTED}
      />
    </FormField>
  );
}

function MergeField({
  part,
  label,
  draft,
  onEdit,
}: StepFormProps & {
  part: 'group_merge_method' | 'merge_owner' | 'task_merge_method';
  label: string;
}) {
  const place: WorkflowPlace = { part, step: 'deliver' };
  const value: string | null = draft.fields[part];
  const values: readonly string[] =
    part === 'merge_owner' ? MERGE_OWNER_VALUES : MERGE_METHOD_VALUES;
  return (
    <FormField
      label={label}
      choice
      action={
        value !== null && (
          <ClearAction
            label="Use default"
            name={`Use the default for ${lowerFirst(label)}`}
            onClear={() => {
              onEdit(place, null);
            }}
          />
        )
      }
    >
      <Select
        value={value}
        onValueChange={(next) => {
          onEdit(place, next);
        }}
      >
        <SelectTrigger>
          {value === null ? (
            <span className="text-ink-dim">{mergeWord(part, null)}, by default</span>
          ) : (
            mergeWord(part, value)
          )}
        </SelectTrigger>
        <SelectContent label={label}>
          {values.map((each) => (
            <SelectItem key={each} value={each} label={mergeWord(part, each)}>
              {mergeWord(part, each)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
}
