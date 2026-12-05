// Excel's colour dropdown (Fill Color, Font Color, Border Color): "Theme Colors" (the theme's
// ten, each with five lighter and darker), "Standard Colors", then No Fill (Automatic for text),
// More Colors… and Eyedropper. Round swatches, named as Excel names them.

import { themeColors } from '@usual-office/core/sheets';
import { useState } from 'react';

import { openDialog, RibbonDialog, RibbonField } from '../controls.tsx';
import type { MenuEntry } from '../menu.tsx';

/** How each theme colour's five choices are named: by how much lighter or darker they are. */
const SHADES: Record<string, number[]> = {
  'White, Background 1': [-5, -15, -25, -35, -50],
  'Black, Text 1': [50, 35, 25, 15, 5],
  'Light Gray, Background 2': [-10, -25, -50, -75, -90],
};
const ACCENT_SHADES = [80, 60, 40, -25, -50];

export const STANDARD: [string, string][] = [
  ['Dark Red', '#c00000'],
  ['Red', '#ff0000'],
  ['Orange', '#ffc000'],
  ['Yellow', '#ffff00'],
  ['Light Green', '#92d050'],
  ['Green', '#00b050'],
  ['Light Blue', '#00b0f0'],
  ['Blue', '#0070c0'],
  ['Dark Blue', '#002060'],
  ['Purple', '#7030a0'],
];

export type Swatch = { name: string; color: string };

/** The theme's ten colours, then a row for each of their five lighter and darker choices. */
export function themeGrid(): Swatch[][] {
  const theme = themeColors();
  const rows: Swatch[][] = [theme.map(({ name, color }) => ({ name, color }))];
  for (let i = 0; i < 5; i++) {
    rows.push(
      theme.map(({ name, shades }) => {
        const amount = (SHADES[name] ?? ACCENT_SHADES)[i] ?? 0;
        const how = amount > 0 ? `Lighter ${amount}%` : `Darker ${-amount}%`;
        return { name: `${name}, ${how}`, color: shades[i] ?? '#000000' };
      }),
    );
  }
  return rows;
}

/** Rows of round swatches, each a radio item named by its colour. */
export function Swatches({
  rows,
  value,
  onPick,
  close,
}: {
  rows: Swatch[][];
  value: string | undefined;
  onPick: (color: string) => void;
  close: () => void;
}) {
  return (
    <div className="x-swatches">
      {rows.map((row, r) => (
        <div key={r} className="x-swatch-row" data-first={r === 0 || undefined}>
          {row.map(({ name, color }) => (
            <button
              key={name}
              type="button"
              role="menuitemradio"
              aria-label={name}
              aria-checked={value?.toLowerCase() === color}
              tabIndex={-1}
              className="x-swatch"
              style={{ background: color }}
              data-tip={name}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                close();
                onPick(color);
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Asks for any colour, as More Colors… does. */
function MoreColors({
  value,
  onPick,
  close,
}: {
  value: string | undefined;
  onPick: (color: string) => void;
  close: () => void;
}) {
  const [color, setColor] = useState(value ?? '#000000');
  return (
    <RibbonDialog
      title="Colors"
      close={close}
      action="OK"
      submit={() => {
        close();
        onPick(color);
      }}
    >
      <RibbonField label="Color">
        <input type="color" value={color} onChange={(e) => setColor(e.currentTarget.value)} />
      </RibbonField>
      <RibbonField label="Hex">
        <input
          value={color}
          onChange={(e) => {
            const typed = e.currentTarget.value.trim();
            if (/^#[0-9a-f]{6}$/i.test(typed)) setColor(typed.toLowerCase());
          }}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

/** Opens More Colors…, which asks for any colour. */
export function openMoreColors(value: string | undefined, onPick: (color: string) => void) {
  openDialog((close) => <MoreColors value={value} onPick={onPick} close={close} />);
}

/** A colour dropdown's entries. `none` names its reset: "No Fill" or "Automatic". */
export function colorEntries({
  value,
  onPick,
  none,
  highlight,
}: {
  value: string | undefined;
  onPick: (color: string | null) => void;
  none: 'No Fill' | 'Automatic' | undefined;
  /** Fill Color's "Highlight when…", which opens conditional formatting. */
  highlight?: () => void;
}): MenuEntry[] {
  return [
    { type: 'heading', label: 'Theme Colors' },
    {
      type: 'custom',
      label: 'Theme Colors',
      render: (close) => (
        <Swatches rows={themeGrid()} value={value} onPick={onPick} close={close} />
      ),
    },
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
    ...(none === undefined
      ? []
      : [
          {
            label: none,
            icon: none === 'No Fill' ? 'no-fill' : 'automatic-color',
            run: () => onPick(null),
          },
        ]),
    ...(highlight === undefined
      ? []
      : ([
          { type: 'divider' },
          { label: 'Highlight when...', icon: 'cf-highlight', run: highlight },
        ] as MenuEntry[])),
    { type: 'divider' },
    {
      label: 'More Colors...',
      icon: 'more-colors',
      run: () => openMoreColors(value, onPick),
    },
    { type: 'divider' },
    { label: 'Eyedropper', icon: 'eyedropper', disabled: true },
  ];
}
