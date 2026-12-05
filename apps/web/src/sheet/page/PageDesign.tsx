// A page's Design tab (decision 0022): the page's own look, its body's style (`setPageStyle`):
// its background and text colours, its font, and how wide its content is.

import type { Workbook } from '@usual-office/core';
import { type CSSProperties, useMemo, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { ComboBox, Group, MenuButton, RibbonTab, SplitButton } from '../ribbon/controls.tsx';
import { colorEntries } from '../ribbon/home/colors.tsx';
import { fontName, PAGE_FONTS, toHex } from './pageEditing.ts';

const WIDTHS: { name: string; width: string | null }[] = [
  { name: 'Full', width: null },
  { name: 'Wide', width: '1200px' },
  { name: 'Medium', width: '960px' },
  { name: 'Narrow', width: '720px' },
];

/** The style written on the page's body, as properties; `version` only for memoizing. */
function bodyStyle(workbook: Workbook, sheet: string, _version: number) {
  let html = '';
  try {
    html = workbook.page(sheet).html;
  } catch {
    // Not a page (any more): its ribbon is about to be a sheet's.
  }
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return {
    background: body.style.backgroundColor,
    color: body.style.color,
    font: body.style.fontFamily,
    width: body.style.maxWidth,
  };
}

export function PageDesign() {
  const editor = useEditor();
  const { workbook, sheet, version } = editor;
  const shown = useMemo(() => bodyStyle(workbook, sheet, version), [workbook, sheet, version]);
  const [background, setBackground] = useState('#f2f2f2');
  const [color, setColor] = useState('#002060');

  const style = (styles: Record<string, string | null>) =>
    editor.apply({ type: 'setPageStyle', sheet, styles });

  return (
    <RibbonTab label="Page design">
      <Group name="Colors">
        <SplitButton
          label="Background Color"
          icon="fill-color"
          style={{ '--swatch': background } as CSSProperties}
          onClick={() => style({ 'background-color': background })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: toHex(shown.background),
              none: 'No Fill',
              onPick: (picked) => {
                if (picked !== null) setBackground(picked);
                style({ 'background-color': picked });
              },
            })
          }
        />
        <SplitButton
          label="Text Color"
          icon="font-color"
          style={{ '--swatch': color } as CSSProperties}
          onClick={() => style({ color })}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorEntries({
              value: toHex(shown.color),
              none: 'Automatic',
              onPick: (picked) => {
                if (picked !== null) setColor(picked);
                style({ color: picked });
              },
            })
          }
        />
      </Group>
      <Group name="Font">
        <ComboBox
          label="Font"
          value={fontName(shown.font) || 'Default'}
          width={110}
          menu={() => [
            ...PAGE_FONTS.map(({ name, family }) => ({
              label: name,
              checked: fontName(shown.font) === name,
              style: { fontFamily: family },
              run: () => style({ 'font-family': family }),
            })),
            { type: 'divider' as const },
            {
              label: 'Default',
              checked: shown.font === '',
              run: () => style({ 'font-family': null }),
            },
          ]}
        />
      </Group>
      <Group name="Layout">
        <MenuButton
          label="Width"
          icon="page:width"
          text
          menu={() =>
            WIDTHS.map(({ name, width }) => ({
              label: name,
              checked: shown.width === (width ?? ''),
              run: () =>
                style(
                  width === null
                    ? { 'max-width': null, margin: null }
                    : { 'max-width': width, margin: '0 auto' },
                ),
            }))
          }
        />
      </Group>
    </RibbonTab>
  );
}
