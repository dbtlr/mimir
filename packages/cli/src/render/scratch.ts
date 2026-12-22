import { renderScratchpad } from '@mimir/render';
import type { ScratchReceipt } from '@mimir/render';

import { recordViews } from './views';

/** A Scratchpad write's receipt, its wire object, and how the styled views render it. */
export type ScratchEcho = ScratchReceipt;

/**
 * The views of a Scratchpad write: the receipt as `key  value` lines on the
 * styled formats, and the receipt object on `json` and `jsonl`.
 */
export const scratchEchoViews = recordViews<ScratchEcho>({
  compact: true,
  ids: (echo) => String(echo.wire.id ?? echo.wire.artifact),
  json: (echo) => echo.wire,
  records: (echo) => renderScratchpad(echo.wire, echo.presentation),
});
