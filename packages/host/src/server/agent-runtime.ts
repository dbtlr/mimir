import { randomUUID } from 'node:crypto';

import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Engine } from '@mimir/contract';
import type { RunStore } from '@mimir/core';

import { createAgentRunner } from './agent-runner';
import type { AgentRunner, RunQuery } from './agent-runner';
import { createAgentConnection } from './agent-settings';
import { syncClone } from './clones';
import type { HostConfig } from './config';

/** What a host process's agent runner is built from; a test replaces the SDK and the clone sync. */
export type HostAgentRunnerInput = {
  config: Pick<HostConfig, 'agent' | 'gitCredentials'>;
  engine: Engine;
  runs: RunStore;
  log: (line: string) => void;
  query?: RunQuery;
  syncClone?: typeof syncClone;
};

/**
 * The agent runner of one host process (ADR 0041): the serving host builds
 * one at boot, and `mimir-host brief run` builds its own. Each has its own
 * runner id, so the rows it admits are its own, and the runs table's one
 * running slot holds across both.
 */
export function hostAgentRunner(input: HostAgentRunnerInput): AgentRunner {
  return createAgentRunner({
    connection: createAgentConnection(),
    engine: input.engine,
    gitCredentials: input.config.gitCredentials,
    log: input.log,
    query: input.query ?? query,
    runnerId: randomUUID(),
    runs: input.runs,
    settings: input.config.agent,
    syncClone: input.syncClone ?? syncClone,
  });
}
