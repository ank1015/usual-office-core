import { tableStyleCatalog, type TableStylePreset } from '@usual-office/core/sheets';
import type { Editor } from '../editor.tsx';
import { Tiles } from '../ribbon/controls.tsx';
import type { MenuEntry } from '../ribbon/menu.tsx';
import { tableAt } from './tableModel.ts';
import { convertToTable, sheetTables } from './tableActions.ts';
import { presetColor, presetName, tablePalette } from './tableStyles.ts';

export function TableTile({ preset, selected }: { preset: TableStylePreset; selected?: boolean }) {
  const p = tablePalette(preset, presetColor(preset));
  return (
    <span
      className="x-table-tile"
      data-current={selected || undefined}
      style={{ borderColor: p.outline || '#d0d0d0' }}
    >
      <span style={{ background: p.header, borderBottom: p.headerRule || undefined }} />
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          style={{
            background: i % 2 === 0 ? p.band : p.body,
            borderBottom:
              p.grid || p.horizontal || p.stripeRule
                ? '1px solid ' + (p.grid || p.horizontal || p.stripeRule)
                : undefined,
          }}
        />
      ))}
    </span>
  );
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
          <Tiles
            label={title}
            items={[
              ...(family === 'light' && clear ? [null] : []),
              ...catalog.filter((p) => p.family === family),
            ]}
            columns={7}
            name={(p) => (p ? (clear ? 'Table Style ' : '') + presetName(p) : 'None')}
            onPick={pick}
            render={(preset) =>
              preset === null ? (
                <span className="x-table-tile" data-current={inTable?.style.cleared || undefined} />
              ) : (
                <TableTile
                  preset={preset}
                  selected={
                    !inTable?.style.cleared &&
                    inTable?.style.preset?.family === preset.family &&
                    inTable?.style.preset.index === preset.index
                  }
                />
              )
            }
          />
        ),
      },
    ];
  });
}
