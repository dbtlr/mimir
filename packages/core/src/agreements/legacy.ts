import { createHash } from 'node:crypto';

import type { TaskPickup } from '@mimir/contract';

import type { Node } from '../model';

/** The short Git blob ID used by grooming notes. It identifies text, never its author. */
function fingerprint(task: Pick<Node, 'title' | 'description'>) {
  const content = `${task.title}\n${task.description ?? ''}`;
  return createHash('sha1')
    .update(`blob ${String(Buffer.byteLength(content))}\0`)
    .update(content)
    .digest('hex')
    .slice(0, 12);
}

type Note = { content: string; created_at: string };

/** Only quote earlier text explicitly kept in a note. Never turn its words into permission. */
export function priorNote(
  notes: Note[],
  task: Pick<Node, 'title' | 'description'>,
): TaskPickup['legacy'] {
  const latest = notes.find(({ content }) => /^\s*(?:#+\s*|\*\*)?agreement\b/iu.test(content));
  if (!latest) {
    return null;
  }
  const note = latest.content;
  const stamp =
    /^\s*[-*]?\s*(?:text|fingerprint):\s*`?([a-f0-9]{12})`?\s*$/imu
      .exec(note)?.[1]
      ?.toLowerCase() ?? null;
  const title = /^[-*] (?:approved )?title:[ \t]*(.+)$/imu.exec(note)?.[1]?.trim() ?? null;
  const description =
    /^[-*] (?:approved )?description:[ \t]*(.+)$/imu.exec(note)?.[1]?.trim() ?? null;
  let matches = stamp === null ? null : stamp === fingerprint(task);
  // The grooming recipe used jq -j, which prints a missing description as
  // "null". Other writers used an empty string. Both are only evidence.
  if (stamp && !matches && task.description === null) {
    matches = stamp === fingerprint({ description: 'null', title: task.title });
  }
  const complete =
    title !== null &&
    description !== null &&
    (!stamp || fingerprint({ description, title }) === stamp);
  if (complete) {
    matches = title === task.title && description === task.description;
  }
  return {
    at: new Date(latest.created_at),
    description: complete ? description : null,
    fingerprint: stamp,
    matches,
    note,
    title: complete ? title : null,
  };
}
