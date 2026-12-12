// The ribbon's icons: Excel's colourful 20px Fluent icons, drawn by hand as SVG symbols in
// sprites under `assets/` (ui/assets.ts). `name` is a symbol of `assets/ribbon.svg` (the shared and Home
// icons); `tab:name` is one of `assets/ribbon-<tab>.svg`, a sprite a tab keeps for its own
// icons (`insert:pivot-table` is `#pivot-table` in `assets/ribbon-insert.svg`), so that tabs
// add icons without touching each other's files. Sheet-exclusive tab sprites (`data`, `formulas`,
// `protection`) live under `assets/sheet/ribbon-<tab>.svg`.
//
// Drawing one: a 20 × 20 viewBox; outlines in `currentColor` (#3a3a38 in the ribbon, grey when
// disabled) at stroke-width 1, on half-pixels so lines are crisp; colour accents as fills with
// Excel's colours: green #107c41 / #21a366, red #d13438, blue #0f6cbd / #2b88d8, yellow #ffb900
// (`var(--uo-x-icon-accent, …)` lets a disabled icon grey them).

import { memo, type ReactNode } from 'react';
import { spriteHref } from '../../ui/assets.ts';

/** A sprite icon's name, or something to show instead (a glyph drawn in CSS). */
export type IconRef = string | ReactNode;

export const Icon = memo(function Icon({ icon, size = 20 }: { icon: IconRef; size?: number }) {
  if (typeof icon !== 'string') return icon;
  const href = spriteHref(icon);
  return (
    <svg className="x-icon" width={size} height={size} aria-hidden="true">
      <use href={href} />
    </svg>
  );
});
