import { createServerFn } from '@tanstack/react-start';

import { badgeCount as readBadgeCount } from './engine';

/**
 * The count behind the top-bar alert and the app icon badge. A GET although the
 * inbox read reconciles its entries: it changes no work state, and the page
 * polls it as it does any other read.
 */
export const badgeCount = createServerFn({ method: 'GET' }).handler(async () => readBadgeCount());
