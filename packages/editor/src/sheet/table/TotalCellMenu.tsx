import type { TableView } from '@usual-office/core/sheets';
import { useEditor } from '../editor.tsx';
import { openInsertFunction } from '../ribbon/formulas/InsertFunction.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { TOTAL_FUNCTIONS, totalFormula } from './tableTotals.ts';

export function TotalCellMenu({
  table,
  col,
  input,
}: {
  table: TableView;
  col: number;
  input: string;
}) {
  const editor = useEditor();
  const dropdown = useDropdown();
  const label = `Total for ${table.columns[col - table.range.startCol]?.name}`;
  return (
    <>
      <button
        type="button"
        className="table-total-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={dropdown.open}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => dropdown.toggle(e.currentTarget)}
      >
        ▾
      </button>
      <Dropdown state={dropdown} label={label} className="table-total-menu">
        {() => (
          <div onPointerDown={(e) => e.stopPropagation()}>
            <MenuEntries
              entries={[
                ...TOTAL_FUNCTIONS.map(([name, code]) => {
                  const formula = totalFormula(table, col, code);
                  return {
                    label: name,
                    checked: input === formula,
                    run: () => {
                      editor.apply({
                        type: 'setCell',
                        sheet: editor.sheet,
                        row: table.range.endRow,
                        col,
                        input: formula,
                      });
                      editor.focusGrid();
                    },
                  };
                }),
                { label: 'More Functions...', run: () => openInsertFunction(editor) },
              ]}
            />
          </div>
        )}
      </Dropdown>
    </>
  );
}
