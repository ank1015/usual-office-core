// A page's Home tab (decision 0022): Edit mode and deleting what is selected, undo and redo,
// then the selected element's look, as a sheet's Home changes cells': its font, size, bold,
// italic, underline and colours, how its text is aligned, its padding and its corners. Each
// change is one `setElementStyle`; the ribbon shows the element as the page computes it.

import { type CSSProperties, useState } from 'react';

import { useEditor } from '../editor.tsx';
import {
  Button,
  ComboBox,
  Group,
  Joined,
  MenuButton,
  RibbonTab,
  SplitButton,
} from '../ribbon/controls.tsx';
import { colorEntries } from '../ribbon/home/colors.tsx';
import { parseSize } from '../ribbon/home/format.ts';
import { fontName, PAGE_FONTS, pixels, toHex } from './pageEditing.ts';
import { setPageView, usePageView } from './pageView.ts';

const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64];

const PADDINGS: [string, string][] = [
  ['None', '0'],
  ['Small', '8px'],
  ['Medium', '16px'],
  ['Large', '32px'],
];

const CORNERS: [string, string][] = [
  ['None', '0'],
  ['Small', '4px'],
  ['Medium', '8px'],
  ['Large', '16px'],
  ['Round', '999px'],
];

const ALIGNMENTS = [
  { label: 'Align Left', icon: 'align-left', value: 'left' },
  { label: 'Center', icon: 'align-center', value: 'center' },
  { label: 'Align Right', icon: 'align-right', value: 'right' },
] as const;

/** `0` and `0px` are one length. */
const sameLength = (a: string | undefined, b: string) =>
  (a === '0px' ? '0' : a) === (b === '0px' ? '0' : b);

export function PageHome() {
  const editor = useEditor();
  const { edit, selected } = usePageView();
  // What the main parts of Text Color and Fill Color apply: the last chosen, as Excel's.
  const [textColor, setTextColor] = useState('#ff0000');
  const [fill, setFill] = useState('#ffff00');
  const none = selected === undefined;
  const styles = selected?.styles ?? {};

  const style = (changes: Record<string, string | null>) => {
    if (selected === undefined) return;
    editor.apply({
      type: 'setElementStyle',
      sheet: editor.sheet,
      element: selected.id,
      styles: changes,
    });
  };

  const size = pixels(styles['font-size']);
  const bold = Number(styles['font-weight'] ?? 400) >= 600;
  const italic = styles['font-style'] === 'italic';
  const underline = (styles['text-decoration-line'] ?? '').includes('underline');
  const align = styles['text-align'];
  const alignment = align === 'start' ? 'left' : align === 'end' ? 'right' : align;
  const padding = ['top', 'right', 'bottom', 'left'].map((side) => styles[`padding-${side}`]);

  return (
    <RibbonTab label="Page formatting">
      <Group name="Edit">
        <Button
          label="Edit Page"
          icon="page:edit"
          text
          pressed={edit}
          keywords={['select', 'edit mode', 'visual']}
          onClick={() => setPageView({ edit: !edit })}
        />
        <Button
          label="Delete Element"
          icon="insert:delete"
          disabled={none}
          onClick={() => {
            if (selected === undefined) return;
            if (editor.apply({ type: 'removeElement', sheet: editor.sheet, element: selected.id }))
              setPageView({ selected: undefined });
          }}
        />
      </Group>
      <Group name="Undo">
        <Button
          label="Undo"
          icon="undo"
          shortcut="mod+z"
          disabled={!editor.canUndo}
          onClick={editor.undo}
        />
        <Button
          label="Redo"
          icon="redo"
          shortcut="mod+y"
          disabled={!editor.canRedo}
          onClick={editor.redo}
        />
      </Group>
      <Group name="Font">
        <Joined>
          <ComboBox
            label="Font"
            value={fontName(styles['font-family'])}
            width={110}
            disabled={none}
            menu={() =>
              PAGE_FONTS.map(({ name, family }) => ({
                label: name,
                checked: fontName(styles['font-family']) === name,
                style: { fontFamily: family },
                run: () => style({ 'font-family': family }),
              }))
            }
          />
          <ComboBox
            label="Font Size"
            value={size === undefined ? '' : String(size)}
            width={56}
            disabled={none}
            menu={() =>
              SIZES.map((s) => ({
                label: String(s),
                checked: s === size,
                run: () => style({ 'font-size': `${s}px` }),
              }))
            }
            onCommit={(text) => {
              const typed = parseSize(text);
              if (typed !== undefined) style({ 'font-size': `${typed}px` });
            }}
          />
        </Joined>
        <Button
          label="Bold"
          icon="bold"
          disabled={none}
          pressed={bold}
          onClick={() => style({ 'font-weight': bold ? '400' : '700' })}
        />
        <Button
          label="Italic"
          icon="italic"
          disabled={none}
          pressed={italic}
          onClick={() => style({ 'font-style': italic ? 'normal' : 'italic' })}
        />
        <Button
          label="Underline"
          icon="underline"
          disabled={none}
          pressed={underline}
          onClick={() => style({ 'text-decoration-line': underline ? 'none' : 'underline' })}
        />
        <SplitButton
          label="Fill Color"
          icon="fill-color"
          disabled={none}
          arrowDisabled={none}
          style={{ '--swatch': fill } as CSSProperties}
          onClick={() => style({ 'background-color': fill })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: toHex(styles['background-color']),
              none: 'No Fill',
              onPick: (color) => {
                if (color !== null) setFill(color);
                style({ 'background-color': color });
              },
            })
          }
        />
        <SplitButton
          label="Text Color"
          icon="font-color"
          disabled={none}
          arrowDisabled={none}
          style={{ '--swatch': textColor } as CSSProperties}
          onClick={() => style({ color: textColor })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: toHex(styles['color']),
              none: 'Automatic',
              onPick: (color) => {
                if (color !== null) setTextColor(color);
                style({ color });
              },
            })
          }
        />
      </Group>
      <Group name="Paragraph">
        {ALIGNMENTS.map(({ label, icon, value }) => (
          <Button
            key={value}
            label={label}
            icon={icon}
            disabled={none}
            pressed={!none && alignment === value}
            onClick={() => style({ 'text-align': value })}
          />
        ))}
      </Group>
      <Group name="Spacing">
        <MenuButton
          label="Padding"
          icon="page:padding"
          text
          disabled={none}
          menu={() =>
            PADDINGS.map(([name, value]) => ({
              label: name,
              checked: padding.every((side) => sameLength(side, value)),
              run: () => style({ padding: value }),
            }))
          }
        />
        <MenuButton
          label="Corners"
          icon="page:corners"
          text
          disabled={none}
          menu={() =>
            CORNERS.map(([name, value]) => ({
              label: name,
              checked: sameLength(styles['border-radius'], value),
              run: () => style({ 'border-radius': value }),
            }))
          }
        />
      </Group>
    </RibbonTab>
  );
}
