// The ribbon's icons: Excel's colourful 20px Fluent icons, drawn by hand as SVG symbols in
// sprites under `public/`. `name` is a symbol of `public/ribbon.svg` (the shared and Home
// icons); `tab:name` is one of `public/ribbon-<tab>.svg`, a sprite a tab keeps for its own
// icons (`insert:pivot-table` is `#pivot-table` in `public/ribbon-insert.svg`), so that tabs
// add icons without touching each other's files. Sheet-exclusive tab sprites (`data`, `formulas`,
// `protection`) live under `public/sheet/ribbon-<tab>.svg`.
//
// Drawing one: a 20 × 20 viewBox; outlines in `currentColor` (#3a3a38 in the ribbon, grey when
// disabled) at stroke-width 1, on half-pixels so lines are crisp; colour accents as fills with
// Excel's colours: green #107c41 / #21a366, red #d13438, blue #0f6cbd / #2b88d8, yellow #ffb900
// (`var(--x-icon-accent, …)` lets a disabled icon grey them).

import { memo, type ReactNode } from 'react';

import { useRibbonEnv } from './env.ts';

/** Sheet-exclusive sprite namespaces stored under `public/sheet/ribbon-<ns>.svg`. */
const SHEET_ONLY_SPRITES = new Set(['data', 'formulas', 'protection']);

/** A sprite icon's name, or something to show instead (a glyph drawn in CSS). */
export type IconRef = string | ReactNode;

export const Icon = memo(function Icon({ icon, size = 20 }: { icon: IconRef; size?: number }) {
  const { iconPrefix } = useRibbonEnv();
  if (typeof icon !== 'string') return icon;
  const colon = icon.indexOf(':');
  let href: string;
  if (colon === -1) {
    href = `${iconPrefix}.svg#${icon}`;
  } else {
    const ns = icon.slice(0, colon);
    const name = icon.slice(colon + 1);
    const prefix = SHEET_ONLY_SPRITES.has(ns) ? '/sheet/ribbon' : iconPrefix;
    href = `${prefix}-${ns}.svg#${name}`;
  }
  return (
    <svg className="x-icon" width={size} height={size} aria-hidden="true">
      <use href={href} />
    </svg>
  );
});
