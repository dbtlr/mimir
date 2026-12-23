import type { GuidanceRuleKind } from '@mimir/contract';
import { useQueries } from '@tanstack/react-query';

import { guidanceRuleQuery, guidanceVersionQuery } from '../api/guidance-queries';
import type { EngineChange, EngineDraft, EngineRuleVersion } from '../api/guidance-queries';

/** One rule of a change: its draft, beside the wording the draft started from. */
export type ChangeRule = {
  draft: EngineDraft;
  /** The proposed title, else the one in force; the rule's id until that is read. */
  title: string;
  /** Undefined until the rule is read. */
  kind: GuidanceRuleKind | undefined;
  /**
   * The settled version the draft started from, by its number, so a closed
   * change still reads against the wording it was ruled against. Null for a
   * new rule, which has none, and undefined until it is read.
   */
  base: EngineRuleVersion | null | undefined;
};

/** A change's rules in the order they joined, each with what it changes, and the reads they came from. */
export function useChangeRules(change: Pick<EngineChange, 'drafts'>) {
  const reads = useQueries({
    queries: change.drafts.map(({ base_version: version, rule }) =>
      version === null ? guidanceRuleQuery(rule) : guidanceVersionQuery(rule, version),
    ),
  });
  const rules = change.drafts.map((draft, index): ChangeRule => {
    const read = reads[index]?.data;
    const base = draft.base_version === null ? null : read?.version;
    return { base, draft, kind: read?.kind, title: draft.title ?? base?.title ?? draft.rule };
  });
  return { reads, rules };
}
