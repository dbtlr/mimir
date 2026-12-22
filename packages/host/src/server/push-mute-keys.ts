import type { InboxKind } from '@mimir/contract';

import type { PushEventKind } from './push-states';

/**
 * The device switch each inbox kind follows. A device stores its mutes by push
 * kind, and two inbox kinds may share one switch.
 */
export const MUTE_KEY_OF: Readonly<Record<InboxKind, PushEventKind>> = {
  blocked: 'task_blocked',
  blocked_holding: 'task_blocked',
  brief: 'briefs',
  decisions: 'decisions',
  decisions_milestone: 'decisions',
  delivery_stopped: 'delivery_stopped',
  needs_answers: 'task_needs_answers',
};
