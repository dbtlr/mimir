import { GROOMING_VALUES } from '@mimir/contract';
import { z } from 'zod';

/**
 * The question walkthrough's unsent answers (ADR 0019, MMR-958 refinement:
 * Drafts): each question's choice and answer, the grooming call, and the
 * open-questions box, kept in localStorage under the task's ID with the
 * question's text. An opening on a different question removes the draft. A
 * draft never sends by itself. Storage that is missing or refuses a write is
 * ignored, and the walkthrough works without drafts.
 */

const KEY_PREFIX = 'mimir-question-draft:';

const draftSchema = z.object({
  call: z.object({
    filled: z.number().int().nonnegative().nullable(),
    open: z.string(),
    state: z.enum(GROOMING_VALUES).nullable(),
  }),
  choices: z.array(z.object({ answer: z.string(), choice: z.enum(['open', 'answer']).nullable() })),
  /** The question's text the draft was written against. */
  question: z.string(),
});

export type QuestionDraft = z.infer<typeof draftSchema>;

function readQuestionDraft(task: string): QuestionDraft | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + task);
    if (raw === null) {
      return null;
    }
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Drop a task's draft, as when its Send is recorded. */
export function removeQuestionDraft(task: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + task);
  } catch {
    // storage disabled: nothing was kept
  }
}

/**
 * The draft an opening on `question` restores: the task's draft when it was
 * written against the same question; a draft for another question is removed.
 */
export function openQuestionDraft(task: string, question: string): QuestionDraft | null {
  const draft = readQuestionDraft(task);
  if (draft !== null && draft.question !== question) {
    removeQuestionDraft(task);
    return null;
  }
  return draft;
}

/** Keep a task's draft, replacing any earlier one. */
export function writeQuestionDraft(task: string, draft: QuestionDraft): void {
  try {
    localStorage.setItem(KEY_PREFIX + task, JSON.stringify(draft));
  } catch {
    // private mode / storage disabled: the draft just isn't kept
  }
}
