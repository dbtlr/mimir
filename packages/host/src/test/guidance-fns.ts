import { MimirError } from '@mimir/contract';

import {
  getGuidanceChange,
  getGuidanceRule,
  guidanceChanges,
  guidanceRules,
  guidanceSearch,
} from '../api/fns/guidance';
import type { EngineChange, EngineRule } from '../api/guidance-queries';

const found = <T extends { id: string }>(records: readonly T[], id: string): T => {
  const record = records.find((each) => each.id === id);
  if (record === undefined) {
    throw new MimirError('not_found', `${id} doesn't exist`);
  }
  return record;
};

/*
 * Guidance's reads served from one world. A test file mocks the module first,
 * `vi.mock('../api/fns/guidance')`, then calls `serveGuidance`; the project's
 * lists come from the same records. Writes stay bare mocks, for the test that
 * makes one to answer.
 */
export function serveGuidance({
  changes = [],
  rules = [],
}: { changes?: EngineChange[]; rules?: EngineRule[] } = {}): void {
  vi.mocked(getGuidanceChange).mockImplementation(async ({ data }) => found(changes, data.id));
  vi.mocked(getGuidanceRule).mockImplementation(async ({ data }) => found(rules, data.id));
  vi.mocked(guidanceChanges).mockImplementation(async ({ data }) =>
    changes
      .filter(
        (each) =>
          each.project_key === data.project &&
          (data.lifecycle === 'all' || each.lifecycle === (data.lifecycle ?? 'open')),
      )
      .map(({ created_at, drafts, id, lifecycle, revision, state, title, updated_at }) => ({
        created_at,
        id,
        lifecycle,
        revision,
        rules: drafts.map((draft) => draft.rule),
        state,
        title,
        updated_at,
      })),
  );
  vi.mocked(guidanceRules).mockImplementation(async ({ data }) => ({
    guidance_number: 1,
    rules: rules
      .filter(
        (each) =>
          each.project_key === data.project &&
          (data.replaces === undefined || each.version?.replaces === data.replaces) &&
          (data.state === 'all' || each.state === (data.state ?? 'in_force')),
      )
      .map(({ current_version, held_by, id, kind, state, tags, version, draft }) => ({
        applies_to: version?.applies_to ?? draft?.applies_to ?? '',
        current_version,
        held_by,
        id,
        kind,
        settled_at: version?.settled_at ?? null,
        state,
        tags,
        title: version?.title ?? draft?.title ?? id,
      })),
  }));
  vi.mocked(guidanceSearch).mockImplementation(async ({ data }) => {
    const hits = rules.flatMap(({ current_version, id, kind, project_key, state, version }) =>
      project_key === data.project &&
      state === 'in_force' &&
      version !== null &&
      `${version.title} ${version.wording}`.toLowerCase().includes(data.query.toLowerCase())
        ? [
            {
              applies_to: version.applies_to,
              change: version.change_id,
              current_version,
              kind,
              match: 'text' as const,
              rule: id,
              status: 'in_force' as const,
              title: version.title,
              version: version.version,
            },
          ]
        : [],
    );
    return { guidance_number: 1, hits, rules_in_force: rules.length, total: hits.length };
  });
}
