import { useQuery } from '@tanstack/react-query';

import { isNotFound } from '../api/errors';
import { guidanceRuleQuery } from '../api/guidance-queries';
import { OfflineBanner } from '../components/offline-banner';
import { RecordHeader } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { StateBadge } from '../components/ui/status-badge';
import { RecordColumn } from '../components/work-page';
import { connectivity } from '../lib/connectivity';
import { RULE_KIND_WORD, RULE_STATE_WORD } from '../lib/guidance-list';
import { ruleIdOf } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import { ruleRoute } from '../router';
import { NotFoundPage } from './not-found';

/** `/p/KEY/g7`: one guidance rule. An address off the grammar is not found without a lookup. */
export function GuidanceRulePage() {
  const { key, seq } = ruleRoute.useParams();
  const id = ruleIdOf(key, seq);
  return id === undefined ? (
    <NotFoundPage projectKey={key.toUpperCase()}>
      No record at /p/{key}/g{seq}.
    </NotFoundPage>
  ) : (
    <RuleRecord key={id} id={id} />
  );
}

function RuleRecord({ id }: { id: string }) {
  const rule = useQuery(guidanceRuleQuery(id));
  const conn = connectivity([rule]);
  if (isNotFound(rule.error)) {
    return <NotFoundPage projectKey={id.split('-')[0] ?? id}>No record {id}.</NotFoundPage>;
  }
  return (
    <>
      <OfflineBanner {...conn} />
      {rule.data === undefined ? (
        <RecordPending unreachable={rule.isError} />
      ) : (
        <RecordColumn offline={conn.offline}>
          <RecordHeader
            title={rule.data.version?.title ?? rule.data.draft?.title ?? id}
            status={
              <StateBadge
                mark={STATE_MARKS.rule[rule.data.state]}
                label={RULE_STATE_WORD[rule.data.state]}
              />
            }
            type={RULE_KIND_WORD[rule.data.kind]}
            recordId={id}
          />
        </RecordColumn>
      )}
    </>
  );
}
