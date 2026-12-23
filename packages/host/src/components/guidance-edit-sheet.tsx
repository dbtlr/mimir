import type { FinalFocus } from './patterns/opener';

/** Stands in for the edit sheet, which is built beside these screens and replaces this file. */
export function GuidanceEditSheet(_props: {
  projectKey: string;
  rule: string;
  change?: string;
  open: boolean;
  onClose: () => void;
  finalFocus?: FinalFocus;
}) {
  return null;
}
