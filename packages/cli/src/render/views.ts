/**
 * Helpers that build Loom views. A text view renders its data with every
 * stored control character in visible form (MMR-950, see
 * `@mimir/render`), escapes its text from Loom's markup, because the text is data, and keeps the
 * old CLI's newline rule: one newline, unless the text already ends with one. The JSON views are Loom's
 * own `json` and `jsonl` over a data projection, so encoding and control
 * escaping are Loom's; only text that is already a JSON document escapes its
 * own controls.
 */
import type { View, ViewContext } from '@loomcli/core';
import { json, jsonl } from '@loomcli/plugins/format';
import { visibleData } from '@mimir/render';
import type { RenderedText } from '@mimir/render';

/** `text` with the one trailing newline the old CLI's writer added. */
export function withNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * A view over text. `text` reads the data with every string in it through the
 * visible escape, so a control character stored in a title or body prints as
 * text and only the view's own styling reaches the terminal: styled text keeps
 * raw SGR codes, which Loom's rendering policy governs. Styling therefore
 * happens in `text`, never in the data. `text` reads the view context for its
 * destination's facts, such as how many terminal cells a string takes.
 */
export function textView<Data>(
  text: (data: Readonly<Data>, context: ViewContext) => string,
): View<Data> {
  return printedView((data, context) => text(visibleData(data), context));
}

/**
 * A view over text from `@mimir/render`, whose renderers apply the visible
 * escape themselves: `text` reads the data as given, so nothing is escaped twice.
 */
function renderedView<Data>(
  text: (data: Readonly<Data>, context: ViewContext) => RenderedText,
): View<Data> {
  return printedView(text);
}

/** `text` as Loom prints it: with its one newline, and escaped from Loom's markup. */
function printedView<Data>(
  text: (data: Readonly<Data>, context: ViewContext) => string,
): View<Data> {
  return {
    render: (data, context: ViewContext) => context.style.escape(withNewline(text(data, context))),
  };
}

/**
 * Text that is already a JSON document, such as a chunk of the streamed
 * transfer document (MMR-927), escaped for output under any format, with no
 * newline added. Loom's style resolution drops DEL and the C1 controls, and
 * the characters a CSI or control-string start introduces, so they print as
 * `\uXXXX` escapes, as Loom's own JSON views write them. In JSON they occur
 * only inside strings, where the escape is the same character. Every rule here
 * is per character, so a document escaped chunk by chunk is the document
 * escaped whole.
 */
export function documentText(text: string, context: ViewContext): string {
  return context.style
    .escape(text)
    .replaceAll(
      /[\u007F-\u009F]/gu,
      (control) => `\\u${control.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

type JsonMediaType = 'application/json' | 'application/jsonl';

/** `view` declared under `mediaType`: the old CLI printed one document under both `json` and `jsonl`. */
function declaredAs<Data>(view: View<Data>, mediaType: JsonMediaType): View<Data> {
  return { ...view, mediaType };
}

/** The document `map` projects, on one line. */
function compactView<Data>(
  map: (data: Readonly<Data>) => unknown,
  mediaType: JsonMediaType,
): View<Data> {
  // Wrapped, so a document that is itself an array still prints as one line.
  return declaredAs(jsonl<Data>({ map: (data) => [map(data)] }), mediaType);
}

/** One line per row `rows` projects. An empty list prints one empty line, as the old CLI did. */
function rowsView<Data>(rows: (data: Readonly<Data>) => readonly unknown[]): View<Data> {
  const view = jsonl<Data>({ map: rows });
  return {
    ...view,
    render: (data, context) => {
      const text = view.render(data, context);
      return text === '' ? '\n' : text;
    },
  };
}

/**
 * What a command's `json` and `jsonl` views print, as data. `json` is one
 * document, indented unless `compact`. `jsonl` repeats that document when
 * absent, prints it on one line for `'compact'`, or prints one line per row of
 * a projection.
 */
export type JsonViewSpec<Data> = {
  json: (data: Readonly<Data>) => unknown;
  compact?: true;
  jsonl?: 'compact' | ((data: Readonly<Data>) => readonly unknown[]);
};

/**
 * The `json` and `jsonl` views a spec declares. A command whose styled views
 * are Loom pack views composes them with these.
 */
export function jsonViews<Data>(spec: JsonViewSpec<Data>): Record<'json' | 'jsonl', View<Data>> {
  const document =
    spec.compact === true
      ? compactView(spec.json, 'application/json')
      : json<Data>({ map: spec.json });
  if (spec.jsonl === undefined) {
    return { json: document, jsonl: declaredAs(document, 'application/jsonl') };
  }
  return {
    json: document,
    jsonl:
      spec.jsonl === 'compact' ? compactView(spec.json, 'application/jsonl') : rowsView(spec.jsonl),
  };
}

/**
 * What each view prints: `json` and `jsonl` as data (see {@link JsonViewSpec}),
 * the rest as text. `table` defaults to `records`. A command with no `ids`
 * view leaves it out, and the formatter refuses the format. `Text` is what the
 * styled views return.
 */
export type RecordViewSpec<Data, Text = RenderedText> = JsonViewSpec<Data> & {
  records: (data: Readonly<Data>, context: ViewContext) => Text;
  /** `false` declares no `table` view, so the formatter refuses the format. */
  table?: ((data: Readonly<Data>, context: ViewContext) => Text) | false;
};

/** The views every command with a record form declares. */
export type RecordViews<Data> = Record<'json' | 'jsonl' | 'records' | 'table', View<Data>>;

/** `spec`'s views, the styled ones built by `styled`. `ids` text is always escaped. */
function viewsOf<Data, Text>(
  spec: RecordViewSpec<Data, Text> & { ids?: (data: Readonly<Data>) => string },
  styled: (text: (data: Readonly<Data>, context: ViewContext) => Text) => View<Data>,
): Partial<RecordViews<Data>> & { ids?: View<Data> } {
  const structured = jsonViews(spec);
  // The key order is the order help lists the formats in.
  return {
    ...(spec.ids === undefined ? {} : { ids: textView(spec.ids) }),
    json: structured.json,
    jsonl: structured.jsonl,
    records: styled(spec.records),
    ...(spec.table === false ? {} : { table: styled(spec.table ?? spec.records) }),
  };
}

/**
 * The one builder of a command's `ids`, `json`, `jsonl`, `records`, and `table`
 * views. Its styled text comes from `@mimir/render`; a command about this
 * machine alone words its own, through {@link localViews}.
 */
export function recordViews<Data>(
  spec: RecordViewSpec<Data> & { ids: (data: Readonly<Data>) => string },
): RecordViews<Data> & { ids: View<Data> };
export function recordViews<Data>(
  spec: RecordViewSpec<Data> & { ids?: undefined; table: false },
): Omit<RecordViews<Data>, 'table'>;
export function recordViews<Data>(
  spec: RecordViewSpec<Data> & { ids?: undefined },
): RecordViews<Data>;
export function recordViews<Data>(
  spec: RecordViewSpec<Data> & { ids?: (data: Readonly<Data>) => string },
): Partial<RecordViews<Data>> & { ids?: View<Data> } {
  return viewsOf<Data, RenderedText>(spec, renderedView);
}

/**
 * {@link recordViews} for text the CLI words itself: the styled views read the
 * data through the visible escape, as {@link textView} does.
 */
export function localViews<Data>(
  spec: RecordViewSpec<Data, string> & { ids: (data: Readonly<Data>) => string },
): RecordViews<Data> & { ids: View<Data> } {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- with `ids` given and `table` not refused, every view is built.
  return viewsOf<Data, string>(spec, textView) as RecordViews<Data> & { ids: View<Data> };
}
