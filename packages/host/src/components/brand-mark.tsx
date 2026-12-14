import { HEADER_MARK } from '../lib/app-icons';

/** The wordmark beside this image gives the Home link its accessible name. */
export function BrandMark() {
  return (
    <img
      src={HEADER_MARK}
      width={20}
      height={20}
      alt=""
      aria-hidden="true"
      className="shrink-0 rounded-[4px] light:outline light:-outline-offset-1 light:outline-line-bright"
      data-testid="brand-mark"
    />
  );
}
