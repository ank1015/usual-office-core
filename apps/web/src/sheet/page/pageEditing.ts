// What the page's Home, Insert and Design tabs share (decision 0022): the fonts a page is given,
// read back from what the page shows, and colours as the colour menus compare them.

import type { Op } from '@usual-office/core';

/**
 * The fonts offered: stacks of the fonts every system has, since a page reaches no network to
 * load others.
 */
export const PAGE_FONTS: { name: string; family: string }[] = [
  { name: 'System UI', family: 'system-ui, sans-serif' },
  { name: 'Serif', family: 'Georgia, serif' },
  { name: 'Monospace', family: 'ui-monospace, monospace' },
];

/** The first font of a `font-family`, unquoted. */
function firstFamily(family: string): string {
  return (family.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '');
}

/** A font's name as the Font box shows it: one of ours by its first font, else that font. */
export function fontName(family: string | undefined): string {
  if (family === undefined || family.trim() === '') return '';
  const first = firstFamily(family).toLowerCase();
  const ours = PAGE_FONTS.find((f) => firstFamily(f.family).toLowerCase() === first);
  return ours?.name ?? firstFamily(family);
}

/** A computed colour (`rgb(255, 0, 0)`) as the colour menus name theirs (`#ff0000`). */
export function toHex(color: string | undefined): string | undefined {
  if (color === undefined || color === '') return undefined;
  const match = color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (match === null) return color.toLowerCase();
  // Transparent: no colour of the menu's.
  if (match[4] !== undefined && Number(match[4]) === 0) return undefined;
  return `#${[match[1], match[2], match[3]]
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** A pixel length (`16px`) as a number, rounded to tenths. */
export function pixels(length: string | undefined): number | undefined {
  const match = length?.match(/^(-?[\d.]+)px$/);
  return match?.[1] === undefined ? undefined : Math.round(Number(match[1]) * 10) / 10;
}

/** An ID for a new element: a letter, then 8 of a UUID's, as IDs are `[A-Za-z0-9_-]{1,64}`. */
export function newElementId(): string {
  return `e${crypto.randomUUID().slice(0, 8)}`;
}

/** Where a new element goes: right after the selected one, or at the end of the page. */
export function insertOp(
  sheet: string,
  id: string,
  html: string,
  after: { parent: string | null; next: string | null } | undefined,
): Op {
  return {
    type: 'insertElement',
    sheet,
    id,
    html,
    ...(after?.parent == null ? {} : { parent: after.parent }),
    ...(after?.next == null ? {} : { before: after.next }),
  };
}
