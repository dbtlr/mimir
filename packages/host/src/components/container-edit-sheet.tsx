import type { EngineNode, EngineTree } from '@mimir/contract';

import { useMoveNode, useTag, useUntag, useUpdateNode } from '../api/node-mutations';
import {
  CONTAINER_EDIT,
  containerDraft,
  containerSaveWaits,
  containerSummaryError,
} from '../lib/container-edit';
import type { ContainerWrite } from '../lib/container-edit';
import { homeOptions } from '../lib/parent-options';
import { useRecordEdit } from '../lib/use-record-edit';
import {
  FormField,
  FormGroup,
  FormRecordPicker,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import type { PickerRecord } from './patterns/record-picker';
import { DescriptionField, SummaryField, TagsField, TitleField } from './record-edit-fields';
import { SegmentedControl } from './ui/segmented-control';
import type { SegmentedOption } from './ui/segmented-control';

/*
 * An initiative's or phase's edit sheet (ADR 0019, MMR-793 refinement): Edit
 * in its More opens one Form sheet in the task sheet's layout. The content
 * fields come first, then Planning (Completion, and a phase's Target and
 * Parent) and Links (tags). Its Save is the task sheet's (useRecordEdit).
 */

const COMPLETION_OPTIONS: readonly SegmentedOption<'finishes' | 'open'>[] = [
  { label: 'Finishes', value: 'finishes' },
  { label: 'Open-ended', value: 'open' },
];

/** A phase's legal parents for the Record picker: its project's initiatives. */
function initiativeRecords(tree: EngineTree | undefined): PickerRecord[] {
  return tree === undefined
    ? []
    : homeOptions('phase', tree).map((option) => ({ id: option.id, title: option.label }));
}

export type ContainerEditSheetProps = {
  /** The initiative or phase. */
  node: EngineNode;
  /** The project's tree, for a phase's Parent picker. */
  tree: EngineTree | undefined;
  open: boolean;
  onClose: () => void;
  finalFocus?: FinalFocus;
};

export function ContainerEditSheet(props: ContainerEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <ContainerEditForm key={`${props.node.id}:${String(opening)}`} {...props} />;
}

function ContainerEditForm({ node, tree, open, onClose, finalFocus }: ContainerEditSheetProps) {
  const phase = node.type === 'phase';
  // The sheet reports each failure on its field and in its footer, so its writes raise no toast.
  const quiet = { silent: true };
  const update = useUpdateNode(node.id, quiet);
  const tag = useTag(node.id, quiet);
  const untag = useUntag(node.id, quiet);
  const move = useMoveNode(node.id, quiet);
  const { draft, change, error, sheet } = useRecordEdit({
    initial: () => containerDraft(node),
    model: CONTAINER_EDIT,
    send,
  });

  function send(write: ContainerWrite): Promise<unknown> {
    switch (write.kind) {
      case 'content': {
        return update.mutateAsync(write.fields);
      }
      case 'tag': {
        return tag.mutateAsync(write.name);
      }
      case 'untag': {
        return untag.mutateAsync(write.name);
      }
      case 'move': {
        return move.mutateAsync(write.to);
      }
      default: {
        const exhaustive: never = write;
        return exhaustive;
      }
    }
  }

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title={phase ? 'Edit phase' : 'Edit initiative'}
      context={
        <>
          <span className="font-mono">{node.id}</span> {node.title}
        </>
      }
      commitLabel="Save"
      commitDisabled={containerSaveWaits(draft)}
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
        error={containerSummaryError(draft) ?? error('summary')}
      />
      <DescriptionField
        value={draft.description}
        onChange={(description) => {
          change({ description });
        }}
        error={error('description')}
      />
      <FormGroup title="Planning">
        <FormField
          label="Completion"
          choice
          help="Finishes rolls up to done with its last task. Open-ended stays open and keeps taking work."
          error={error('openEnded')}
        >
          <SegmentedControl
            size="field"
            fit
            ariaLabel="Completion"
            options={COMPLETION_OPTIONS}
            value={draft.openEnded ? 'open' : 'finishes'}
            onChange={(value) => {
              change({ openEnded: value === 'open' });
            }}
          />
        </FormField>
        {phase && (
          <>
            <FormField label="Target" optional error={error('target')}>
              <FormTextInput
                value={draft.target}
                onChange={(event) => {
                  change({ target: event.target.value });
                }}
              />
            </FormField>
            <FormRecordPicker
              label="Parent"
              records={initiativeRecords(tree)}
              value={draft.parent}
              onValueChange={(parent) => {
                change({ parent });
              }}
              placeholder="Choose an initiative…"
              searchLabel="Find an initiative"
              emptyText="No initiatives match."
              error={error('parent')}
            />
          </>
        )}
      </FormGroup>
      <FormGroup title="Links">
        <TagsField
          value={draft.tags}
          onChange={(tags) => {
            change({ tags });
          }}
          error={error('tags')}
        />
      </FormGroup>
    </FormSheet>
  );
}
