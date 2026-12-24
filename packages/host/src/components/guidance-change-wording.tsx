import type { GuidanceSnapshot } from '@mimir/contract';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import type { EngineChange, EngineRule, EngineRuleVersion } from '../api/guidance-queries';
import { cn } from '../lib/cn';
import { fieldChanges } from '../lib/guidance-review';
import { ruleLink } from '../lib/record-url';
import type { ChangeRule } from '../lib/use-change-rules';
import { wordingChange } from '../lib/wording-marks';
import { MetaDot, TextButton } from './guidance-change-parts';
import { MarkKey, MarkedWording } from './marked-wording';
import { cardVariants } from './ui/card';
import { Skeleton } from './ui/skeleton';

/*
 * What a change does to each of its rules. A reworded rule is a pair, the
 * wording in force before the proposed one, side by side from 768 and stacked
 * below it; a rule the change adds or retires has nothing to compare, so it is
 * one full-width card headed by what approving does. A closed change says what
 * became of each side.
 */

type Lifecycle = EngineChange['lifecycle'];

/** Whether the version a draft started from is still the one agents work from. */
const stillInForce = (rule: EngineRule | undefined, base: EngineRuleVersion): boolean =>
  rule !== undefined && rule.state === 'in_force' && rule.current_version === base.version;

/** The head of the wording a draft started from. */
function baseHead(lifecycle: Lifecycle, base: EngineRuleVersion, current: boolean): string {
  const version = `v${String(base.version)}`;
  if (lifecycle === 'open') {
    return `In force, ${version}`;
  }
  if (lifecycle === 'approved') {
    return `Replaced, ${version}`;
  }
  return current ? `Still in force, ${version}` : `In force then, ${version}`;
}

/** The head of what a draft proposed, or of what it became. */
function proposedHead(lifecycle: Lifecycle, version: number): string {
  if (lifecycle === 'open') {
    return `Proposed, v${String(version)}`;
  }
  return lifecycle === 'approved' ? `Approved as v${String(version)}` : 'Proposed, never in force';
}

const ADDED_HEAD: Record<Lifecycle, string> = {
  approved: 'New rule. Approved as v1',
  declined: 'Proposed, never in force',
  open: 'New rule. Approving puts it in force',
  withdrawn: 'Proposed, never in force',
};

function retiredHead(lifecycle: Lifecycle, base: EngineRuleVersion, current: boolean): string {
  if (lifecycle === 'open') {
    return `In force, v${String(base.version)}. Approving retires it`;
  }
  return lifecycle === 'approved'
    ? `Retired at v${String(base.version)}`
    : baseHead(lifecycle, base, current);
}

/** One side of a pair, or the one card of a rule with nothing to compare. */
function WordingCard({
  head,
  wide = false,
  children,
}: {
  head: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn(cardVariants(), 'min-w-0 px-4 pt-3 pb-4')}>
      <h3 className="mb-2 text-meta leading-5 font-semibold text-ink-dim">{head}</h3>
      <div className={cn('min-w-0 wrap-anywhere', wide && 'max-w-[70ch]')}>{children}</div>
    </div>
  );
}

/** A field beside the wording, under the wording's card text. */
export function FieldText({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="text-meta leading-5 font-semibold text-ink-dim">{label}</p>
      {children}
    </div>
  );
}

const NO_TEXT = <p className="text-body text-ink-dim">None</p>;

/** A reworded rule: both wordings, and each other field the draft changes, marked against each other. */
function RewordedRule({
  rule: { base, draft },
  lifecycle,
  current,
  checked,
  whole,
}: {
  rule: ChangeRule & { base: EngineRuleVersion };
  lifecycle: Lifecycle;
  current: boolean;
  /** The wording the last check read, when the draft has moved since. */
  checked: string | undefined;
  whole: boolean;
}) {
  const after = draft.wording ?? '';
  const { added, removed } = wordingChange(base.wording, after);
  const reworded = added > 0 || removed > 0;
  const cut = !whole && reworded;
  const fields = fieldChanges(draft, base);
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
      <WordingCard head={baseHead(lifecycle, base, current)}>
        <MarkedWording against={after} show="removed" cut={cut}>
          {base.wording}
        </MarkedWording>
        {fields.map(({ after: next, before, field, label }) => (
          <FieldText key={field} label={label}>
            {before === '' ? (
              NO_TEXT
            ) : (
              <MarkedWording against={next} show="removed">
                {before}
              </MarkedWording>
            )}
          </FieldText>
        ))}
      </WordingCard>
      <WordingCard head={proposedHead(lifecycle, base.version + 1)}>
        {!reworded && after !== base.wording && (
          <p className="mb-2 text-meta leading-5 text-ink-dim">
            Only its layout changed. The words are the same.
          </p>
        )}
        {after === base.wording && !whole ? (
          <p className="text-body text-ink">The wording stays the same.</p>
        ) : (
          <MarkedWording against={base.wording} checked={checked} show="added" cut={cut}>
            {after}
          </MarkedWording>
        )}
        {fields.map(({ after: next, before, field, label }) => (
          <FieldText key={field} label={label}>
            {next === '' ? (
              NO_TEXT
            ) : (
              <MarkedWording against={before} show="added">
                {next}
              </MarkedWording>
            )}
          </FieldText>
        ))}
      </WordingCard>
    </div>
  );
}

/** The one card of a rule the change adds: its whole text, since none of it has been read before. */
function AddedRule({
  rule: { draft },
  lifecycle,
  checked,
}: {
  rule: ChangeRule;
  lifecycle: Lifecycle;
  checked: string | undefined;
}) {
  const wording = draft.wording ?? '';
  return (
    <WordingCard head={ADDED_HEAD[lifecycle]} wide>
      {/* Nothing is in force to mark against, so only words a check has not read are marked. */}
      <MarkedWording against={checked ?? wording} checked={checked} show="added">
        {wording}
      </MarkedWording>
      <FieldText label="Why it exists">
        <p className="text-body text-pretty text-ink">{draft.why}</p>
      </FieldText>
      {draft.replaces !== null && (
        <p className="mt-3 text-meta leading-5 text-ink-dim">
          It takes over from <span className="font-mono">{draft.replaces}</span>.
        </p>
      )}
    </WordingCard>
  );
}

/** Whether what the change does to its rules happens, or still can. */
const takesEffect = (lifecycle: Lifecycle) => lifecycle === 'open' || lifecycle === 'approved';

/** The one card of a rule the change retires: struck through while that is what happens to it. */
function RetiredRule({
  base,
  lifecycle,
  current,
}: {
  base: EngineRuleVersion;
  lifecycle: Lifecycle;
  current: boolean;
}) {
  const goes = takesEffect(lifecycle);
  return (
    <WordingCard head={retiredHead(lifecycle, base, current)} wide>
      <MarkedWording against={goes ? '' : base.wording} show="removed">
        {base.wording}
      </MarkedWording>
      {goes && (
        <p className="mt-3 text-meta leading-5 text-ink-dim">
          {lifecycle === 'open'
            ? 'Agents would stop reading it. It stays in history.'
            : 'Agents no longer read it. It stays in history.'}
        </p>
      )}
    </WordingCard>
  );
}

/** One rule of the change under its title, as a group a screen reader can name. */
function RuleSection({
  rule,
  read,
  lifecycle,
  checked,
  whole,
}: {
  rule: ChangeRule;
  read: EngineRule | undefined;
  lifecycle: Lifecycle;
  checked: string | undefined;
  whole: boolean;
}) {
  const id = useId();
  const { base, draft, title } = rule;
  let body: ReactNode;
  if (draft.action === 'add') {
    body = <AddedRule rule={rule} lifecycle={lifecycle} checked={checked} />;
  } else if (base === null || base === undefined) {
    body = <Skeleton className="h-24 w-full" />;
  } else {
    const current = stillInForce(read, base);
    body =
      draft.action === 'retire' ? (
        <RetiredRule base={base} lifecycle={lifecycle} current={current} />
      ) : (
        <RewordedRule
          rule={{ ...rule, base }}
          lifecycle={lifecycle}
          current={current}
          checked={checked}
          whole={whole}
        />
      );
  }
  return (
    <section aria-labelledby={id} className="mt-8 first:mt-0">
      <h2 id={id} className="text-base font-semibold text-pretty wrap-anywhere text-ink-bright">
        {title}
      </h2>
      <p className="mt-0.5 mb-3 text-meta leading-5 text-pretty text-ink-dim">
        <Link
          {...ruleLink(draft.rule)}
          className="relative rounded-sm font-mono outline-none after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent md:after:-inset-y-2.5"
        >
          {draft.rule}
        </Link>
        <MetaDot />
        {draft.applies_to ?? base?.applies_to ?? ''}
      </p>
      {body}
    </section>
  );
}

/** How a rule's texts part: other words, or the same words in another layout. Undefined for one that is not reworded. */
function rewordOf({ base, draft }: ChangeRule): 'words' | 'layout' | 'same' | undefined {
  if (draft.action !== 'reword') {
    return undefined;
  }
  if (base == null || draft.wording === null) {
    return 'words';
  }
  if (draft.wording === base.wording) {
    return 'same';
  }
  const { added, removed } = wordingChange(base.wording, draft.wording);
  return added + removed > 0 ? 'words' : 'layout';
}

/** Every rule of the change, the key to its marks, and the switch between what changed and all of it. */
export function ChangeWording({
  change,
  rules,
  reads,
  read,
}: {
  change: EngineChange;
  rules: readonly ChangeRule[];
  /** Each rule's read, in the rules' order. */
  reads: readonly (EngineRule | undefined)[];
  /** What the last check read, when the drafts have moved since. */
  read: GuidanceSnapshot | undefined;
}) {
  const [whole, setWhole] = useState(false);
  const reworded = rules.map(rewordOf);
  // A new layout shows both texts whole; only the others leave out what stays.
  const cuts = reworded.some((how) => how === 'words' || how === 'same');
  const compared = rules.some(
    ({ base, draft }, index) =>
      reworded[index] === 'words' ||
      (reworded[index] !== undefined && base != null && fieldChanges(draft, base).length > 0),
  );
  const struck =
    compared ||
    (takesEffect(change.lifecycle) && rules.some(({ draft }) => draft.action === 'retire'));
  const checkedOf = (rule: string) =>
    read?.drafts.find((draft) => draft.rule === rule)?.wording ?? undefined;
  const late = rules.some(({ draft }) => {
    const checked = checkedOf(draft.rule);
    return (
      checked !== undefined &&
      draft.wording !== null &&
      wordingChange(checked, draft.wording).added > 0
    );
  });
  return (
    <div className="mt-6">
      {(struck || late) && (
        <MarkKey
          className="mb-4"
          marks={[
            ...(compared ? (['added'] as const) : []),
            ...(struck ? (['removed'] as const) : []),
            ...(late ? (['late'] as const) : []),
          ]}
        />
      )}
      <div>
        {rules.map((rule, index) => (
          <RuleSection
            key={rule.draft.rule}
            rule={rule}
            read={reads[index]}
            lifecycle={change.lifecycle}
            checked={checkedOf(rule.draft.rule)}
            whole={whole}
          />
        ))}
      </div>
      {cuts && (
        <div className="mt-3 flex flex-col gap-2">
          {!whole && (
            <p className="text-meta leading-5 text-ink-dim">
              Text that stays the same is left out.
            </p>
          )}
          <TextButton onClick={() => setWhole((shown) => !shown)}>
            {whole ? 'Show only what changed' : 'Show all of it'}
          </TextButton>
        </div>
      )}
    </div>
  );
}
