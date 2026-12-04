/** Characters a reader cannot see that `trim` keeps: zero-width spaces and joiners, and control characters. */
const INVISIBLE = /\u200B|\u200C|\u200D|\u2060|\uFEFF|\p{Cc}/gu;

/** Whether `text` shows nothing to a reader: empty once invisible characters and whitespace go. */
export const isBlankText = (text: string): boolean => text.replaceAll(INVISIBLE, '').trim() === '';

/** Length in Unicode code points: a surrogate pair counts once. */
export const codePointLength = (text: string): number =>
  text.replaceAll(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length;
