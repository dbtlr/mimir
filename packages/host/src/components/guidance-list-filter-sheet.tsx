import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type { GuidanceRuleKind } from '@mimir/contract';
import { useState } from 'react';

import type { EngineRuleRow } from '../api/guidance-queries';
import { RULE_KIND_WORD, guidanceKinds } from '../lib/guidance-list';
import type { GuidanceListSearch } from '../lib/guidance-list';
import { rulesInView } from './guidance-rule-words';
import { FilterPills, FilterSheet } from './patterns/filter-sheet';
import type { FinalFocus } from './patterns/opener';

type Draft = { kinds: GuidanceRuleKind[]; tag: string | undefined };

const CLEARED: Draft = { kinds: [], tag: undefined };
const draftOf = ({ kind, tag }: GuidanceListSearch): Draft => ({ kinds: guidanceKinds(kind), tag });

/** The tags the sheet offers before "N more", as the Tasks list's does. */
const TAG_LIMIT = 8;

const KIND_OPTIONS = GUIDANCE_RULE_KIND_VALUES.map((value) => ({
  label: RULE_KIND_WORD[value],
  value,
}));

const searchOf = ({ kinds, tag }: Draft, search: GuidanceListSearch): GuidanceListSearch => ({
  ...(search.q === undefined ? {} : { q: search.q }),
  ...(kinds.length === 0 ? {} : { kind: kinds.join(',') }),
  ...(tag === undefined ? {} : { tag }),
});

/**
 * The Guidance list's Filter sheet: Kind (any of them) and Tag (one, once a
 * rule in force carries one). Nothing applies until "Show N rules", which
 * counts from the rules the list already holds.
 */
export function GuidanceFilterSheet({
  open,
  onClose,
  rules,
  found,
  search,
  onApply,
  finalFocus,
}: {
  open: boolean;
  onClose: () => void;
  /** The project's every rule; undefined until they load. */
  rules: readonly EngineRuleRow[] | undefined;
  /** What the search in force found, or undefined with none. */
  found: ReadonlySet<string> | undefined;
  search: GuidanceListSearch;
  onApply: (next: GuidanceListSearch) => void;
  finalFocus: FinalFocus;
}) {
  const [draft, setDraft] = useState(() => draftOf(search));
  // Each opening starts from what is applied (adjusted while rendering, React's pattern for state from props).
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setDraft(draftOf(search));
    }
  }
  const next = searchOf(draft, search);
  const total = rules && rulesInView(rules, next, found).length;
  const inForce = (rules ?? []).filter((rule) => rule.state === 'in_force');
  const tags = [
    ...new Set([
      ...inForce.flatMap((rule) => rule.tags),
      ...(search.tag === undefined ? [] : [search.tag]),
    ]),
  ].toSorted();
  return (
    <FilterSheet
      open={open}
      onClose={onClose}
      title="Filter rules"
      finalFocus={finalFocus}
      commitLabel={
        total === undefined
          ? 'Show rules'
          : `Show ${String(total)} ${total === 1 ? 'rule' : 'rules'}`
      }
      onCommit={() => {
        onApply(next);
      }}
      onClear={() => {
        setDraft(CLEARED);
      }}
    >
      <FilterPills
        label="Kind"
        kind="checkbox"
        options={KIND_OPTIONS}
        value={draft.kinds}
        onChange={(kinds) => {
          setDraft((current) => ({ ...current, kinds }));
        }}
      />
      {tags.length > 0 && (
        <FilterPills
          label="Tag"
          kind="radio"
          // "Any" is the group's own way back, since a radio group cannot be cleared.
          options={[
            { label: 'Any', value: '' },
            ...tags.map((tag) => ({ label: tag, value: tag })),
          ]}
          value={[draft.tag ?? '']}
          limit={TAG_LIMIT + 1}
          onChange={([tag]) => {
            setDraft((current) => ({ ...current, tag: tag === '' ? undefined : tag }));
          }}
        />
      )}
    </FilterSheet>
  );
}
