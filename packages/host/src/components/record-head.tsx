import type { EngineTree } from '@mimir/contract';
import type { ReactNode, Ref } from 'react';

import { ancestorsOf } from '../lib/ancestry';
import { nodeLink } from '../lib/record-url';
import { ActionMenu } from './patterns/action-menu';
import type { ActionMenuAction, ActionMenuEntry } from './patterns/action-menu';
import type { TrailStep } from './patterns/record-header';
import { ActionButton } from './ui/action-button';
import { IconButton } from './ui/icon-button';
import { MoreIcon } from './ui/icons';

/*
 * What every record page hands the record header: its
 * trail, its type in words, and More.
 */

/** A record's type as its header's status line names it. */
export const RECORD_TYPE_LABEL = {
  initiative: 'Initiative',
  phase: 'Phase',
  project: 'Project',
  task: 'Task',
} as const;

/**
 * The trail above a work node: its project, then each container down to its
 * parent. Only the project while the tree has not arrived or cannot place the node.
 */
export function recordTrail(
  projectKey: string,
  tree: EngineTree | undefined,
  nodeId: string,
): TrailStep[] {
  const project: TrailStep = {
    label: tree?.title ?? projectKey,
    to: { params: { key: projectKey }, to: '/p/$key' },
  };
  const above = tree === undefined ? [] : (ancestorsOf(tree, nodeId) ?? []);
  return [project, ...above.map((node) => ({ label: node.title, to: nodeLink(node.id) }))];
}

/**
 * More's entries from its groups, in order, with a separator between two
 * groups and none around an empty one.
 */
export function moreEntries(groups: readonly (readonly ActionMenuAction[])[]): ActionMenuEntry[] {
  const entries: ActionMenuEntry[] = [];
  for (const group of groups.filter((each) => each.length > 0)) {
    if (entries.length > 0) {
      entries.push({ key: `separator-${String(entries.length)}`, kind: 'separator' });
    }
    entries.push(...group);
  }
  return entries;
}

/**
 * A record's More: every action but its main one, as a menu from md and a sheet
 * below it. Its trigger is the ⋯ icon button on the page surface's outline,
 * named for the record (MMR-812). `labelled` is the desktop inspector's: the
 * ellipsis and the word More on the form outline. `quiet` is a list row's: the
 * icon with no edge, so a list of them doesn't outweigh its records.
 */
export function RecordMore({
  title,
  recordId,
  entries,
  idLine,
  triggerRef,
  finalFocus,
  labelled = false,
  quiet = false,
}: {
  title: string;
  recordId: string;
  entries: ActionMenuEntry[];
  /** The line under the sheet's title. The default is the record's ID. */
  idLine?: ReactNode;
  /** The More button, for a dialog that one of its rows opens to hand focus back to. */
  triggerRef?: Ref<HTMLButtonElement>;
  /** Where focus goes once More leaves with its record, as an inspector's does; More itself by default. */
  finalFocus?: () => HTMLElement | null;
  labelled?: boolean;
  quiet?: boolean;
}) {
  if (entries.length === 0) {
    return null;
  }
  const name = `More actions for ${recordId}`;
  return (
    <ActionMenu
      title={title}
      description={idLine ?? <span className="font-mono">{recordId}</span>}
      entries={entries}
      {...(finalFocus === undefined ? {} : { finalFocus })}
      trigger={
        labelled ? (
          <ActionButton ref={triggerRef} size="panel" variant="formOutline" aria-label={name}>
            <MoreIcon className="size-[18px] shrink-0" />
            More
          </ActionButton>
        ) : (
          <IconButton ref={triggerRef} variant={quiet ? 'ghost' : 'pageOutline'} aria-label={name}>
            <MoreIcon className="size-5 md:size-[18px]" />
          </IconButton>
        )
      }
    />
  );
}

/** A project's ID line, as its edit sheet and its More sheet read it: "Project key MMR". */
export function ProjectKeyLine({ projectKey }: { projectKey: string }) {
  return (
    <>
      Project key <span className="ml-1 font-mono">{projectKey}</span>
    </>
  );
}
