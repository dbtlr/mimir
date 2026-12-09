/**
 * The one escape for stored text in the styled views (MMR-950). Stored text
 * is written by agents and treated as hostile: a control character in it
 * prints as visible text, so it can never move the cursor, clear the screen,
 * recolor, or ring the operator's terminal. Newline and tab are layout and stay.
 *
 * The visible form is a backslash escape: `\xHH` for a C0 control and DEL
 * (`\x1b`, `\x07`, `\x7f`), and `\uHHHH` for a C1 control (`\u009b`), in
 * lowercase hex. So that stored text which spells such an escape cannot pass
 * for an escaped control, a backslash doubles when the run of backslashes it
 * starts ends in an escaped control or in text that spells one (`x00` to
 * `x1f`, `x7f`, or `u0080` to `u009f`, any case) (MMR-q19). Every other
 * backslash, as in `\s+`, `\\d`, `"\u00e9"`, or `C:\Users\xavier`, prints as
 * written. The escape is one-to-one, so two different texts never print the
 * same.
 */

/** A C0 control but tab and newline, DEL, or a C1 control. */
const CONTROL = String.raw`[\u0000-\u0008\u000B-\u001F\u007F-\u009F]`;

/** Text after a backslash run that reads as an escape: a control, or the spelling of an escaped one. */
const ESCAPE_TAIL = String.raw`x(?:[01][0-9a-fA-F]|7[fF])|u00[89][0-9a-fA-F]|${CONTROL}`;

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

/** `text` with every control but newline and tab in its visible form. */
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
