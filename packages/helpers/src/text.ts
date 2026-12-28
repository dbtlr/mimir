/** Characters a reader cannot see that `trim` keeps: zero-width spaces and joiners, and control characters. */
const INVISIBLE = /\u200B|\u200C|\u200D|\u2060|\uFEFF|\p{Cc}/gu;

/** Whether `text` shows nothing to a reader: empty once invisible characters and whitespace go. */
export const isBlankText = (text: string): boolean => text.replaceAll(INVISIBLE, '').trim() === '';

/**
 * Format characters; control characters other than a line break or a tab; half
 * of a character cut in two (an unpaired UTF-16 surrogate), which Mimir does not store; the
 * supplementary variation selectors; and two variation selectors in a row. A run
 * of selectors can encode any text unseen, while one U+FE0F after an emoji is
 * ordinary emoji presentation.
 */
const HIDDEN = /\p{Cf}|\p{Cs}|[^\P{Cc}\n\t]|[\u{E0100}-\u{E01EF}]|[\uFE00-\uFE0F]{2}/u;

/**
 * Whether `text` holds a character a reader cannot see that can still carry
 * meaning to a model: a format character (zero-width characters and joiners,
 * bidi overrides, tag characters) or a control character other than `\n` and
 * `\t`, half of a character cut in two, or variation selectors that can encode text. An emoji joined with a
 * zero-width joiner counts; one U+FE0F after an emoji does not.
 */
export const hasHiddenCharacters = (text: string): boolean => HIDDEN.test(text);

/** Length in Unicode code points: a surrogate pair counts once. */
export const codePointLength = (text: string): number =>
  text.replaceAll(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length;
