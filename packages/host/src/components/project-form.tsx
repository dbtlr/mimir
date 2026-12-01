import { useState } from 'react';
import type { ReactNode } from 'react';

import { suggestKey } from '../lib/project-key';
import { FormField, FormSheet, FormTextArea, FormTextInput } from './patterns/form-sheet';

/** What creating a project sends. */
export type NewProjectValues = { key: string; name: string; description?: string };

export type ProjectFormProps = {
  open: boolean;
  onClose: () => void;
  /** Sends the new project; returns the call's promise, so the sheet holds while it runs. */
  onCreate: (values: NewProjectValues) => Promise<unknown>;
};

/**
 * The new-project form (MMR-230, MMR-743), in the Form sheet. Title is the
 * project's name; Key is a suggestion derived from Title until the operator
 * edits it, permanent once made since it names every ID. The server owns its
 * uniqueness, so a refusal toasts and the form stays. A project is edited in
 * its own edit sheet (MMR-794).
 */
export function ProjectForm({ open, onClose, onCreate }: ProjectFormProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [key, setKey] = useState('');
  // Once the operator touches Key it stops tracking Title; clearing it resumes.
  const [keyEdited, setKeyEdited] = useState(false);

  const trimmedTitle = title.trim();
  const trimmedKey = key.trim();

  const send = async () => {
    const trimmedDescription = description.trim();
    await onCreate({
      ...(trimmedDescription === '' ? {} : { description: trimmedDescription }),
      key: trimmedKey,
      name: trimmedTitle,
    });
  };

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="New project"
      note="Joins the project list in the sidebar."
      commitLabel="Create project"
      commitDisabled={trimmedTitle === '' || trimmedKey === ''}
      onCommit={send}
    >
      <FormField label="Title">
        <FormTextInput
          name="title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (!keyEdited) {
              setKey(suggestKey(event.target.value));
            }
          }}
        />
      </FormField>
      <FormField label="Key" help={<KeyHelp projectKey={trimmedKey} />}>
        <FormTextInput
          name="key"
          value={key}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setKeyEdited(event.target.value !== '');
            setKey(event.target.value);
          }}
          className="w-32 font-mono tracking-[0.02em]"
        />
      </FormField>
      <FormField label="Description" optional>
        <FormTextArea
          name="description"
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </FormField>
    </FormSheet>
  );
}

/**
 * Key's help: the one line that says the key is permanent. It quotes the IDs
 * the key will name, `KEY-1` until a key exists; the parenthetical never splits.
 */
function KeyHelp({ projectKey }: { projectKey: string }) {
  const k = projectKey === '' ? 'KEY' : projectKey;
  const id = (n: number): ReactNode => <span className="font-mono">{`${k}-${String(n)}`}</span>;
  return (
    <>
      Suggested from the title. It can’t change later: it names{' '}
      <span className="whitespace-nowrap">
        every ID ({id(1)}, {id(2)}, …).
      </span>
    </>
  );
}
