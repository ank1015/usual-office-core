// The dropdowns of a document's Home tab, as Word's: Paste's options, Text Highlight Color (its
// 15 colours), Font Color (`spec/reference/word/14-font-color.jpg`), the Bullet Library (`11`),
// the Numbering Library (`12`), Line and Paragraph Spacing (`13`) and the Styles gallery (`10`).

import { showStylePreview } from './styleSelection.ts';
import { shortcutForLabel } from '../editor/shortcuts.ts';
import { openApplyStyles, openStyleEditor, openStyles, updateStyle } from './StylePane.tsx';
import { DefineBullet, numberCommands, openParagraph } from './ParagraphDialogs.tsx';
import type { CSSProperties } from 'react';

import { docView } from './docState.ts';
import { fontStack } from '../editor/fonts.ts';
import { type MenuEntry, openDialog, Tiles } from '../editor/ribbon/controls.tsx';
import {
  openMoreColors,
  STANDARD,
  type Swatch,
  Swatches,
  themeGrid,
} from '../editor/ribbon/home/colors.tsx';
import { BULLETS, NUMBER_FORMATS, numberLabel } from './lists.ts';
import type { DocRibbonActions, DocRibbonState, PasteMode, StyleLook } from './ribbonState.ts';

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
    { type: 'divider' },
    {
      label: 'Define New Bullet…',
      run: () => openDialog((close) => <DefineBullet close={close} save={actions.setBullet} />),
    },
    { type: 'divider' },
    { label: 'None', run: () => actions.setBullet(null) },
  ];
}

export function numberingEntries(actions: DocRibbonActions): MenuEntry[] {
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
    { type: 'divider' },
    { label: 'None', run: () => actions.setNumbering(null) },
    ...numberCommands(),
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
    {
      label: 'Line Spacing Options…',
      run: openParagraph,
    },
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

export function styleEntries(state: DocRibbonState, actions: DocRibbonActions): MenuEntry[] {
  const entry = (look: StyleLook) => ({
    label: look.displayName ?? look.name,
    shortcut: shortcutForLabel(look.name),
    onPreview: (on: boolean) => showStylePreview(look.name, on),
    checked: state.style === look.name,
    style: lookStyle(look, listSize(look.size)),
    run: () => actions.setStyle(look.name),
  });
  return [
    ...state.styles.map((look) => ({
      ...entry(look),
      submenu: [{ label: 'Apply ' + look.name, run: () => actions.setStyle(look.name) }],
    })),
    { type: 'divider' },
    { label: 'See More Styles', submenu: () => docView().styles.map(entry) },
    { label: 'Clear Formatting of Selection', icon: 'clear-formats', run: actions.clearFormatting },
    { label: 'Apply Styles', shortcut: shortcutForLabel('Apply Styles'), run: openApplyStyles },
    { label: 'Styles Pane', shortcut: shortcutForLabel('Styles Pane'), run: openStyles },
    { label: 'Create a Style', run: () => openStyleEditor(undefined) },
    { label: 'Modify Style…', run: () => openStyleEditor(state.style ?? 'Normal') },
    {
      label: 'Update ' + (state.style ?? 'Normal') + ' to Match Selection',
      run: () => updateStyle(state.style ?? 'Normal'),
    },
  ];
}
