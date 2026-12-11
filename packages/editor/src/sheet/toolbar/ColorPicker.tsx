// The colour picker of text colour, fill colour, border colour and tab colour: Sheets'
// palette, a reset, and a custom colour.

import { useRef } from 'react';

import { MenuDivider, MenuItem } from './tools.tsx';

/** Sheets' palette: a row of greys, a row of bright colours, then their shades. */
export const PALETTE: string[][] = [
  [
    '#000000',
    '#434343',
    '#666666',
    '#999999',
    '#b7b7b7',
    '#cccccc',
    '#d9d9d9',
    '#efefef',
    '#f3f3f3',
    '#ffffff',
  ],
  [
    '#980000',
    '#ff0000',
    '#ff9900',
    '#ffff00',
    '#00ff00',
    '#00ffff',
    '#4a86e8',
    '#0000ff',
    '#9900ff',
    '#ff00ff',
  ],
  [
    '#e6b8af',
    '#f4cccc',
    '#fce5cd',
    '#fff2cc',
    '#d9ead3',
    '#d0e0e3',
    '#c9daf8',
    '#cfe2f3',
    '#d9d2e9',
    '#ead1dc',
  ],
  [
    '#dd7e6b',
    '#ea9999',
    '#f9cb9c',
    '#ffe599',
    '#b6d7a8',
    '#a2c4c9',
    '#a4c2f4',
    '#9fc5e8',
    '#b4a7d6',
    '#d5a6bd',
  ],
  [
    '#cc4125',
    '#e06666',
    '#f6b26b',
    '#ffd966',
    '#93c47d',
    '#76a5af',
    '#6d9eeb',
    '#6fa8dc',
    '#8e7cc3',
    '#c27ba0',
  ],
  [
    '#a61c00',
    '#cc0000',
    '#e69138',
    '#f1c232',
    '#6aa84f',
    '#45818e',
    '#3c78d8',
    '#3d85c6',
    '#674ea7',
    '#a64d79',
  ],
  [
    '#85200c',
    '#990000',
    '#b45f06',
    '#bf9000',
    '#38761d',
    '#134f5c',
    '#1155cc',
    '#0b5394',
    '#351c75',
    '#741b47',
  ],
  [
    '#5b0f00',
    '#660000',
    '#783f04',
    '#7f6000',
    '#274e13',
    '#0c343d',
    '#1c4587',
    '#073763',
    '#20124d',
    '#4c1130',
  ],
];

/**
 * The picker's content, inside a `PopupTool` with `role="dialog"`. Each swatch is a button
 * named by its colour (`#ff0000`); `value` is the colour now set, marked pressed. `onPick` is
 * given a colour, or `null` for Reset.
 */
export function ColorPicker({
  value,
  onPick,
  resetLabel = 'Reset',
}: {
  value: string | undefined;
  onPick: (color: string | null) => void;
  resetLabel?: string;
}) {
  const custom = useRef<HTMLInputElement>(null);
  return (
    <div className="color-picker">
      <MenuItem onSelect={() => onPick(null)}>{resetLabel}</MenuItem>
      <MenuDivider />
      <div className="swatches">
        {PALETTE.map((row) => (
          <div key={row[0]} className="swatch-row">
            {row.map((color) => (
              <button
                key={color}
                type="button"
                className="swatch"
                data-focusable
                tabIndex={-1}
                aria-label={color}
                aria-pressed={value?.toLowerCase() === color}
                style={{ background: color }}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => onPick(color)}
              />
            ))}
          </div>
        ))}
      </div>
      <MenuDivider />
      <MenuItem onSelect={() => custom.current?.click()}>Custom…</MenuItem>
      <input
        ref={custom}
        type="color"
        className="custom-color"
        aria-label="Custom color"
        tabIndex={-1}
        defaultValue={value ?? '#000000'}
        onChange={(e) => onPick(e.currentTarget.value)}
      />
    </div>
  );
}
