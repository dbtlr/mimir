import type { EngineNode } from '@mimir/contract';
import { useEffect, useRef, useState } from 'react';

import { isConflict } from '../api/errors';
import { getTaskEdit } from '../api/fns/nodes';
import { textChanges } from '../lib/record-edit';
import { STATE_MARKS } from '../lib/state-marks';
import type { EditWrite, TaskDraft } from '../lib/task-edit';
import type { IncompleteEdit } from '../lib/use-record-edit';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { BLOCK_PROPS } from './patterns/form-block';
import { BannerText, Quoted, StateBanner } from './patterns/state-banner';
import { StateMark } from './ui/state-mark';

type Reading = Awaited<ReturnType<typeof getTaskEdit>>;
type Notice = {
  turn: number;
  current?: Reading;
  title: boolean;
  description: boolean;
  answer: boolean;
};

export function editsText(write: EditWrite) {
  return (
    write.kind === 'content' &&
    (write.fields.title !== undefined || write.fields.description !== undefined)
  );
}

type Attempt = IncompleteEdit<TaskDraft, EditWrite, EngineNode>;

export function useTaskEditRecovery(id: string) {
  const [notice, setNotice] = useState<Notice>();
  const [ready, setReady] = useState(0);
  useEffect(() => {
    if (!notice) {
      return undefined;
    }
    // A second tap meant for Save must never accept the comparison that just appeared.
    const timer = setTimeout(() => setReady(notice.turn), DOUBLE_PRESS_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  async function recover({ baseline, draft, saved, failed, fresh }: Attempt) {
    if (saved.some(editsText)) {
      setNotice(undefined);
      setReady(0);
      // A separate write failed. Adopt our own successful save only if the readback matches.
      if (
        fresh &&
        fresh.title === baseline.title.trim() &&
        (fresh.description ?? '') === baseline.description.trim() &&
        (fresh.agreement_status?.number ?? null) === baseline.answer
      ) {
        return { baseline: { ...baseline, version: fresh.agreement_version }, draft };
      }
      // Never pair the old version with the text that just saved, even if the board returns to it.
      return { baseline: { ...baseline, version: undefined }, draft };
    }
    const stale = failed.find(({ write, reason }) => editsText(write) && isConflict(reason));
    if (!stale || stale.write.kind !== 'content') {
      return undefined;
    }
    const { fields } = stale.write;
    const readOnly = !fields.expectedVersion;
    const turn = (notice?.turn ?? 0) + 1;
    let current: Reading;
    try {
      current = await getTaskEdit({ data: { id } });
    } catch {
      setNotice({
        answer: notice?.answer ?? false,
        description: notice?.description ?? false,
        title: notice?.title ?? false,
        turn,
      });
      // Another press can fetch the comparison, but cannot resend the refused update.
      return {
        baseline: { ...baseline, version: undefined },
        draft,
        handled: stale.write,
        readOnly,
      };
    }
    const { title, description, version, answer } = current;
    const text = { answer: answer?.number ?? null, description: description ?? '', title, version };
    setNotice({
      answer: baseline.answer !== text.answer || notice?.answer === true,
      current,
      description: baseline.description !== text.description || notice?.description === true,
      title: baseline.title !== title || notice?.title === true,
      turn,
    });
    return {
      baseline: { ...baseline, ...text },
      draft: {
        ...draft,
        description: fields.description === undefined ? text.description : draft.description,
        title: fields.title === undefined ? title : draft.title,
      },
      handled: stale.write,
      readOnly,
    };
  }
  return { notice, recover, waiting: notice !== undefined && notice.turn !== ready };
}

export function retryLabel(notice: Notice | undefined, baseline: TaskDraft, draft: TaskDraft) {
  if (!notice) {
    return 'Save';
  }
  const changes = textChanges(baseline, draft);
  if (changes.title === undefined && changes.description === undefined) {
    return 'Save';
  }
  if (!notice.current) {
    return 'Check again';
  }
  const title = notice.title && changes.title !== undefined;
  const description = notice.description && changes.description !== undefined;
  if (title && description) {
    return changes.description === null
      ? 'Replace title and clear description'
      : 'Replace title and description';
  }
  if (title) {
    return 'Replace title';
  }
  if (description) {
    return changes.description === null ? 'Clear description' : 'Replace description';
  }
  return 'Save changes';
}

function BoardText({ label, children }: { label: string; children: string }) {
  return (
    <div className="mt-3 max-w-[440px]">
      <p className="mb-1 text-meta font-semibold text-ink-dim">{label}</p>
      <Quoted>
        <p className="text-body whitespace-pre-wrap text-pretty wrap-anywhere text-ink">
          {children}
        </p>
      </Quoted>
    </div>
  );
}

const answerLabel = {
  approve: 'New agreement',
  authorize: 'This task has permission to start',
  delegate: 'Merge delegated to the agent',
  revoke: 'Merge permission revoked',
};

function latestAnswer(answer: NonNullable<Reading['answer']>) {
  if (answer.action === 'authorize' && !answer.authorized) {
    return 'This task has no permission to start';
  }
  return answerLabel[answer.action];
}

function heading(notice: Notice) {
  if (!notice.current) {
    return 'Couldn’t load the latest task';
  }
  if (!notice.title && !notice.description && !notice.answer) {
    return 'Check the task before saving';
  }
  if (notice.turn > 1) {
    return 'Task changed again';
  }
  if (notice.answer && !notice.title && !notice.description) {
    if (notice.current.answer?.action === 'approve') {
      return 'Approval changed';
    }
    return 'Agreement changed';
  }
  return 'Task changed while you edited';
}

export function TaskEditNotice({ notice }: { notice: Notice }) {
  const banner = useRef<HTMLElement>(null);
  useEffect(() => {
    banner.current?.focus({ preventScroll: true });
    banner.current?.scrollIntoView({ block: 'start' });
  }, []);
  const { current } = notice;
  const answer = current?.answer;
  let explanation = 'Your draft is below. Include any changes you want to keep.';
  if (!current) {
    explanation = 'Your draft is still here. Check again to compare it before saving.';
  } else if (notice.answer && !notice.title && !notice.description) {
    explanation = 'Your draft is below. Review the latest answer before saving.';
    if (answer?.action === 'approve' && answer.current) {
      explanation =
        'Your draft is below. This task was just approved. Saving your edits will put that approval out of date.';
    }
  } else if (notice.description && !notice.title) {
    explanation = 'Your description draft is below. Include any changes you want to keep.';
  }
  return (
    <div {...BLOCK_PROPS}>
      <StateBanner
        ref={banner}
        tone="warning"
        title={heading(notice)}
        dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      >
        <div className="max-w-[440px]">
          <BannerText>{explanation}</BannerText>
        </div>
        {current && notice.title && (
          <BoardText label="Title on the board">{current.title}</BoardText>
        )}
        {current && notice.description && (
          <BoardText label="Description on the board">
            {current.description ?? 'No description.'}
          </BoardText>
        )}
        {current &&
          notice.answer &&
          (answer ? (
            <BoardText label={latestAnswer(answer)}>
              {answer.action === 'approve' ? answer.terms : answer.reply}
            </BoardText>
          ) : (
            <BannerText>No agreement is recorded.</BannerText>
          ))}
      </StateBanner>
    </div>
  );
}
