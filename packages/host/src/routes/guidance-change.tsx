import { useQuery } from '@tanstack/react-query';

import { isNotFound } from '../api/errors';
import { guidanceChangeQuery } from '../api/guidance-queries';
import { OfflineBanner } from '../components/offline-banner';
import { RecordHeader } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { StateBadge } from '../components/ui/status-badge';
import { RecordColumn } from '../components/work-page';
import { connectivity } from '../lib/connectivity';
import { changeStanding, changeWord } from '../lib/guidance-change';
import { changeIdOf } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import { useMarkOpened } from '../lib/use-mark-opened';
import { changeRoute } from '../router';
import { NotFoundPage } from './not-found';

/** `/p/KEY/c1`: one guidance change. An address off the grammar is not found without a lookup. */
export function GuidanceChangePage() {
  const { key, seq } = changeRoute.useParams();
  const id = changeIdOf(key, seq);
  return id === undefined ? (
    <NotFoundPage projectKey={key.toUpperCase()}>
      No record at /p/{key}/c{seq}.
    </NotFoundPage>
  ) : (
    <ChangeRecord key={id} id={id} />
  );
}

function ChangeRecord({ id }: { id: string }) {
  const change = useQuery(guidanceChangeQuery(id));
  const conn = connectivity([change]);
  // A change waits on a ruling, which gives no words of its own.
  useMarkOpened(change.data === undefined ? undefined : { says: { reason: null }, subject: id }, [
    change,
  ]);
  if (isNotFound(change.error)) {
    return <NotFoundPage projectKey={id.split('-')[0] ?? id}>No record {id}.</NotFoundPage>;
  }
  return (
    <>
      <OfflineBanner {...conn} />
      {change.data === undefined ? (
        <RecordPending unreachable={change.isError} />
      ) : (
        <RecordColumn offline={conn.offline}>
          <RecordHeader
            title={change.data.title}
            status={
              <StateBadge
                mark={STATE_MARKS.change[changeStanding(change.data)]}
                label={changeWord(change.data)}
              />
            }
            type="Change"
            recordId={id}
            summary={change.data.reason}
          />
        </RecordColumn>
      )}
    </>
  );
}
