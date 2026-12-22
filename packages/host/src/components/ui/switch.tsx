import { Switch as SdkSwitch, SwitchThumb } from '@ui-sdk/react/switch';
import type { ComponentProps } from 'react';

import { mergeClassName } from './class-name';

/** The look of a disabled switch on one held read-only while the page is offline, so it keeps focus. */
export const SWITCH_HELD_OFFLINE = 'cursor-default opacity-60';

/*
 * The Choice pattern uses a Switch for a setting that
 * applies as soon as it changes. It is 40 by 24 pixels, accent when on and
 * faint ink when off, with a white thumb. A `<label>` row wraps it and its
 * text, so a tap on the text flips it.
 */
export function Switch({ className, ...props }: ComponentProps<typeof SdkSwitch>) {
  return (
    <SdkSwitch
      className={mergeClassName(
        'relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full bg-ink-faint p-[3px] transition-colors outline-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
        'data-[checked]:bg-accent data-[disabled]:cursor-default data-[disabled]:opacity-60',
        className,
      )}
      {...props}
    >
      <SwitchThumb className="size-[18px] rounded-full bg-white transition-transform light:shadow-card data-[checked]:translate-x-4" />
    </SdkSwitch>
  );
}
