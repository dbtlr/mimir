import { useQuery } from '@tanstack/react-query';

import { useGroom } from '../../api/node-mutations';
import { nodeQuery } from '../../api/node-queries';
import { reviewQuery } from '../../api/view-queries';
import type { NeedsYouTask, ReviewReport } from '../../api/view-queries';
import { connectivity } from '../../lib/connectivity';
import { useMarkOpened } from '../../lib/use-mark-opened';
import { useLeaveMode } from '../decisions-walkthrough/sources';
import { aboutOf } from '../task-preview-record';
import type { NextQuestion } from './done-screen';
import { splitQuestion } from './split';
import { QuestionWalkthrough } from './walkthrough';
import type { QuestionRead } from './walkthrough';

/** The review read's tasks that wait on an answer, by ID. */
function questionRows(report: ReviewReport): Map<string, NeedsYouTask> {
  return new Map(
    report.needsYou.flatMap((group) =>
      group.rows.flatMap((row) =>
        row.kind === 'task' && row.reason === 'needs_answers' ? [[row.task.id, row] as const] : [],
      ),
    ),
  );
}

/**
 * The next question waiting: the first question in the review read's queue,
 * the needs-you order the focus queue walks, on a task other than `task`,
 * with the number of questions its note splits into.
 */
export function nextQuestionOf(report: ReviewReport, task: string): NextQuestion | null {
  const rows = questionRows(report);
  const head = report.queue
    .filter((entry) => entry.kind === 'task' && entry.id !== task)
    .map((entry) => rows.get(entry.id))
    .find((row) => row !== undefined);
  return head === undefined
    ? null
    : { count: splitQuestion(head.question ?? '').steps.length, task: head.task.id };
}

/**
 * `?mode=questions` on a task's page: the walkthrough of the task's question,
 * its latest note while it needs answers, as the review read gives it, with
 * About this task from the task's record and the one `groom` write. Its own
 * observers, so opening refetches a read gone stale.
 */
export function TaskQuestions({ id }: { id: string }) {
  const review = useQuery(reviewQuery());
  const node = useQuery(nodeQuery(id));
  const groom = useGroom(id);
  const leave = useLeaveMode();
  const report = review.data;
  const row = report === undefined ? undefined : questionRows(report).get(id);
  useMarkOpened(row === undefined ? undefined : { subject: id }, [review]);
  let question: QuestionRead['question'];
  if (report !== undefined) {
    question = row === undefined ? null : (row.question ?? '');
  }
  const read: QuestionRead = {
    at: row?.task.updatedAt,
    conn: connectivity([review]),
    failed: report === undefined && review.isError,
    fresh: review.isSuccess && !review.isStale,
    next: report === undefined ? null : nextQuestionOf(report, id),
    question,
    settled: !review.isStale || review.isError || review.isPaused,
  };
  return (
    <QuestionWalkthrough
      task={id}
      title={node.data?.title ?? row?.task.title ?? id}
      about={node.data === undefined ? undefined : aboutOf(node.data)}
      read={read}
      groom={(write) => groom.mutateAsync(write)}
      pending={groom.isPending}
      onClose={leave}
    />
  );
}
