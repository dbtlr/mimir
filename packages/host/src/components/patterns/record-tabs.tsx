import { useId } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { Tabs, TabsCount, TabsList, TabsTab, TabsUnread } from '../ui/tabs';

/**
 * One of a record page's tabs: its value, its label, an optional count, and
 * whether it holds something unread (a project's Brief, MMR-868).
 */
export type RecordTab<T extends string> = {
  value: T;
  label: string;
  count?: number;
  unread?: boolean;
};

/**
 * A record page's tabs under its header (ADR 0013 and ADR 0019, MMR-726): the
 * URL holds the selected one, so a tab's choice is a navigation and survives
 * a reload. Only the selected tab's content renders. A page whose tabs lead to
 * other routes (a project's Tasks, Seeds, and Artifacts) activates a tab on
 * Enter rather than on each arrow key, so arrowing along the row does not
 * open every page it passes.
 *
 * `listed={false}` drops the row where other navigation lists the views (the
 * sidebar beside a project page, ADR 0050's MMR-970 refinement). The content
 * stays in the same element either way, so a draft in it survives the row
 * coming and going; that element is the tab panel only while the row shows.
 */
export function RecordTabs<T extends string>({
  tabs,
  value,
  onSelect,
  manual = false,
  listed = true,
  children,
}: {
  tabs: readonly RecordTab<T>[];
  value: T;
  onSelect: (value: T) => void;
  manual?: boolean;
  listed?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const panelId = `${id}panel`;
  const labelId = (tab: T) => `${id}label-${tab}`;
  return (
    <>
      {listed && (
        <Tabs
          value={value}
          activation={manual ? 'manual' : 'automatic'}
          onValueChange={(next) => {
            const chosen = tabs.find((tab) => tab.value === next);
            if (chosen !== undefined && chosen.value !== value) {
              onSelect(chosen.value);
            }
          }}
        >
          {/* The row runs to the phone's screen edges, so a scrolled row is never cut at the gutter. */}
          <TabsList
            aria-label="Record views"
            className="-mx-3.5 mt-5 px-3.5 md:mx-0 md:mt-6 md:px-0"
          >
            {tabs.map((tab) => (
              <TabsTab
                key={tab.value}
                value={tab.value}
                // The panel is this pattern's own element, so the tab names it
                // here; with no UI SDK panel registered, the part leaves
                // aria-controls to this prop.
                aria-controls={tab.value === value ? panelId : undefined}
              >
                <span id={labelId(tab.value)}>{tab.label}</span>{' '}
                {tab.count !== undefined && (
                  <TabsCount>{tab.count.toLocaleString('en-US')}</TabsCount>
                )}
                {tab.unread === true && <TabsUnread />}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
      )}
      <div
        id={panelId}
        role={listed ? 'tabpanel' : undefined}
        aria-labelledby={listed ? labelId(value) : undefined}
        tabIndex={listed ? 0 : undefined}
        className={cn(
          'pt-5 md:pt-6',
          listed &&
            'text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent',
        )}
      >
        {children}
      </div>
    </>
  );
}
