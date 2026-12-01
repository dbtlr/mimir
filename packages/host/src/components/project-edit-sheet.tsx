import type { EngineNode } from '@mimir/contract';

import { projectQuery } from '../api/node-queries';
import { useUpdateProject } from '../api/shell-mutations';
import { PROJECT_EDIT, projectDraft, projectSaveWaits } from '../lib/project-edit';
import type { ProjectWrite } from '../lib/project-edit';
import { useNodeWrites, useRecordEdit } from '../lib/use-record-edit';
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
  /** The page's host read failed: Save holds on the draft until it recovers. */
  offline?: boolean;
};

export function ProjectEditSheet(props: ProjectEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <ProjectEditForm key={`${props.project.id}:${String(opening)}`} {...props} />;
}

function ProjectEditForm({ project, open, onClose, finalFocus, offline }: ProjectEditSheetProps) {
  // The sheet reports each failure on its field and in its footer, so its writes raise no toast.
  const update = useUpdateProject(project.id, { silent: true });
  // The project's content and remote updates are its own; its tag changes are a node's.
  const sendNode = useNodeWrites(project.id);
  const { draft, change, error, sheet } = useRecordEdit({
    initial: projectDraft,
    model: PROJECT_EDIT,
    record: projectQuery(project.id).queryKey,
    saved: project,
    send: (write: ProjectWrite) =>
      write.kind === 'content' ? update.mutateAsync(write.fields) : sendNode(write),
  });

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
      commitDisabled={offline === true || projectSaveWaits(draft)}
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
          help="A clone URL, or host/path such as github.com/owner/repo. Agents read the project’s code from it."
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
