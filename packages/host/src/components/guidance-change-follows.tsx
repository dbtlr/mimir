import { useQuery } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { useLinkFollowUps } from '../api/guidance-mutations';
import type { EngineChange } from '../api/guidance-queries';
import { searchQuery } from '../api/shell-queries';
import { followUpRow } from '../lib/follow-up';
import { useDebouncedValue } from '../lib/use-debounced-value';
import { HELD_REASON } from './guidance-change-parts';
import { FormMultiRecordPicker, FormSheet } from './patterns/form-sheet';
import { useLeaveFocus } from './patterns/leave-focus';
import { toast } from './patterns/notice';
import type { PickerRecord } from './patterns/record-picker';
import { RecordMore } from './record-head';
import { ActionButton } from './ui/action-button';
import { PlusIcon } from './ui/icons';
import { RelationRow } from './work-page';

/*
 * Work that follows: the tasks and seeds a change calls for, with their live
 * status. A link can be added or taken away in any state, and never asks for
 * a new check.
 */

type FollowUp = EngineChange['follow_ups'][number];

/** One linked record: the row that opens it, and More, which unlinks it. */
function FollowRow({
  row,
  held,
  heading,
  onUnlink,
}: {
  row: FollowUp;
  held: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  onUnlink: (row: FollowUp) => void;
}) {
  const item = useRef<HTMLLIElement>(null);
  useLeaveFocus(item, {
    finalFocus: () => heading.current,
  });
  return (
    <li ref={item} className="flex">
      <div className="min-w-0 flex-1">
        <RelationRow stacked {...followUpRow(row)} />
      </div>
      <div className="shrink-0 border-t border-line md:pt-1">
        <RecordMore
          quiet
          title={row.title}
          recordId={row.id}
          entries={[
            {
              disabled: held,
              key: 'unlink',
              kind: 'action',
              label: 'Unlink',
              onSelect: () => onUnlink(row),
            },
          ]}
        />
      </div>
    </li>
  );
}

const SEARCH_PAUSE_MS = 250;

/** The sheet that links tasks and seeds found by ID or words. */
function LinkSheet({
  change,
  open,
  onClose,
}: {
  change: EngineChange;
  open: boolean;
  onClose: () => void;
}) {
  const link = useLinkFollowUps();
  const [chosen, setChosen] = useState<PickerRecord[]>([]);
  const [query, setQuery] = useState('');
  const settled = useDebouncedValue(query.trim(), SEARCH_PAUSE_MS);
  const search = useQuery({
    ...searchQuery(settled, change.project_key),
    enabled: open && settled !== '',
  });
  const linked = new Set([...change.follow_ups, ...chosen].map(({ id }) => id));
  // A change links tasks of its own project, and seeds of any.
  const records = (search.data?.items ?? [])
    .filter(
      ({ id, kind, project }) =>
        !linked.has(id) && (kind === 'seed' || (kind === 'task' && project === change.project_key)),
    )
    .map(({ id, title }) => ({ id, title }));
  const waiting =
    query.trim() !== settled || (settled !== '' && search.isPending && !search.isPaused);
  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="Link a task or seed"
      context={
        <>
          <span className="font-mono">{change.id}</span> {change.title}
        </>
      }
      commitLabel="Link"
      commitDisabled={chosen.length === 0}
      note="Linking work never means a new check."
      onCommit={async () => {
        await link.mutateAsync({ follow_ups: chosen.map(({ id }) => id), id: change.id });
      }}
    >
      <FormMultiRecordPicker
        label="Tasks and seeds"
        help="Search by ID or title. A task has to be in this project."
        value={chosen}
        onValueChange={(next) => {
          setChosen(next);
          setQuery('');
        }}
        query={query}
        onQueryChange={setQuery}
        records={records}
        searching={waiting}
        emptyText={
          search.isError || search.isPaused
            ? 'The search didn’t answer.'
            : 'No tasks or seeds match.'
        }
      />
    </FormSheet>
  );
}

/** The Work that follows tab. */
export function ChangeFollows({
  change,
  held,
  heading,
}: {
  change: EngineChange;
  held: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const link = useLinkFollowUps();
  const [opening, setOpening] = useState(0);
  const [open, setOpen] = useState(false);
  const why = useId();
  const rows = change.follow_ups;
  const unlink = async (row: FollowUp) => {
    try {
      await link.mutateAsync({ id: change.id, unfollow_ups: [row.id] });
    } catch {
      // The write's own toast said why, and the row is still there.
      return;
    }
    toast.success(`Unlinked ${row.id}.`, {
      action: {
        label: 'Undo',
        onClick: () => link.mutate({ follow_ups: [row.id], id: change.id }),
      },
    });
  };
  return (
    <div className="flex flex-col items-start">
      <h2 ref={heading} tabIndex={-1} className="sr-only">
        Work that follows
      </h2>
      {rows.length === 0 ? (
        <p className="max-w-[70ch] text-body text-pretty text-ink">
          Nothing linked yet. Link the tasks and seeds that bring existing work into line with these
          rules.
        </p>
      ) : (
        <ul aria-label="Linked work" className="m-0 w-full list-none border-b border-line p-0">
          {rows.map((row) => (
            <FollowRow
              key={row.id}
              row={row}
              held={held || link.isPending}
              heading={heading}
              onUnlink={(each) => void unlink(each)}
            />
          ))}
        </ul>
      )}
      <ActionButton
        size="header"
        variant="pageOutline"
        className="mt-5"
        aria-disabled={held ? true : undefined}
        aria-describedby={held ? why : undefined}
        onClick={() => {
          if (!held) {
            setOpening((count) => count + 1);
            setOpen(true);
          }
        }}
      >
        <PlusIcon className="size-4 md:size-4" />
        Link a task or seed
      </ActionButton>
      {held && (
        <p id={why} className="mt-2 text-meta leading-5 text-pretty text-ink-dim">
          {HELD_REASON}
        </p>
      )}
      {opening > 0 && (
        <LinkSheet key={opening} change={change} open={open} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
