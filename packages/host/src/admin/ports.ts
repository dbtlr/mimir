/**
 * What `mimir-host` commands act through: the host's credential stores, its
 * record-health facet, its transfer document, its inbox kind
 * settings, and a brief run. Host administration stays
 * off the Engine, so none of these is an Engine method; `app.ts`
 * opens the host's store once and hands commands only these.
 */
import type { StoreTransfer } from '@mimir/cli/src/machine';
import type { AccessGrantStore, DoctorFacet, KindSettingStore, TokenStore } from '@mimir/core';

import type { CancelRunResult, StartBriefRunResult } from '../server/agent-runner';

/** A brief run's start; a started run can be cancelled through the runner that holds it. */
export type AdminBriefRun =
  | (Extract<StartBriefRunResult, { started: true }> & { cancel: () => Promise<CancelRunResult> })
  | Extract<StartBriefRunResult, { started: false }>;

export type AdminPorts = {
  /** Pairing requests and device tokens, from the store opened on first ask. */
  tokens: () => Promise<TokenStore>;
  /** Remote clients' access grants, from the same store. */
  accessGrants: () => Promise<AccessGrantStore>;
  /** The host's inbox kind settings, from the same store. */
  kindSettings: () => Promise<KindSettingStore>;
  /** The record-health facet the console reads, narrowed to `scope` when given. */
  doctor: (scope: string | undefined) => Promise<DoctorFacet>;
  /** The host store's transfer document. */
  transfer: StoreTransfer;
  /** The current instant, which ages are read from. */
  now: () => Date;
  /** Start one project's brief run with this process's agent runner. */
  briefRun: (project: string) => Promise<AdminBriefRun>;
};
