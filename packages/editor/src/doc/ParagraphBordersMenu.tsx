// Home › Border Options (DOCS-PARA-101), as Word for the web's: a split button whose main part
// draws the last border chosen, and a menu of ten tiles (each framed while the paragraphs have
// it, and taken off by choosing it again) over Weight, Style, Color and Padding. Those four set
// the line the tiles draw with, and restyle the borders the paragraphs already have, as Word's
// do. Paragraphs have no vertical lines inside them, so Inside Vertical Border is greyed.

import { currentEditor, instanceOf } from '../host.tsx';
import type {
  DocBorder,
  DocBorderStyle,
  Paragraph,
  ParagraphChanges,
} from '@usual-office/core/docs';

import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { IconTiles } from './menus.tsx';
import { wordColorEntries } from './menus.tsx';
import { paragraphTarget } from './paragraphCommands.ts';

type Edge = 'top' | 'bottom' | 'left' | 'right' | 'between';

export const PARAGRAPH_BORDERS = [
  { name: 'Outside Borders', icon: 'border-outside' },
  { name: 'Bottom Border', icon: 'border-bottom' },
  { name: 'Top Border', icon: 'border-top' },
  { name: 'Left Border', icon: 'border-left' },
  { name: 'Right Border', icon: 'border-right' },
  { name: 'No Border', icon: 'border-none' },
  { name: 'All Borders', icon: 'border-all' },
  { name: 'Inside Borders', icon: 'border-inside' },
  { name: 'Inside Horizontal Border', icon: 'border-inside-h' },
  { name: 'Inside Vertical Border', icon: 'border-inside-v' },
] as const;

export type ParagraphBorder = (typeof PARAGRAPH_BORDERS)[number]['name'];

/** Word's weights, in points, as its menu writes them. */
const WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
const STYLES: readonly [DocBorderStyle, string][] = [
  ['single', 'Solid'],
  ['dashed', 'Dashed'],
  ['dotted', 'Dotted'],
  ['double', 'Double'],
];
/** Space between the text and the line, in points. */
const PADDINGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** The line the tiles draw: Word's single black ½ pt line until another is chosen. Each editor
 * has its own; the menus act in the editor the person works in. */
class Pen {
  line: DocBorder = { style: 'single', color: '#000000', width: 0.5, offset: 0 };
}
const penOf = () => instanceOf(currentEditor(), Pen, () => new Pen());

/** The edges a choice draws on the i-th of n paragraphs: Outside's top and bottom on the ends. */
function edgesOf(option: ParagraphBorder, i: number, n: number): Edge[] {
  switch (option) {
    case 'Outside Borders':
      return [
        'left',
        'right',
        ...(i === 0 ? (['top'] as const) : []),
        ...(i === n - 1 ? (['bottom'] as const) : []),
      ];
    case 'All Borders':
      return ['top', 'bottom', 'left', 'right', 'between'];
    case 'Top Border':
      return ['top'];
    case 'Bottom Border':
      return ['bottom'];
    case 'Left Border':
      return ['left'];
    case 'Right Border':
      return ['right'];
    case 'Inside Borders':
    case 'Inside Horizontal Border':
      return ['between'];
    default:
      return [];
  }
}

function isOn(paragraphs: readonly Paragraph[], option: ParagraphBorder) {
  if (option === 'Inside Vertical Border') return false;
  if (option === 'No Border') return paragraphs.every((p) => !p.borders);
  return paragraphs.every((p, i) =>
    edgesOf(option, i, paragraphs.length).every((edge) => p.borders?.[edge] !== undefined),
  );
}

/** A choice of the tiles: drawn with the pen, or taken off when the paragraphs have it. */
export function paragraphBorder(option: ParagraphBorder) {
  const target = paragraphTarget();
  if (!target || option === 'Inside Vertical Border') return;
  const { paragraphs } = target;
  const pen = penOf().line;
  const off = option !== 'No Border' && isOn(paragraphs, option);
  target.perform(
    paragraphs.map((p, i) => {
      let settings: ParagraphChanges;
      if (option === 'No Border') settings = { borders: null };
      else {
        const borders = { ...p.borders };
        const edges = edgesOf(option, i, paragraphs.length);
        for (const edge of edges) {
          if (off) delete borders[edge];
          else borders[edge] = pen;
        }
        // A box is round the paragraphs together: no line inside it, nor across its middle.
        if (option === 'Outside Borders' && !off) {
          delete borders.between;
          if (!edges.includes('top')) delete borders.top;
          if (!edges.includes('bottom')) delete borders.bottom;
        }
        settings = { borders: Object.keys(borders).length === 0 ? null : borders };
      }
      return { type: 'setParagraph', paragraph: p.id, settings };
    }),
  );
}

/** The line the menu shows checked: the paragraph's own, or the pen's when it has none. */
function currentLine(p: Paragraph | undefined): DocBorder {
  const b = p?.borders;
  return b?.top ?? b?.bottom ?? b?.left ?? b?.right ?? b?.between ?? penOf().line;
}

/** Sets the pen, and restyles the borders the paragraphs have, in one change. */
function setLine(change: Partial<DocBorder>) {
  const pen = penOf();
  pen.line = { ...pen.line, ...change };
  const target = paragraphTarget();
  if (!target) return;
  const styled = target.paragraphs.filter((p) => p.borders);
  if (styled.length === 0) return;
  target.perform(
    styled.map((p) => {
      const borders = { ...p.borders };
      for (const edge of ['top', 'bottom', 'left', 'right', 'between'] as const) {
        const line = borders[edge];
        if (line) borders[edge] = { ...line, ...change };
      }
      return { type: 'setParagraph', paragraph: p.id, settings: { borders } };
    }),
  );
}

export function paragraphBordersMenu(onPick: (option: ParagraphBorder) => void): MenuEntry[] {
  const target = paragraphTarget();
  const paragraphs = target?.paragraphs ?? [];
  const line = currentLine(target?.first);
  return [
    { type: 'heading', label: 'Border Options' },
    {
      type: 'custom',
      label: 'Borders',
      render: () => (
        <IconTiles
          label="Borders"
          columns={5}
          tiles={PARAGRAPH_BORDERS.map(({ name, icon }) => ({
            name,
            icon,
            checked: paragraphs.length > 0 && name !== 'No Border' && isOn(paragraphs, name),
            disabled: name === 'Inside Vertical Border',
            run: () => onPick(name),
          }))}
        />
      ),
    },
    { type: 'divider' },
    {
      label: 'Weight',
      icon: 'doc:border-weight',
      submenu: () =>
        WEIGHTS.map((width) => ({
          label: `${width} pt`,
          checked: line.width === width,
          run: () => setLine({ width }),
        })),
    },
    {
      label: 'Style',
      icon: 'border-style',
      submenu: () =>
        STYLES.map(([style, label]) => ({
          label,
          checked: line.style === style,
          run: () => setLine({ style }),
        })),
    },
    {
      label: 'Color',
      icon: 'border-color',
      submenu: () =>
        wordColorEntries((color) => setLine({ color: color ?? '#000000' }), {
          title: 'Border Color',
          none: 'Automatic',
          value: line.color,
        }),
    },
    {
      label: 'Padding',
      icon: 'doc:border-padding',
      submenu: () =>
        PADDINGS.map((offset) => ({
          label: `${offset} pt`,
          checked: line.offset === offset,
          run: () => setLine({ offset }),
        })),
    },
  ];
}
