import { useState } from 'react';

import { ContentSheet, ContentSheetClose } from '../../src/components/patterns/content-sheet';
import {
  FormField,
  FormSheet,
  FormTextArea,
  FormTextInput,
} from '../../src/components/patterns/form-sheet';
import { ActionButton } from '../../src/components/ui/action-button';

/** A paragraph long enough that a few of them fill a sheet from 1280 x 900. */
const PARAGRAPH =
  'The access profile warnings are logged when a config is loaded for use, and again each time the management API reads or writes the config, so one change can print the same warning a dozen times. A parse entry point that does not log would keep the management path quiet.';

/** The shapes of content a right sheet is opened with (e2e/right-sheet-columns.test.ts). */
export type RightSheet = 'content-prose' | 'content-rows' | 'form-long';

/** Prose that runs from the title down to the footer. */
function ProseBody() {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: 5 }, (_, index) => (
        <p key={index} className="m-0 text-body text-ink">
          {PARAGRAPH}
        </p>
      ))}
      <p className="m-0 text-body text-ink">
        One change to the config prints one warning, wherever it was read from.
      </p>
    </div>
  );
}

/** Rows with a hairline between each, down to the footer, beside two footer actions. */
function RowsBody() {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {Array.from({ length: 13 }, (_, index) => (
        <li
          key={index}
          className="flex min-h-11 items-center justify-between border-b border-line py-2 text-body text-ink"
        >
          <span>{`Kind ${String(index + 1)}`}</span>
          <span className="text-ink-dim">On</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A right sheet from 768 up with content that reaches its footer: the Content
 * sheet with prose or with rows, or a Form sheet whose fields run to its
 * footer. It mounts closed and opens from Open the sheet, as the console's
 * sheets do, so it slides in. The task edit sheet (`?form=task-edit&closed`)
 * is the other Form sheet.
 */
export function RightSheetsPage({ sheet }: { sheet: RightSheet }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <main className="p-4">
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open the sheet
      </button>
      {sheet === 'form-long' ? (
        <FormSheet
          open={open}
          onClose={close}
          title="New task"
          commitLabel="Create task"
          onCommit={close}
        >
          <FormField label="Title">
            <FormTextInput defaultValue="Access profile log lines repeat on config reads" />
          </FormField>
          <FormField label="Description" optional>
            <FormTextArea rows={14} defaultValue={`${PARAGRAPH}\n\n${PARAGRAPH}\n\n${PARAGRAPH}`} />
          </FormField>
          <FormField label="Acceptance" optional>
            <FormTextArea rows={6} defaultValue={PARAGRAPH} />
          </FormField>
        </FormSheet>
      ) : (
        <ContentSheet
          open={open}
          onClose={close}
          title="Notifications on this browser"
          actions={
            sheet === 'content-rows' ? (
              <>
                <ActionButton variant="outline" className="min-h-11 px-4">
                  Turn all off
                </ActionButton>
                <ContentSheetClose>Done</ContentSheetClose>
              </>
            ) : undefined
          }
        >
          {sheet === 'content-prose' ? <ProseBody /> : <RowsBody />}
        </ContentSheet>
      )}
    </main>
  );
}
