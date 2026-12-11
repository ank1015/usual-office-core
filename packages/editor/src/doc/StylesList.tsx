import { Select } from '../editor/ribbon/Select.tsx';
import { useObjectMenu, ObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { memo, useState } from 'react';
import { fontStack } from '../editor/fonts.ts';
import { useListedStyles, showStylePreview, type StyleFilter } from './styleSelection.ts';
import type { DocStyle } from '@usual-office/core/docs';
import { useDocView, useDocState } from './docState.ts';
import { openStyleEditor, updateStyle } from './StylePane.tsx';
export default memo(function StylesList() {
  const docState = useDocState();
  const menu = useObjectMenu();
  const [menuStyle, setMenuStyle] = useState<DocStyle>();
  function showOptions(s: DocStyle, x: number, y: number) {
    setMenuStyle(s);
    menu.open(x, y);
  }
  const [filter, setFilter] = useState<StyleFilter>('Recommended');
  const current = useDocView(
    (view) => view.index?.paragraph(view.selection?.focus.paragraph ?? '')?.style ?? 'Normal',
  );
  const name = useDocView(
    (view) => view.styles.find((s) => s.name === current)?.displayName ?? current,
  );
  const styles = useListedStyles(filter);
  return (
    <div className="doc-styles-pane">
      <label>
        Show styles{' '}
        <Select
          label="Show styles"
          value={filter}
          onChange={setFilter}
          options={['Recommended', 'In use', 'All styles'] as const}
        />
      </label>
      <button onClick={() => openStyleEditor(undefined)}>Create a Style</button>
      <div>
        {styles.map((s) => (
          <div
            key={s.name}
            className="doc-style-row"
            onContextMenu={(e) => {
              e.preventDefault();
              showOptions(s, e.clientX, e.clientY);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                showOptions(s, rect.left, rect.bottom);
              }
            }}
          >
            <button
              aria-pressed={current === s.name}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => docState.view().actions?.setStyle(s.name)}
              onPointerEnter={() => showStylePreview(s.name, true, docState)}
              onPointerLeave={() => showStylePreview(s.name, false, docState)}
              style={{
                fontFamily: fontStack(s.font),
                fontWeight: s.bold ? 700 : 400,
                fontStyle: s.italic ? 'italic' : 'normal',
                color: s.color,
              }}
            >
              {s.displayName ?? s.name}
            </button>
            <button
              aria-label={'Options for ' + (s.displayName ?? s.name)}
              aria-haspopup="menu"
              aria-expanded={menu.state.open && menuStyle?.name === s.name}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                showOptions(s, rect.left, rect.bottom);
              }}
            >
              …
            </button>
          </div>
        ))}
      </div>
      {menuStyle && (
        <ObjectMenu
          menu={menu}
          label={'Options for ' + (menuStyle.displayName ?? menuStyle.name)}
          entries={() => [
            {
              label: 'Modify Style…',
              icon: 'doc:style-modify',
              run: () => openStyleEditor(menuStyle.name),
            },
            {
              label: 'Update ' + (menuStyle.displayName ?? menuStyle.name) + ' to Match Selection',
              icon: 'doc:style-update',
              run: () => updateStyle(menuStyle.name),
            },
          ]}
        />
      )}
      <button onClick={() => updateStyle(current)}>Update {name} to Match Selection</button>
    </div>
  );
});
