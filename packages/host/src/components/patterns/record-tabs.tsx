import type { ReactNode } from 'react';

import { Tabs, TabsCount, TabsList, TabsPanel, TabsTab, TabsUnread } from '../ui/tabs';
import { RecordMargin } from './record-margin';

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

/** The record margin beside every tab (MMR-980): its landmark's name and its groups. */
export type RecordTabsMargin = { label: string; groups: ReactNode };

/**
 * A record page's tabs under its header (ADR 0013 and ADR 0019, MMR-726): the
 * URL holds the selected one, so a tab's choice is a navigation and survives
 * a reload. Only the selected tab's panel renders. A page whose tabs lead to
 * other routes (a project's Tasks, Seeds, and Artifacts) activates a tab on
 * Enter rather than on each arrow key, so arrowing along the row does not
 * open every page it passes. With `margin` (a task or seed from 1024,
 * MMR-980) the row spans the column and the panel sits beside the record
 * margin, 24 under the row's hairline, the margin the same on every tab.
 */
export function RecordTabs<T extends string>({
  tabs,
  value,
  onSelect,
  manual = false,
  listed = true,
  margin,
  children,
}: {
  tabs: readonly RecordTab<T>[];
  value: T;
  onSelect: (value: T) => void;
  manual?: boolean;
  /** Keep the content mounted when the project sidebar takes over navigation. */
  listed?: boolean;
  margin?: RecordTabsMargin | undefined;
  children: ReactNode;
}) {
  const panel = (
    <TabsPanel
      value={value}
      className={margin === undefined ? 'pt-5 md:pt-6' : 'pt-0'}
      // With no tabs the same div is plain content. Keep its children mounted
      // so a change of width cannot reset a draft or an open sheet.
      render={
        listed
          ? undefined
          : (props) => (
              <div {...props} role={undefined} tabIndex={undefined} aria-labelledby={undefined} />
            )
      }
    >
      {children}
    </TabsPanel>
  );
  return (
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
      {listed && (
        <TabsList aria-label="Record views" className="-mx-3.5 mt-5 px-3.5 md:mx-0 md:mt-6 md:px-0">
          {tabs.map((tab) => (
            <TabsTab key={tab.value} value={tab.value}>
              {tab.label}{' '}
              {tab.count !== undefined && (
                <TabsCount>{tab.count.toLocaleString('en-US')}</TabsCount>
              )}
              {tab.unread === true && <TabsUnread />}
            </TabsTab>
          ))}
        </TabsList>
      )}
      {/* One tree with or without the margin, so crossing 1024 keeps the panel mounted. */}
      <RecordMargin
        label={margin?.label ?? ''}
        margin={margin?.groups}
        className={margin === undefined ? undefined : 'pt-6'}
      >
        {panel}
      </RecordMargin>
    </Tabs>
  );
}
