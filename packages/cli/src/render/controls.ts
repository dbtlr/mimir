/**
 * Stored terminal controls, Unicode directional controls, and Unicode line
 * and paragraph separators print visibly in styled views. Newline and tab
 * remain available for prose layout.
 *
 * The visible form is a backslash escape: `\xHH` for a C0 control and DEL
 * (`\x1b`, `\x07`, `\x7f`), and `\uHHHH` for the rest (such as `\u009b` or
 * `\u202e`), in lowercase hex. A run of backslashes doubles before an
 * escaped character or text spelling its escape (with hex digits in either
 * case). This includes the literal spellings `\x09` and `\x0a`, even though
 * tab and newline keep their layout. The number of backslashes distinguishes
 * literal escape spellings (even) from characters rendered as escapes (odd). Every other
 * backslash, as in `\s+`, `\\d`, `"\u00e9"`, or `C:\Users\xavier`, prints as
 * written. The escape is one-to-one, so two different texts never print the
 * same.
 */

/** Terminal controls except tab and newline, plus directional controls and Unicode separators. */
const CONTROL = String.raw`[\u0000-\u0008\u000B-\u001F\u007F-\u009F\p{Bidi_Control}\p{Zl}\p{Zp}]`;

/** Text after a backslash run that reads as an escape: a control, or the spelling of an escaped one. */
const ESCAPE_TAIL = String.raw`x(?:[01][0-9a-fA-F]|7[fF])|u(?:00[89][0-9a-fA-F]|061[cC]|200[eEfF]|202[89a-eA-E]|206[6-9])|${CONTROL}`;

/** A control to escape, or a backslash whose run would read as the start of an escape. */
const ESCAPED = new RegExp(String.raw`\\(?=\\*(?:${ESCAPE_TAIL}))|${CONTROL}`, 'gu');

const hex = (code: number, digits: number): string => code.toString(16).padStart(digits, '0');

/** One matched character in its visible form. */
function escapeOne(character: string): string {
  if (character === '\\') {
    return String.raw`\\`;
  }
  const code = character.charCodeAt(0);
  return code < 0x80 ? String.raw`\x${hex(code, 2)}` : String.raw`\u${hex(code, 4)}`;
}

/** `text` with terminal controls, directional controls, and Unicode separators in visible form. */
export function visibleControls(text: string): string {
  return text.replaceAll(ESCAPED, escapeOne);
}

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * A copy of `data` with every string in it, object keys included, through
 * {@link visibleControls}: what a text view renders instead of the data it
 * was given, so no renderer can print a stored string raw. Arrays and plain
 * objects are copied; any other value, such as a Date or a function, passes
 * through as it is. `data` itself is not changed.
 */
export function visibleData<Data>(data: Data): Data {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the copy keeps every value's kind: a string stays a string, and an array or plain object is rebuilt entry for entry.
  return escapeValue(data) as Data;
}

function escapeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return visibleControls(value);
  }
  if (Array.isArray(value)) {
    return value.map(escapeValue);
  }
  if (typeof value === 'object' && value !== null && isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [visibleControls(key), escapeValue(entry)]),
    );
  }
  return value;
}
