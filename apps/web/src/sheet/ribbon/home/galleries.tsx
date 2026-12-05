// Home's galleries: Cell Styles (39), each tile drawn in its style, in Excel's sections; and
// Format As Table, the Light, Medium and Dark table styles.

import {
  type CellStyle,
  cellStyleCatalog,
  tableStyleCatalog,
  type TableStylePreset,
} from '@usual-office/core/sheets';
import type { CSSProperties, KeyboardEvent } from 'react';

import type { Editor } from '../../editor.tsx';
import { convertToTable, sheetTables } from '../../table/tableActions.ts';
import { tableAt } from '../../table/tableModel.ts';
import { Tiles } from '../controls.tsx';
import type { MenuEntry } from '../menu.tsx';
import { eachRange } from './format.ts';

const ACCENTS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];

const mix = (color: string, amount: number) => {
  const c = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  const m = c.map((v) => Math.round(255 + (v - 255) * amount));
  return `rgb(${m.join(' ')})`;
};

/** What a style's tile is called and how it looks: as Excel draws it. */
function styleTile(style: CellStyle): { name: string; look: CSSProperties } {
  switch (style.type) {
    case 'normal':
      return { name: 'Normal', look: {} };
    case 'bad':
      return { name: 'Bad', look: { background: '#ffc7ce', color: '#9c0006' } };
    case 'good':
      return { name: 'Good', look: { background: '#c6efce', color: '#006100' } };
    case 'neutral':
      return { name: 'Neutral', look: { background: '#ffeb9c', color: '#9c5700' } };
    case 'calculation':
      return {
        name: 'Calculation',
        look: {
          background: '#f2f2f2',
          color: '#fa7d00',
          fontWeight: 700,
          outline: '1px solid #7f7f7f',
        },
      };
    case 'checkCell':
      return {
        name: 'Check Cell',
        look: {
          background: '#a5a5a5',
          color: '#fff',
          fontWeight: 700,
          outline: '3px double #3f3f3f',
        },
      };
    case 'explanatoryText':
      return { name: 'Explanatory Text', look: { color: '#7f7f7f', fontStyle: 'italic' } };
    case 'input':
      return {
        name: 'Input',
        look: { background: '#ffcc99', color: '#3f3f76', outline: '1px solid #7f7f7f' },
      };
    case 'linkedCell':
      return {
        name: 'Linked Cell',
        look: { color: '#fa7d00', borderBottom: '3px double #ff8001' },
      };
    case 'note':
      return { name: 'Note', look: { background: '#ffffcc', outline: '1px solid #b2b2b2' } };
    case 'output':
      return {
        name: 'Output',
        look: {
          background: '#f2f2f2',
          color: '#3f3f3f',
          fontWeight: 700,
          outline: '1px solid #3f3f3f',
        },
      };
    case 'warningText':
      return { name: 'Warning Text', look: { color: '#ff0000' } };
    case 'heading1':
      return {
        name: 'Heading 1',
        look: {
          color: '#44546a',
          fontWeight: 700,
          fontSize: '1.3em',
          borderBottom: '3px solid #4472c4',
        },
      };
    case 'heading2':
      return {
        name: 'Heading 2',
        look: {
          color: '#44546a',
          fontWeight: 700,
          fontSize: '1.15em',
          borderBottom: '3px solid #a2b8e1',
        },
      };
    case 'heading3':
      return {
        name: 'Heading 3',
        look: { color: '#44546a', fontWeight: 700, borderBottom: '2px solid #b4c6e7' },
      };
    case 'heading4':
      return { name: 'Heading 4', look: { color: '#44546a', fontWeight: 700 } };
    case 'title':
      return {
        name: 'Title',
        look: {
          color: '#44546a',
          fontSize: '1.55em',
          fontFamily: '"Calibri Light", Calibri, Carlito, sans-serif',
        },
      };
    case 'total':
      return {
        name: 'Total',
        look: {
          color: '#000',
          fontWeight: 700,
          borderTop: '1px solid #4472c4',
          borderBottom: '3px double #4472c4',
        },
      };
    case 'accent': {
      const base = ACCENTS[style.accent - 1] ?? '#4472c4';
      return style.tint === 100
        ? { name: `Accent${style.accent}`, look: { background: base, color: '#fff' } }
        : {
            name: `${style.tint}% - Accent${style.accent}`,
            look: { background: mix(base, style.tint / 100), color: '#000' },
          };
    }
    case 'comma':
      return { name: 'Comma', look: {} };
    case 'commaZero':
      return { name: 'Comma [0]', look: {} };
    case 'currency':
      return { name: 'Currency', look: {} };
    case 'currencyZero':
      return { name: 'Currency [0]', look: {} };
    case 'percent':
      return { name: 'Percent', look: {} };
  }
}

const SECTIONS: [string, CellStyle['type'][], number][] = [
  ['Good, Bad and Neutral', ['normal', 'bad', 'good', 'neutral'], 6],
  [
    'Data and Model',
    [
      'calculation',
      'checkCell',
      'explanatoryText',
      'input',
      'linkedCell',
      'note',
      'output',
      'warningText',
    ],
    6,
  ],
  ['Titles and Headings', ['heading1', 'heading2', 'heading3', 'heading4', 'title', 'total'], 6],
  ['Themed Cell Styles', ['accent'], 6],
  ['Number Format', ['comma', 'commaZero', 'currency', 'currencyZero', 'percent'], 6],
];

export function cellStylesEntries(editor: Editor): MenuEntry[] {
  const catalog = cellStyleCatalog();
  return SECTIONS.flatMap(([title, types, columns], i): MenuEntry[] => [
    ...(i === 0 ? [] : [{ type: 'divider' } as const]),
    { type: 'heading', label: title },
    {
      type: 'custom',
      label: title,
      render: () => (
        <Tiles
          label={title}
          className="x-style-tiles"
          items={catalog.filter((s) => types.includes(s.type))}
          columns={columns}
          name={(s) => styleTile(s).name}
          onPick={(style) =>
            eachRange(editor, (range) => [
              { type: 'applyCellStyle', sheet: editor.sheet, range, style },
            ])
          }
          render={(s) => {
            const { name, look } = styleTile(s);
            return (
              <span className="x-style-tile" style={look}>
                {name}
              </span>
            );
          }}
        />
      ),
    },
  ]);
}

/** A table style's colour: Excel's styles go through None, then the six accents, in turn. */
function presetColor(preset: TableStylePreset) {
  const slot = (preset.index - 1) % 7;
  return slot === 0 ? '#5b5b5b' : (ACCENTS[slot - 1] ?? '#4472c4');
}

function presetName(preset: TableStylePreset) {
  const family = preset.family[0]?.toUpperCase() + preset.family.slice(1);
  return `${family} ${preset.index}`;
}

/** A small table drawn in the style: its header and banded rows. */
function TableTile({ preset }: { preset: TableStylePreset }) {
  const color = presetColor(preset);
  const header =
    preset.family === 'light' ? 'transparent' : preset.family === 'medium' ? color : '#262626';
  const band =
    preset.family === 'dark' ? mix(color, 0.85) : mix(color, preset.family === 'light' ? 0.2 : 0.3);
  return (
    <span className="x-table-tile" style={{ borderColor: color }}>
      <span style={{ background: header, borderBottom: `1px solid ${color}` }} />
      {[0, 1, 2, 3].map((i) => (
        <span key={i} style={{ background: i % 2 === 0 ? band : 'transparent' }} />
      ))}
    </span>
  );
}

const TABLE_STYLE_COLUMNS = 7;

function navigateTableStyles(event: KeyboardEvent<HTMLDivElement>) {
  const movement: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -TABLE_STYLE_COLUMNS,
    ArrowDown: TABLE_STYLE_COLUMNS,
  };
  const offset = movement[event.key];
  const menu = event.currentTarget.closest('[popover]');
  if (offset === undefined || menu === null) return;
  const tiles = Array.from(menu.querySelectorAll<HTMLButtonElement>('.x-tile'));
  const index = tiles.findIndex((tile) => tile === event.target);
  if (index === -1) return;
  event.preventDefault();
  event.stopPropagation();
  const next = index + offset;
  if (next >= 0) tiles[Math.min(next, tiles.length - 1)]?.focus();
}

export function formatTableEntries(editor: Editor): MenuEntry[] {
  const catalog = tableStyleCatalog();
  const { row, col } = editor.selection.active;
  const inTable = tableAt(sheetTables(editor), row, col);
  const pick = (preset: TableStylePreset) => {
    const color = presetColor(preset);
    if (inTable !== undefined) {
      editor.apply({ type: 'setTableStyle', table: inTable.id, style: { preset, color } });
    } else {
      convertToTable(editor, { preset, color });
    }
    editor.focusGrid();
  };
  return (['light', 'medium', 'dark'] as const).flatMap((family, i): MenuEntry[] => {
    const title = family[0]?.toUpperCase() + family.slice(1);
    return [
      ...(i === 0 ? [] : [{ type: 'divider' } as const]),
      { type: 'heading', label: title },
      {
        type: 'custom',
        label: title,
        render: () => (
          <div onKeyDown={navigateTableStyles}>
            <Tiles
              label={title}
              items={catalog.filter((p) => p.family === family)}
              columns={TABLE_STYLE_COLUMNS}
              name={presetName}
              onPick={pick}
              render={(preset) => <TableTile preset={preset} />}
            />
          </div>
        ),
      },
    ];
  });
}
