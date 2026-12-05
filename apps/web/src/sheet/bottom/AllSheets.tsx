// The list of all sheets (☰), hidden ones too: choosing one opens it, showing it first if hidden.

import { useEditor } from '../editor.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../ribbon/menu.tsx';

export function AllSheets() {
  const editor = useEditor();
  const menu = useDropdown();
  return (
    <>
      <button
        type="button"
        className="x-bar-button"
        aria-label="All sheets"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        data-tip="All Sheets"
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <Icon icon="all-sheets" size={16} />
      </button>
      <Dropdown state={menu} label="All sheets" className="all-sheets">
        {() => (
          <MenuEntries
            entries={editor.sheets.map(({ id, name, hidden }) => ({
              label: name,
              checked: id === editor.sheet,
              ...(hidden
                ? { ariaLabel: `${name} (hidden)`, style: { color: 'var(--x-disabled)' } }
                : {}),
              run: () => {
                if (hidden && !editor.apply({ type: 'showSheet', sheet: id })) return;
                editor.openSheet(id);
              },
            }))}
          />
        )}
      </Dropdown>
    </>
  );
}
