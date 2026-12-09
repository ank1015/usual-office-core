import { themeColors } from '@usual-office/core/sheets';

import {
  colorEntries as baseColorEntries,
  openMoreColors,
  STANDARD,
  Swatches,
  themeGrid as baseThemeGrid,
} from '../../../editor/ribbon/home/colors.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';

export { openMoreColors, STANDARD, Swatches };
export const themeGrid = () => baseThemeGrid(themeColors());

export function colorEntries(options: {
  value: string | undefined;
  onPick: (color: string | null) => void;
  none: 'No Fill' | 'Automatic' | undefined;
  highlight?: () => void;
}): MenuEntry[] {
  return baseColorEntries({
    ...options,
    theme: themeColors(),
    automaticTop: true,
    eyedropper: false,
  });
}
