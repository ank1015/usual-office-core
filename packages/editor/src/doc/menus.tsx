// The dropdowns of a document's Home tab, as Word for the web's single-line ribbon has them:
// Clipboard, Highlight (its 15 colours), Font Color (`spec/reference/word/14-font-color.jpg`),
// the Bullet Library (`11`) and the Numbering Library (`12`), each with Word's Multi-Level List
// section, Text Alignment's row of four, Border Options, Line Spacing (`13`) and the Styles
// list (`10`). Paste's own options (`pasteEntries`) are the Paste Options button's and the text
// menu's, as Word's are.

import { showStylePreview } from './styleSelection.ts';
import type { DocState } from './docState.ts';
import { shortcutForLabel } from '../editor/shortcuts.ts';
import { openStyleEditor, openStyles, updateStyle } from './StylePane.tsx';
import { DefineBullet, numberCommands, openParagraph } from './ParagraphDialogs.tsx';
import { type CSSProperties, useContext } from 'react';

import { fontStack } from '../editor/fonts.ts';
import { type MenuEntry, openDialog, shortcutText, Tiles } from '../editor/ribbon/controls.tsx';
import { Icon, type IconRef } from '../editor/ribbon/Icon.tsx';
import { MenuCloseContext } from '../editor/ribbon/menu.tsx';
import {
  openMoreColors,
  STANDARD,
  type Swatch,
  Swatches,
  themeGrid,
} from '../editor/ribbon/home/colors.tsx';
import { BULLETS, type ListPreset, NUMBER_FORMATS, numberLabel } from './lists.ts';
import { applyPreset } from './paragraphCommands.ts';
import type { DocRibbonActions, DocRibbonState, PasteMode, StyleLook } from './ribbonState.ts';

/**
 * Word's Clipboard menu, the one dropdown of the single-line ribbon's clipboard icon: Cut and
 * Copy (greyed with nothing selected), then Paste in its three ways.
 */
export function clipboardEntries(state: DocRibbonState, actions: DocRibbonActions): MenuEntry[] {
  return [
    {
      label: 'Cut',
      icon: 'cut',
      shortcut: shortcutForLabel('Cut'),
      disabled: !state.canCopy,
      run: actions.cut,
    },
    {
      label: 'Copy',
      icon: 'copy',
      shortcut: shortcutForLabel('Copy'),
      disabled: !state.canCopy,
      run: actions.copy,
    },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: shortcutForLabel('Paste'),
      run: () => actions.paste('keep'),
    },
    {
      label: 'Paste Text Only',
      icon: 'paste-values',
      shortcut: shortcutForLabel('Paste formatting or plain text'),
      run: () => actions.paste('text'),
    },
    {
      label: 'Paste With Merge Formatting',
      icon: 'doc:paste-merge',
      run: () => actions.paste('merge'),
    },
  ];
}

/** A row of icon tiles in a menu, as Word's Alignment and Border Options: each named on hover. */
export type IconTile = {
  name: string;
  icon: IconRef;
  /** A tile that is on: Word draws it framed. */
  checked?: boolean | undefined;
  disabled?: boolean | undefined;
  run: () => void;
};

export function IconTiles({
  label,
  tiles,
  columns,
}: {
  label: string;
  tiles: IconTile[];
  columns: number;
}) {
  const close = useContext(MenuCloseContext);
  return (
    <div
      className="doc-icon-tiles"
      role="group"
      aria-label={label}
      style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}
    >
      {tiles.map((tile) => {
        const key = shortcutForLabel(tile.name);
        return (
          <button
            key={tile.name}
            type="button"
            role={tile.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={tile.checked}
            aria-label={tile.name}
            aria-disabled={tile.disabled || undefined}
            tabIndex={-1}
            className="doc-icon-tile"
            data-tip={tile.name}
            data-tip-key={key === undefined ? undefined : shortcutText(key)}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              if (tile.disabled) return;
              close();
              tile.run();
            }}
          >
            <Icon icon={tile.icon} />
          </button>
        );
      })}
    </div>
  );
}

/** Word's Multi-Level List section, under both libraries: its three outlines. */
const MULTILEVEL: { preset: ListPreset; name: string; levels: [string, string, string] }[] = [
  { preset: 'outline', name: '1. / 1.1. / 1.1.1.', levels: ['1.', '1.1.', '1.1.1.'] },
  { preset: 'alternating', name: '1) / a) / i)', levels: ['1)', 'a)', 'i)'] },
  { preset: 'bullets', name: '❖ / ➢ / ▪', levels: ['❖', '➢', '▪'] },
];

function multilevelEntries(): MenuEntry[] {
  return [
    { type: 'heading', label: 'Multi-Level List' },
    {
      type: 'custom',
      label: 'Multi-Level List',
      render: () => (
        <Tiles
          label="Multi-Level List"
          items={MULTILEVEL}
          columns={3}
          className="doc-number-tiles"
          name={(list) => list.name}
          render={(list) => (
            <span className="doc-number">
              {list.levels.map((level, depth) => (
                <span key={level} className="doc-number-line" style={{ paddingLeft: depth * 6 }}>
                  <span>{level}</span>
                </span>
              ))}
            </span>
          )}
          onPick={(list) => applyPreset(list.preset)}
        />
      ),
    },
  ];
}

export function pasteEntries(
  pick: (mode: PasteMode) => void | Promise<void>,
  current?: PasteMode,
  hasText = true,
  hasLink = true,
): MenuEntry[] {
  return [
    { type: 'heading', label: 'Paste Options' },
    ...(hasLink ? [{ label: 'Paste Link', icon: 'insert:link', run: () => pick('link') }] : []),
    {
      label: 'Keep Source Formatting',
      icon: 'paste-formatting',
      shortcut: 'mod+v',
      checked: current === undefined ? undefined : current === 'keep',
      run: () => pick('keep'),
    },
    {
      label: 'Merge Formatting',
      icon: 'doc:paste-merge',
      checked: current === undefined ? undefined : current === 'merge',
      run: () => pick('merge'),
    },
    {
      label: 'Keep Text Only',
      disabled: !hasText,
      icon: 'paste-values',
      shortcut: 'mod+shift+v',
      checked: current === undefined ? undefined : current === 'text',
      run: () => pick('text'),
    },
  ];
}

/** Word's highlight colours, in its rows of five. */
export const HIGHLIGHTS: Swatch[][] = [
  [
    { name: 'Yellow', color: '#ffff00' },
    { name: 'Bright Green', color: '#00ff00' },
    { name: 'Turquoise', color: '#00ffff' },
    { name: 'Pink', color: '#ff00ff' },
    { name: 'Blue', color: '#0000ff' },
  ],
  [
    { name: 'Red', color: '#ff0000' },
    { name: 'Dark Blue', color: '#000080' },
    { name: 'Teal', color: '#008080' },
    { name: 'Green', color: '#008000' },
    { name: 'Violet', color: '#800080' },
  ],
  [
    { name: 'Dark Red', color: '#800000' },
    { name: 'Dark Yellow', color: '#808000' },
    { name: 'Gray 50%', color: '#808080' },
    { name: 'Gray 25%', color: '#c0c0c0' },
    { name: 'Black', color: '#000000' },
  ],
];

export function highlightEntries(onPick: (color: string | null) => void): MenuEntry[] {
  return [
    { type: 'heading', label: 'Highlight Color' },
    {
      type: 'custom',
      label: 'Highlight Colors',
      render: (close) => (
        <Swatches rows={HIGHLIGHTS} value={undefined} onPick={onPick} close={close} />
      ),
    },
    { type: 'divider' },
    { label: 'No Color', icon: 'doc:no-color', run: () => onPick(null) },
  ];
}

/** Word's: Automatic, the theme's colours and their shades, the standard ones, More Colors. */
export function fontColorEntries(
  onPick: (color: string | null) => void,
  value: string | undefined,
): MenuEntry[] {
  return wordColorEntries(onPick, { title: 'Font Color', none: 'Automatic', value });
}

export function wordColorEntries(
  onPick: (color: string | null) => void,
  {
    title,
    none,
    value,
  }: { title: string; none: 'Automatic' | 'No Color'; value?: string | undefined },
): MenuEntry[] {
  return [
    { type: 'heading', label: title },
    {
      label: none,
      icon: none === 'Automatic' ? 'automatic-color' : 'doc:no-color',
      checked: none === 'No Color' ? value === undefined : undefined,
      run: () => onPick(null),
    },
    { type: 'divider' },
    {
      type: 'custom',
      label: 'Theme Colors',
      render: (close) => (
        <Swatches rows={themeGrid()} value={value} onPick={onPick} close={close} />
      ),
    },
    { type: 'divider' },
    { type: 'heading', label: 'Standard Colors' },
    {
      type: 'custom',
      label: 'Standard Colors',
      render: (close) => (
        <Swatches
          rows={[STANDARD.map(([name, color]) => ({ name, color }))]}
          value={value}
          onPick={onPick}
          close={close}
        />
      ),
    },
    { type: 'divider' },
    { label: 'More Colors', icon: 'more-colors', run: () => openMoreColors(value, onPick) },
  ];
}

export function bulletEntries(actions: DocRibbonActions): MenuEntry[] {
  return [
    { type: 'heading', label: 'Bullet Library' },
    {
      type: 'custom',
      label: 'Bullets',
      render: () => (
        <Tiles
          label="Bullets"
          items={BULLETS}
          columns={6}
          className="doc-bullet-tiles"
          name={(bullet) => bullet}
          render={(bullet) => <span className="doc-bullet">{bullet}</span>}
          onPick={(bullet) => actions.setBullet(bullet)}
        />
      ),
    },
    ...multilevelEntries(),
    { type: 'divider' },
    {
      label: 'Define New Bullet',
      run: () => openDialog((close) => <DefineBullet close={close} save={actions.setBullet} />),
    },
    { type: 'divider' },
    { label: 'None', run: () => actions.setBullet(null) },
  ];
}

export function numberingEntries(state: DocRibbonState, actions: DocRibbonActions): MenuEntry[] {
  return [
    { type: 'heading', label: 'Numbering Library' },
    {
      type: 'custom',
      label: 'Number Formats',
      render: () => (
        <Tiles
          label="Number Formats"
          items={NUMBER_FORMATS}
          columns={5}
          className="doc-number-tiles"
          name={(format) => format}
          render={(format) => (
            <span className="doc-number">
              {[1, 2, 3].map((n) => (
                <span key={n} className="doc-number-line">
                  <span>{numberLabel(format, n)}</span>
                </span>
              ))}
            </span>
          )}
          onPick={(format) => actions.setNumbering(format)}
        />
      ),
    },
    ...multilevelEntries(),
    { type: 'divider' },
    { label: 'None', run: () => actions.setNumbering(null) },
    // In a numbered list, what Word's list menu offers for its value.
    ...(state.list?.kind === 'number' ? [{ type: 'divider' } as const, ...numberCommands()] : []),
  ];
}

export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];

export function lineSpacingEntries(state: DocRibbonState, actions: DocRibbonActions): MenuEntry[] {
  const before = (state.spaceBefore ?? 0) > 0;
  const after = (state.spaceAfter ?? 0) > 0;
  return [
    { type: 'heading', label: 'Line Spacing' },
    ...LINE_SPACINGS.map((lines) => ({
      label: String(lines),
      checked: state.lineSpacing === lines,
      run: () => actions.setLineSpacing(lines),
    })),
    { type: 'divider' },
    { label: 'Line Spacing Options', icon: 'parts:settings', run: openParagraph },
    { type: 'divider' },
    {
      label: before ? 'Remove Space Before Paragraph' : 'Add Space Before Paragraph',
      icon: 'doc:space-before',
      run: () => actions.spaceBefore(!before),
    },
    {
      label: after ? 'Remove Space After Paragraph' : 'Add Space After Paragraph',
      icon: 'doc:space-after',
      run: () => actions.spaceAfter(!after),
    },
  ];
}

/** A style's look, for its name in the gallery: its font, colour and marks, at `size` pixels. */
export function lookStyle(look: StyleLook, size: number): CSSProperties {
  return {
    fontFamily: fontStack(look.font),
    fontSize: size,
    color: look.color,
    fontWeight: look.bold ? 700 : undefined,
    fontStyle: look.italic ? 'italic' : undefined,
    letterSpacing: look.letterSpacing === undefined ? undefined : `${look.letterSpacing}pt`,
  };
}

/** How large a style is drawn in the gallery's list: its size, kept from 14 to 22 pixels. */
function listSize(points: number) {
  return Math.min(22, Math.max(14, Math.round(points * 1.2)));
}

export function styleEntries(
  state: DocRibbonState,
  actions: DocRibbonActions,
  docState: DocState,
): MenuEntry[] {
  const entry = (look: StyleLook) => ({
    label: look.displayName ?? look.name,
    shortcut: shortcutForLabel(look.name),
    onPreview: (on: boolean) => showStylePreview(look.name, on, docState),
    checked: state.style === look.name,
    style: lookStyle(look, listSize(look.size)),
    run: () => actions.setStyle(look.name),
  });
  // Word's list: each style, its › for applying it or updating it from the selection; then
  // the Styles pane (See More Styles), a new style, and clearing the selection's formatting.
  return [
    ...state.styles.map((look) => ({
      ...entry(look),
      submenuLabel: look.displayName ?? look.name,
      submenu: [
        {
          label: 'Apply to selection',
          icon: 'doc:style-apply',
          run: () => actions.setStyle(look.name),
        },
        {
          label: 'Update to match selection',
          icon: 'doc:style-update',
          run: () => updateStyle(look.name),
        },
      ],
    })),
    { type: 'divider' },
    { label: 'See More Styles', icon: 'doc:style-more', run: openStyles },
    {
      label: 'Create New Style from Selection',
      icon: 'doc:style-new',
      run: () => openStyleEditor(undefined),
    },
    { label: 'Clear Formatting of Selection', icon: 'clear-formats', run: actions.clearFormatting },
  ];
}
