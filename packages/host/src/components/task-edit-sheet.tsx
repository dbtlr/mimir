import { PRIORITY_VALUES, SIZE_VALUES } from '@mimir/contract';
import type { EngineNode, EngineTree, Grooming, Priority, Size } from '@mimir/contract';

import { useGroom } from '../api/node-mutations';
import { nodeQuery } from '../api/node-queries';
import { GROOMING_META, GROOMING_ORDER } from '../lib/grooming';
import { parentOptions } from '../lib/parent-options';
import { capitalized } from '../lib/sentence-case';
import { asksQuestions, saveWaits, summaryError, TASK_EDIT, taskDraft } from '../lib/task-edit';
import type { EditWrite } from '../lib/task-edit';
import { useNodeWrites, useRecordEdit } from '../lib/use-record-edit';
import {
  FormField,
  FormGroup,
  FormRecordPicker,
  FormSheet,
  FormTextArea,
  FormTextInput,
} from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import type { PickerRecord } from './patterns/record-picker';
import { DescriptionField, SummaryField, TagsField, TitleField } from './record-edit-fields';
import { SegmentedControl } from './ui/segmented-control';
import type { SegmentedOption } from './ui/segmented-control';

/*
 * A task's edit sheet (ADR 0019, MMR-731): Edit in its More opens one Form
 * sheet holding everything editable about it. The content fields come first,
 * then Planning (size, priority, grooming while it is todo, and parent) and
 * Links (tags and the external ref). One Save sends only what changed, each
 * through its own write; a Save that partly fails keeps the sheet open on the
 * fields that did not save, and what did joins the snapshot.
 */

const NONE = 'none';

const SIZE_OPTIONS: readonly SegmentedOption<Size | typeof NONE>[] = [
  { label: 'None', value: NONE },
  ...SIZE_VALUES.map((size) => ({ label: capitalized(size), value: size })),
];

const PRIORITY_OPTIONS: readonly SegmentedOption<Priority | typeof NONE>[] = [
  { label: 'None', value: NONE },
  ...PRIORITY_VALUES.map((priority) => ({ label: priority, mono: true, value: priority })),
];

const GROOMING_OPTIONS: readonly SegmentedOption<Grooming>[] = GROOMING_ORDER.map((state) => ({
  label: capitalized(GROOMING_META[state].label),
  value: state,
}));

/** The task's legal parents for the Record picker: its initiatives, then their phases. */
function parentRecords(tree: EngineTree | undefined): PickerRecord[] {
  const options = tree === undefined ? [] : parentOptions(tree);
  const records = options.map((option) => ({
    group: option.type === 'initiative' ? 'Initiatives' : 'Phases',
    id: option.id,
    title: option.label,
  }));
  return [
    ...records.filter((record) => record.group === 'Initiatives'),
    ...records.filter((record) => record.group === 'Phases'),
  ];
}

export type TaskEditSheetProps = {
  node: EngineNode;
  /** The project's tree, for the Parent picker's initiatives and phases. */
  tree: EngineTree | undefined;
  open: boolean;
  onClose: () => void;
  finalFocus?: FinalFocus;
  /** The page's host read failed: Save holds on the draft until it recovers. */
  offline?: boolean;
};

export function TaskEditSheet(props: TaskEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <TaskEditForm key={`${props.node.id}:${String(opening)}`} {...props} />;
}

function TaskEditForm({ node, tree, open, onClose, finalFocus, offline }: TaskEditSheetProps) {
  const sendNode = useNodeWrites(node.id);
  // The sheet reports each failure on its field and in its footer, so its writes
  // raise no toast, and it reads the record back itself before it closes.
  const groom = useGroom(node.id, { readsBack: true, silent: true });
  const { draft, change, error, sheet } = useRecordEdit({
    initial: taskDraft,
    model: TASK_EDIT,
    record: nodeQuery(node.id).queryKey,
    saved: node,
    send: (write: EditWrite) =>
      write.kind === 'groom'
        ? groom.mutateAsync({ note: write.note, state: write.state })
        : sendNode(write),
  });

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="Edit task"
      context={
        <>
          <span className="font-mono">{node.id}</span> {node.title}
        </>
      }
      commitLabel="Save"
      commitDisabled={offline === true || saveWaits(draft)}
      finalFocus={finalFocus}
      {...sheet}
    >
      <TitleField
        value={draft.title}
        onChange={(title) => {
          change({ title });
        }}
        error={error('title')}
      />
      <SummaryField
        value={draft.summary}
        onChange={(summary) => {
          change({ summary });
        }}
        error={summaryError(draft) ?? error('summary')}
      />
      <DescriptionField
        value={draft.description}
        onChange={(description) => {
          change({ description });
        }}
        error={error('description')}
      />
      <FormGroup title="Planning">
        <FormField label="Size" choice error={error('size')}>
          <SegmentedControl
            size="field"
            fit
            ariaLabel="Size"
            options={SIZE_OPTIONS}
            value={draft.size ?? NONE}
            onChange={(value) => {
              change({ size: value === NONE ? null : value });
            }}
          />
        </FormField>
        <FormField label="Priority" choice error={error('priority')}>
          <SegmentedControl
            size="field"
            fit
            ariaLabel="Priority"
            options={PRIORITY_OPTIONS}
            value={draft.priority ?? NONE}
            onChange={(value) => {
              change({ priority: value === NONE ? null : value });
            }}
          />
        </FormField>
        {draft.grooming !== null && (
          <FormField label="Grooming" choice error={error('grooming')}>
            <SegmentedControl
              size="field"
              fit
              ariaLabel="Grooming"
              options={GROOMING_OPTIONS}
              value={draft.grooming}
              onChange={(value) => {
                change({ grooming: value, groomingPicked: true });
              }}
            />
          </FormField>
        )}
        {asksQuestions(draft) && (
          <FormField
            label="Open questions"
            help="Required for Needs answers. Saved as a note on the task."
          >
            <FormTextArea
              required
              value={draft.questions}
              onChange={(event) => {
                change({ questions: event.target.value });
              }}
            />
          </FormField>
        )}
        <FormRecordPicker
          label="Parent"
          records={parentRecords(tree)}
          value={draft.parent}
          onValueChange={(parent) => {
            change({ parent });
          }}
          placeholder="Choose a parent…"
          searchLabel="Find an initiative or phase"
          emptyText="No initiatives or phases match."
          error={error('parent')}
        />
      </FormGroup>
      <FormGroup title="Links">
        <TagsField
          value={draft.tags}
          onChange={(tags) => {
            change({ tags });
          }}
          error={error('tags')}
        />
        <FormField label="External ref" optional error={error('externalRef')}>
          <FormTextInput
            value={draft.externalRef}
            onChange={(event) => {
              change({ externalRef: event.target.value });
            }}
          />
        </FormField>
      </FormGroup>
    </FormSheet>
  );
}
