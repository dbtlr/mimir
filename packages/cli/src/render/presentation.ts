/**
 * What the CLI knows and `@mimir/render` does not: how to read a presentation
 * from the invocation, and how Loom measures text at a view's destination.
 */
import type { ViewContext } from '@loomcli/core';
import type { Layout, Presentation } from '@mimir/render';

/** The terminal facts a presentation is read from: Loom's captured host, narrowed. */
export type PresentationHost = {
  env: Readonly<Record<string, string | undefined>>;
  terminal: { stdout: { isTTY: boolean } };
  timeZone: string;
};

/** The presentation for one invocation: `ascii` is the `--ascii` flag, `zone` an explicit `--tz`. */
export function presentationOf(
  host: PresentationHost,
  ascii: boolean,
  zone?: string,
): Presentation {
  const isTTY = host.terminal.stdout.isTTY;
  return {
    isTTY,
    plain: ascii || host.env.NO_COLOR !== undefined || !isTTY,
    zone: zone ?? host.timeZone,
  };
}

/** `p` at a view's destination, measuring text as Loom's `context.width` does. */
export function layoutOf(p: Presentation, context: Pick<ViewContext, 'width'>): Layout {
  return { ...p, width: context.width };
}
