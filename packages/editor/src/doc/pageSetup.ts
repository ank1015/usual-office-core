import type { DocBorder, DocMargins, DocPage, DocPageChanges } from '@usual-office/core/docs';

import { POINTS_PER_INCH } from './pages.ts';

const inches = (value: number) => value * POINTS_PER_INCH;
const millimeters = (value: number) => inches(value / 25.4);

export const MARGIN_SIDES = ['top', 'bottom', 'left', 'right'] as const;

function marginPreset(label: string, icon: string, vertical: number, horizontal: number) {
  const margins = {
    top: inches(vertical),
    bottom: inches(vertical),
    left: inches(horizontal),
    right: inches(horizontal),
  };
  const preview = [
    `Top: ${vertical}″`,
    `Bottom: ${vertical}″`,
    `Left: ${horizontal}″`,
    `Right: ${horizontal}″`,
  ];
  return { label, icon, margins, preview };
}

export const MARGIN_PRESETS = [
  marginPreset('Normal', 'layout:margins-normal', 1, 1),
  marginPreset('Narrow', 'layout:margins-narrow', 0.5, 0.5),
  marginPreset('Moderate', 'layout:margins-normal', 1, 0.75),
  marginPreset('Wide', 'layout:margins-wide', 1, 2),
];

type Paper = Pick<DocPage, 'width' | 'height'>;

function paperPreset(label: string, width: number, height: number) {
  return { label, width, height, note: `${inchText(width)}″ × ${inchText(height)}″` };
}

export const PAPER_PRESETS = [
  paperPreset('Letter', inches(8.5), inches(11)),
  paperPreset('Legal', inches(8.5), inches(14)),
  paperPreset('Executive', inches(7.25), inches(10.5)),
  paperPreset('A4', millimeters(210), millimeters(297)),
  paperPreset('A5', millimeters(148), millimeters(210)),
  paperPreset('Tabloid', inches(11), inches(17)),
];

export function inchText(points: number, decimals = 2): string {
  return String(Number((points / POINTS_PER_INCH).toFixed(decimals)));
}

export function orientPaper(paper: Paper, landscape: boolean): Paper {
  const short = Math.min(paper.width, paper.height);
  const long = Math.max(paper.width, paper.height);
  return landscape ? { width: long, height: short } : { width: short, height: long };
}

/** Imported paper dimensions may have been rounded to a twip. */
export function samePaper(a: Paper, b: Paper): boolean {
  return Math.abs(a.width - b.width) <= 0.05 && Math.abs(a.height - b.height) <= 0.05;
}

export function sameMargins(a: DocMargins, b: DocMargins): boolean {
  return MARGIN_SIDES.every((side) => a[side] === b[side]);
}

/** The engine requires at least an inch of usable space in each direction. */
export function marginsFit({ width, height }: Paper, margins: DocMargins) {
  const { top, bottom, left, right } = margins;
  return (
    MARGIN_SIDES.every((side) => Number.isFinite(margins[side])) &&
    Math.min(top, bottom, left, right) >= 0 &&
    width - left - right >= POINTS_PER_INCH &&
    height - top - bottom >= POINTS_PER_INCH
  );
}

export function sameColumns(a: DocPage['columns'], b: DocPage['columns'] | null) {
  return (
    (a?.count ?? 1) === (b?.count ?? 1) &&
    (a?.spacing ?? 36) === (b?.spacing ?? 36) &&
    Boolean(a?.line) === Boolean(b?.line) &&
    JSON.stringify(a?.widths) === JSON.stringify(b?.widths) &&
    JSON.stringify(a?.gaps) === JSON.stringify(b?.gaps)
  );
}

export type LayoutPageChanges = Pick<
  DocPageChanges,
  'width' | 'height' | 'margins' | 'color' | 'border' | 'columns' | 'lineNumbers'
>;

function sameBorder(a: DocBorder | null | undefined, b: DocBorder | undefined) {
  return (
    a?.style === b?.style &&
    a?.width === b?.width &&
    a?.offset === b?.offset &&
    Boolean(a?.fromText) === Boolean(b?.fromText) &&
    a?.effect === b?.effect &&
    a?.display === b?.display &&
    (a?.sides === undefined) === (b?.sides === undefined) &&
    MARGIN_SIDES.every(
      (side) =>
        a?.sides?.includes(side) === b?.sides?.includes(side) &&
        (a?.offsets?.[side] ?? a?.offset) === (b?.offsets?.[side] ?? b?.offset),
    ) &&
    a?.color.toLowerCase() === b?.color.toLowerCase()
  );
}

/** Rechoosing the current setup should leave undo and redo available as they were. */
export function changesPage(page: DocPage, changes: LayoutPageChanges): boolean {
  return (
    (changes.lineNumbers !== undefined &&
      (changes.lineNumbers?.restart !== page.lineNumbers?.restart ||
        changes.lineNumbers?.start !== page.lineNumbers?.start ||
        changes.lineNumbers?.countBy !== page.lineNumbers?.countBy ||
        changes.lineNumbers?.distance !== page.lineNumbers?.distance)) ||
    (changes.columns !== undefined && !sameColumns(page.columns, changes.columns)) ||
    (changes.width !== undefined && changes.width !== page.width) ||
    (changes.height !== undefined && changes.height !== page.height) ||
    (changes.margins !== undefined && !sameMargins(changes.margins, page.margins)) ||
    (changes.color !== undefined && changes.color?.toLowerCase() !== page.color?.toLowerCase()) ||
    (changes.border !== undefined && !sameBorder(changes.border, page.border))
  );
}
