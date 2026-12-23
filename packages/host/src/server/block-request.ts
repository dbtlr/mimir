import { MimirError } from '@mimir/contract';
import type { Engine } from '@mimir/contract';

/**
 * Refuse to clear a block the console did not show. An agent that clears its
 * block and blocks again asks something new, and the console learns of it only
 * on its next read, so the words in its box may answer the request before. A
 * task that is not blocked is left to the write's own refusal.
 */
export async function requireRequest(
  engine: Pick<Engine, 'getNode'>,
  id: string,
  request: string,
): Promise<void> {
  const { hold, holdReason } = await engine.getNode({ id });
  if (hold === 'blocked' && (holdReason?.trim() ?? '') !== request.trim()) {
    throw new MimirError('validation', `${id} now waits on something new, so nothing was sent.`);
  }
}
