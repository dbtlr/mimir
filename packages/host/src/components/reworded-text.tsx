import type { ReactNode } from 'react';

import { textChange } from '../lib/task-standing';
import { FieldText } from './guidance-change-wording';
import { MarkedWording } from './marked-wording';

/** A line beside changed words, in the help's voice. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="text-meta leading-5 text-pretty text-ink-dim">{children}</p>;
}

/** One reworded text: its changed words, both layouts when the words are the same, or that it stays. */
export function RewordedText({ before, after }: { before: string; after: string }) {
  const how = textChange(before, after);
  if (how === 'same') {
    return <Note>The wording stays the same.</Note>;
  }
  if (how === 'words') {
    return (
      <MarkedWording against={before} show="both">
        {after}
      </MarkedWording>
    );
  }
  return (
    <>
      <Note>Only its layout changed. The words are the same.</Note>
      <FieldText label="Before">
        <MarkedWording against={before} show="removed">
          {before}
        </MarkedWording>
      </FieldText>
      <FieldText label="Now">
        <MarkedWording against={after} show="added">
          {after}
        </MarkedWording>
      </FieldText>
    </>
  );
}
