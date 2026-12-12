// The Font box's list, as Excel's (34): "Most Recently Used", with the theme's fonts tagged
// Headings and Body, then "Office Fonts"; each section can be folded, each font is drawn in
// itself.

import { DEFAULT_FONT, fontStack } from '../../cellStyle.ts';
import type { Editor } from '../../editor.tsx';
import { type MenuEntry, MenuItemView } from '../../../editor/ribbon/menu.tsx';
import { formatSelection } from './format.ts';
import { perEditorStore, useSheetScope, useStore } from '../../scope.ts';

/** The theme's fonts: the body font is the cells' default. */
export const BODY_FONT = DEFAULT_FONT;
export const HEADINGS_FONT = 'Calibri Light';

export const OFFICE_FONTS = [
  'Arial',
  'Arial Black',
  'Calibri',
  'Calibri Light',
  'Cambria',
  'Candara',
  'Century Gothic',
  'Comic Sans MS',
  'Consolas',
  'Constantia',
  'Corbel',
  'Courier New',
  'Georgia',
  'Inter',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

/** What the Font box shows: the body font as "Calibri (Body)" when none is set. */
export function fontDisplayName(family: string | undefined) {
  return family === undefined ? `${BODY_FONT} (Body)` : family;
}

// Which sections are folded, kept while the editor is open: each editor's own.
const foldedOf = perEditorStore(() => ({ recent: false, office: true }));

function Section({
  title,
  open,
  onToggle,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="x-font-section"
      aria-expanded={open}
      data-focusable
      tabIndex={-1}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onToggle}
    >
      <span>{title}</span>
      <span className="x-font-chevron" data-direction={open ? 'up' : 'down'} aria-hidden="true" />
    </button>
  );
}

/**
 * The list: `isCurrent` says which font is chosen (`null` is the theme's body font, the cells'
 * default), and `onPick` is given the one chosen.
 */
function FontList({
  isCurrent,
  onPick,
}: {
  isCurrent: (family: string | null) => boolean;
  onPick: (family: string | null) => void;
}) {
  const folded = foldedOf(useSheetScope());
  const state = useStore(folded);
  const fold = (key: keyof typeof state) => folded.set({ ...state, [key]: !state[key] });
  const item = (name: string, family: string | null, note?: string) => (
    <MenuItemView
      key={`${name}${note ?? ''}`}
      entry={{
        label: name,
        ariaLabel: name,
        note,
        icon: <span className="x-font-chevron" aria-hidden="true" />,
        checked: isCurrent(family),
        style: { fontFamily: fontStack(name) },
        run: () => onPick(family),
      }}
    />
  );
  return (
    <>
      <Section title="Most Recently Used" open={!state.recent} onToggle={() => fold('recent')} />
      {state.recent ? null : (
        <>
          {item(HEADINGS_FONT, HEADINGS_FONT, 'Headings')}
          {item(BODY_FONT, null, 'Body')}
        </>
      )}
      <Section title="Office Fonts" open={!state.office} onToggle={() => fold('office')} />
      {state.office ? null : OFFICE_FONTS.map((name) => item(name, name))}
    </>
  );
}

/** The Font box's list for any editor: a document's (`doc/DocHome.tsx`) as a sheet's. */
export function fontListEntries(
  isCurrent: (family: string | null) => boolean,
  onPick: (family: string | null) => void,
): MenuEntry[] {
  return [
    {
      type: 'custom',
      label: 'Fonts',
      render: () => <FontList isCurrent={isCurrent} onPick={onPick} />,
    },
  ];
}

export function fontEntries(editor: Editor, current: string | undefined): MenuEntry[] {
  return fontListEntries(
    (family) => (family === null ? current === undefined : current === family),
    (family) => formatSelection(editor, { fontFamily: family }),
  );
}
