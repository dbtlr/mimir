import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '../components/ui/alert-dialog';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '../components/ui/combobox';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog';
import { Drawer, DrawerContent, DrawerTitle } from '../components/ui/drawer';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../components/ui/menu';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../components/ui/popover';

/*
 * jsdom applies no stylesheet, so these read the theme each shadow class is
 * scoped to: a `light:` shadow casts in light alone, any other in both themes.
 * The computed result in a real browser is proved in e2e/overlay-elevation.test.ts.
 */
function shadowsOf(element: Element): { both: string[]; light: string[] } {
  const both: string[] = [];
  const light: string[] = [];
  for (const token of element.classList) {
    const parts = token.split(':');
    const utility = parts.pop() ?? '';
    if (!utility.startsWith('shadow-') || utility === 'shadow-none') {
      continue;
    }
    (parts.includes('light') ? light : both).push(utility);
  }
  return { both, light };
}

const panels: [string, () => ReactElement, () => Element][] = [
  [
    'a Dialog',
    () => (
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
        </DialogContent>
      </Dialog>
    ),
    () => screen.getByRole('dialog'),
  ],
  [
    'an Alert Dialog',
    () => (
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Abandon it?</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>
    ),
    () => screen.getByRole('alertdialog'),
  ],
  ...(['left', 'right', 'bottom'] as const).map(
    (side): [string, () => ReactElement, () => Element] => [
      `a Drawer from the ${side}`,
      () => (
        <Drawer defaultOpen side={side}>
          <DrawerContent>
            <DrawerTitle>Filters</DrawerTitle>
          </DrawerContent>
        </Drawer>
      ),
      () => screen.getByRole('dialog'),
    ],
  ),
];

const menus: [string, () => ReactElement, () => Element][] = [
  [
    'a Popover',
    () => (
      <Popover defaultOpen>
        <PopoverTrigger>Needs you</PopoverTrigger>
        <PopoverContent>
          <PopoverTitle>2 waiting on you</PopoverTitle>
        </PopoverContent>
      </Popover>
    ),
    () => screen.getByRole('dialog'),
  ],
  [
    'an anchored Menu',
    () => (
      <Menu defaultOpen>
        <MenuTrigger>More</MenuTrigger>
        <MenuContent>
          <MenuItem value="park">Park</MenuItem>
        </MenuContent>
      </Menu>
    ),
    () => screen.getByRole('menu'),
  ],
  [
    "a Combobox's list",
    () => (
      <Combobox defaultOpen>
        <ComboboxInput aria-label="Parent task" />
        <ComboboxContent>
          <ComboboxList>
            <ComboboxItem value="MMR-1">MMR-1</ComboboxItem>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    ),
    () =>
      screen.getByRole('listbox').closest('[data-slot="combobox-content"]') ??
      screen.getByRole('listbox'),
  ],
];

describe('overlay elevation (MMR-939)', () => {
  it.each(panels)('%s casts the light overlay shadow and none in dark', (_name, ui, panel) => {
    render(ui());
    expect(shadowsOf(panel())).toStrictEqual({ both: [], light: ['shadow-overlay'] });
  });

  it.each(menus)(
    '%s casts the light menu shadow and none in dark, edged ink-faint at radius 8',
    (_name, ui, popup) => {
      render(ui());
      const element = popup();
      expect(shadowsOf(element)).toStrictEqual({ both: [], light: ['shadow-menu'] });
      expect(element).toHaveClass('border', 'border-ink-faint', 'rounded-lg');
    },
  );
});
