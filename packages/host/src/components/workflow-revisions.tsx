import type { WorkflowSettings } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { browserTimeZone } from '../api/queries';
import { workflowHistoryQuery, workflowRevisionQuery } from '../api/workflow-queries';
import { unread } from '../lib/connectivity';
import { dayName } from '../lib/day-folds';
import { placeName, valueAt } from '../lib/workflow-draft';
import { ContentSheet, ContentSheetItem } from './patterns/content-sheet';
import { Fact, Facts } from './patterns/facts';
import { ShowMoreButton } from './patterns/feed/show-more';
import type { FinalFocus } from './patterns/opener';
import { ActionButton } from './ui/action-button';
import { Skeleton } from './ui/skeleton';
import { PlaceValue } from './workflow-parts';
import { placeLabel, setPlaces, stepName } from './workflow-words';

/** How many revisions show before the rest are asked for: each reads its own settings. */
const PAGE = 5;

export type EarlierRevision = { revision: number; settings: WorkflowSettings };

/** Every saved revision but the newest, to read and to put in the draft. Nothing here saves. */
export function EarlierRevisions({
  project,
  open,
  onClose,
  onPick,
  finalFocus,
}: {
  project: string;
  open: boolean;
  onClose: () => void;
  onPick: (picked: EarlierRevision) => void;
  finalFocus: FinalFocus;
}) {
  const read = useQuery({ ...workflowHistoryQuery(project), enabled: open });
  const [shown, setShown] = useState(PAGE);
  const [newest, ...earlier] = read.data?.history ?? [];
  return (
    <ContentSheet
      open={open}
      onClose={onClose}
      title="Earlier revisions"
      finalFocus={finalFocus}
      reading={{
        context: newest && `Revision ${String(newest.revision)} is the saved one.`,
      }}
    >
      {read.data === undefined && <Unread failed={unread(read)} />}
      {earlier.slice(0, shown).map(({ revision, saved_at }) => (
        <Revision
          key={revision}
          project={project}
          revision={revision}
          savedAt={saved_at}
          onPick={onPick}
        />
      ))}
      {earlier.length > shown && (
        <div className="mt-6">
          <ShowMoreButton
            onClick={() => {
              setShown(shown + PAGE);
            }}
          >
            Show {Math.min(PAGE, earlier.length - shown)} more
          </ShowMoreButton>
        </div>
      )}
    </ContentSheet>
  );
}

function Unread({ failed }: { failed: boolean }) {
  return failed ? (
    <p className="m-0 text-meta text-state-red">Couldn’t load these settings.</p>
  ) : (
    <Skeleton className="h-10" />
  );
}

function Revision({
  project,
  revision,
  savedAt,
  onPick,
}: {
  project: string;
  revision: number;
  savedAt: Date;
  onPick: (picked: EarlierRevision) => void;
}) {
  const read = useQuery(workflowRevisionQuery(project, revision, savedAt));
  const settings = read.data?.settings;
  const places = settings === undefined ? [] : setPlaces(settings);
  return (
    <ContentSheetItem
      name={String(revision)}
      title={`Revision ${String(revision)}`}
      detail={`Saved ${dayName(savedAt, browserTimeZone())}`}
    >
      {settings === undefined ? (
        <Unread failed={unread(read)} />
      ) : (
        <>
          {places.length === 0 ? (
            <p className="m-0 text-label text-ink-bright">Every choice is a default.</p>
          ) : (
            <Facts>
              {places.map((place) => (
                <Fact key={placeName(place)} label={stepName(place.step)}>
                  <span className="whitespace-pre-line">
                    {placeLabel(place)}:{' '}
                    <PlaceValue place={place} value={valueAt(settings, place)} />
                  </span>
                </Fact>
              ))}
            </Facts>
          )}
          <ActionButton
            size="header"
            variant="formOutline"
            className="mt-4"
            aria-label={`Put revision ${String(revision)} in the draft`}
            onClick={() => {
              onPick({ revision, settings });
            }}
          >
            Put in draft
          </ActionButton>
        </>
      )}
    </ContentSheetItem>
  );
}
