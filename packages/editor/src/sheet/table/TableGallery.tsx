import { tableStyleCatalog, type TableStylePreset } from '@usual-office/core/sheets';
import type { KeyboardEvent } from 'react';
import type { Editor } from '../editor.tsx';
import { Tiles } from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { tableAt } from './tableModel.ts';
import { openCreateTable } from '../ribbon/insert/CreateTable.tsx';
import { sheetTables } from './tableActions.ts';
import { presetColor, presetName, presetTooltip, tablePalette } from './tableStyles.ts';

export function TableTile({
  preset,
  selected,
}: {
  preset: TableStylePreset | null;
  selected?: boolean;
}) {
  const p = tablePalette(preset ?? undefined, preset ? presetColor(preset) : '#ffffff', !preset);
  const cells = [0, 1, 2, 3].map((col) => (
    <i key={col} style={{ borderRight: col < 3 && p.grid ? '1px solid ' + p.grid : undefined }} />
  ));
  return (
    <span
      className="x-table-tile"
      data-current={selected || undefined}
      style={{ borderColor: p.outline || '#d0d0d0' }}
    >
      <span
        style={{
          background: p.header,
          color: p.headerText,
          borderBottom: p.headerRule || undefined,
        }}
      >
        {cells}
      </span>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          style={{
            background: i % 2 === 0 ? p.band : p.body,
            color: p.text,
            borderBottom:
              p.grid || p.horizontal || p.stripeRule
                ? '1px solid ' + (p.grid || p.horizontal || p.stripeRule)
                : undefined,
          }}
        >
          {cells}
        </span>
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

export function formatTableEntries(editor: Editor, clear?: () => void): MenuEntry[] {
  const catalog = tableStyleCatalog();
  const { row, col } = editor.selection.active;
  const inTable = tableAt(sheetTables(editor), row, col);
  const pick = (preset: TableStylePreset | null) => {
    if (!preset) {
      clear?.();
      return;
    }
    const color = presetColor(preset);
    if (inTable !== undefined) {
      editor.apply({
        type: 'setTableStyle',
        table: inTable.id,
        style: { ...inTable.style, preset, color, cleared: false },
      });
    } else {
      openCreateTable(editor, { preset, color });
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
              items={[
                ...(family === 'light' && clear ? [null] : []),
                ...catalog.filter((p) => p.family === family),
              ]}
              columns={TABLE_STYLE_COLUMNS}
              name={(p) => (p ? (clear ? 'Table Style ' : '') + presetName(p) : 'None')}
              tooltip={(p) => (p ? presetTooltip(p) : 'None')}
              onPick={pick}
              render={(preset) => (
                <TableTile
                  preset={preset}
                  selected={
                    preset === null
                      ? inTable?.style.cleared === true
                      : !inTable?.style.cleared &&
                        inTable?.style.preset?.family === preset.family &&
                        inTable.style.preset.index === preset.index
                  }
                />
              )}
            />
          </div>
        ),
      },
    ];
  });
}
