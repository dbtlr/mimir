import type { Caller, WorkflowSettings } from '@mimir/contract';

/** One saved revision of a project's workflow settings. No code updates or deletes one. */
export type WorkflowRevision = { revision: number; saved_at: string; settings: WorkflowSettings };

export type WorkflowReadOptions = {
  /** A revision's number; the newest without it. */
  revision?: number;
  /** Add when each revision was saved. */
  history?: boolean;
};

/** A project's workflow settings as one snapshot holds them. */
export type StoredWorkflow = {
  /** Whether agents follow the settings on this host, whichever revision is shown. */
  enabled: boolean;
  generation: number;
  /** The newest revision's number; 0 when none was saved. */
  latest: number;
  /** The revision asked for; undefined when there is none of that number. */
  shown: WorkflowRevision | undefined;
  /** Newest first, only when it was asked for. */
  history?: Omit<WorkflowRevision, 'settings'>[];
};

/** What one save reads and writes, inside its transaction. */
export type WorkflowWriter = {
  read: (options?: WorkflowReadOptions) => Promise<StoredWorkflow>;
  insert: (revision: WorkflowRevision) => Promise<void>;
  activate: (enabled: boolean, generation: number) => Promise<void>;
};

/** The workflow settings slice: append-only revisions, numbered from 1 in each project. */
export type WorkflowStore = {
  /** Who this Store writes as. Only the console may save. */
  readonly caller: Caller | null;
  /** Undefined when the project is unknown or archived. */
  read: (project: string, options?: WorkflowReadOptions) => Promise<StoredWorkflow | undefined>;
  /** Run `fn` in one transaction that refuses an unknown or archived project first. */
  write: <T>(project: string, fn: (w: WorkflowWriter) => Promise<T>) => Promise<T>;
};
