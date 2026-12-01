import type { EngineNode } from '@mimir/contract';

import { useTag, useUntag } from '../api/node-mutations';
import { useUpdateProject } from '../api/shell-mutations';
import { PROJECT_EDIT, projectDraft, projectSaveWaits } from '../lib/project-edit';
import type { ProjectWrite } from '../lib/project-edit';
import { useRecordEdit } from '../lib/use-record-edit';
import { FormField, FormGroup, FormSheet, FormTextInput } from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { DescriptionField, TagsField, TitleField } from './record-edit-fields';

/*
 * A project's edit sheet (ADR 0019, MMR-794 refinement): Edit in its More
 * opens one Form sheet in the task sheet's layout: Title (the project's name)
 * and Description, then Links (tags and the Git remote). Its Save is the task
 * sheet's (useRecordEdit). Archive project is its own row in More, not here.
 */

export type ProjectEditSheetProps = {
  project: EngineNode;
  open: boolean;
  onClose: () => void;
  finalFocus?: FinalFocus;
};

export function ProjectEditSheet(props: ProjectEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <ProjectEditForm key={`${props.project.id}:${String(opening)}`} {...props} />;
}

function ProjectEditForm({ project, open, onClose, finalFocus }: ProjectEditSheetProps) {
  // The sheet reports each failure on its field and in its footer, so its writes raise no toast.
  const quiet = { silent: true };
  const update = useUpdateProject(project.id, quiet);
  // A project key is a tag target, as a node id is.
  const tag = useTag(project.id, quiet);
  const untag = useUntag(project.id, quiet);
  const { draft, change, error, sheet } = useRecordEdit({
    initial: () => projectDraft(project),
    model: PROJECT_EDIT,
    send,
  });

  function send(write: ProjectWrite): Promise<unknown> {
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
      title="Edit project"
      context={
        <>
          Project key <span className="ml-1 font-mono">{project.id}</span>
        </>
      }
      commitLabel="Save"
      commitDisabled={projectSaveWaits(draft)}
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
      <DescriptionField
        value={draft.description}
        onChange={(description) => {
          change({ description });
        }}
        error={error('description')}
      />
      <FormGroup title="Links">
        <TagsField
          value={draft.tags}
          onChange={(tags) => {
            change({ tags });
          }}
          error={error('tags')}
        />
        <FormField
          label="Remote"
          optional
          help="The git remote agents read this project’s code from."
          error={error('remote')}
        >
          <FormTextInput
            value={draft.remote}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event) => {
              change({ remote: event.target.value });
            }}
          />
        </FormField>
      </FormGroup>
    </FormSheet>
  );
}
