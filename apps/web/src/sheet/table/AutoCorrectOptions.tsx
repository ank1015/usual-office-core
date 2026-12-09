import { useEditor } from '../editor.tsx';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from '../gridGeometry.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import type { useGridViewport } from '../useGridViewport.ts';

export function AutoCorrectOptions({
  rows,
  cols,
  view,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
}) {
  const editor = useEditor();
  const notice = editor.tableExpansion;
  const menu = useDropdown();
  if (!notice || notice.sheet !== editor.sheet) return null;
  const { x, y } = view;
  const right = ROW_HEADER + cols.offset(notice.at.col + 1) - x.logical;
  const bottom = COLUMN_HEADER + rows.offset(notice.at.row + 1) - y.logical;
  if (right < ROW_HEADER || bottom < COLUMN_HEADER || right > x.size || bottom > y.size)
    return null;

  return (
    <div className="paste-options-layer" onPointerDown={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="paste-options"
        aria-label="AutoCorrect Options"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        style={{
          left: x.native + Math.min(right + 3, x.size - 43),
          top: y.native + Math.min(bottom + 3, y.size - 31),
        }}
        onClick={(event) => menu.toggle(event.currentTarget)}
      >
        <Icon icon="undo" size={16} />
        <Icon icon="chevron-down" size={10} />
      </button>
      <Dropdown state={menu} label="AutoCorrect Options">
        {() => (
          <MenuEntries
            entries={[
              {
                label: 'Undo Table AutoExpansion',
                run: () => {
                  editor.apply(notice.undo);
                  editor.focusGrid();
                },
              },
            ]}
          />
        )}
      </Dropdown>
    </div>
  );
}
