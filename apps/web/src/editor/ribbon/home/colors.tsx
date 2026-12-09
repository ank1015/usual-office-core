// Excel's colour dropdown (Fill Color, Font Color, Border Color): "Theme Colors" (the theme's
// ten, each with five lighter and darker), "Standard Colors", then No Fill (Automatic for text),
// More Colors… and Eyedropper.

import { openDialog } from '../controls.tsx';
import { CustomColors } from './CustomColors.tsx';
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

export type ThemeSwatch = { name: string; color: string; shades: string[] };

const DEFAULT_THEME: ThemeSwatch[] = [
  {
    name: 'White, Background 1',
    color: '#ffffff',
    shades: ['#f2f2f2', '#d9d9d9', '#bfbfbf', '#a6a6a6', '#808080'],
  },
  {
    name: 'Black, Text 1',
    color: '#000000',
    shades: ['#808080', '#595959', '#404040', '#262626', '#0d0d0d'],
  },
  {
    name: 'Light Gray, Background 2',
    color: '#e7e6e6',
    shades: ['#d0cece', '#afabab', '#767171', '#3b3838', '#181717'],
  },
  {
    name: 'Blue Gray, Text 2',
    color: '#44546a',
    shades: ['#d6dce5', '#adb9ca', '#8497b0', '#333f50', '#222a35'],
  },
  {
    name: 'Blue, Accent 1',
    color: '#4472c4',
    shades: ['#dae3f3', '#b4c7e7', '#8faadc', '#2f5597', '#203864'],
  },
  {
    name: 'Orange, Accent 2',
    color: '#ed7d31',
    shades: ['#fbe5d6', '#f8cbad', '#f4b183', '#c55a11', '#843c0b'],
  },
  {
    name: 'Gray, Accent 3',
    color: '#a5a5a5',
    shades: ['#ededed', '#dbdbdb', '#c9c9c9', '#7c7c7c', '#525252'],
  },
  {
    name: 'Gold, Accent 4',
    color: '#ffc000',
    shades: ['#fff2cc', '#ffe699', '#ffd966', '#bf9000', '#806000'],
  },
  {
    name: 'Blue, Accent 5',
    color: '#5b9bd5',
    shades: ['#deebf7', '#bdd7ee', '#9dc3e6', '#2e75b6', '#1f4e79'],
  },
  {
    name: 'Green, Accent 6',
    color: '#70ad47',
    shades: ['#e2f0d9', '#c5e0b4', '#a9d18e', '#548235', '#385723'],
  },
];

/** The theme's ten colours, then a row for each of their five lighter and darker choices. */
export function themeGrid(theme: ThemeSwatch[] = DEFAULT_THEME): Swatch[][] {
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

/** Rows of swatches, each a radio item named by its colour. */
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

/** Opens More Colors…, which asks for any colour. */
export function openMoreColors(
  value: string | undefined,
  onPick: (color: string) => void,
  onPreview?: (color: string | undefined) => void,
) {
  openDialog((close) => (
    <CustomColors value={value} onPick={onPick} onPreview={onPreview} close={close} />
  ));
}

/** A colour dropdown's entries. `none` names its reset: "No Fill" or "Automatic". */
export function colorEntries({
  value,
  onPick,
  none,
  highlight,
  preview,
  theme,
  automaticTop = false,
  eyedropper = true,
  more = openMoreColors,
}: {
  value: string | undefined;
  onPick: (color: string | null) => void;
  none: 'No Fill' | 'No Color' | 'Automatic' | undefined;
  /** Fill Color's "Highlight when…", which opens conditional formatting. */
  highlight?: () => void;
  /** More Colors…' colour while it is being picked, then `undefined`. */
  preview?: (color: string | undefined) => void;
  theme?: ThemeSwatch[] | undefined;
  automaticTop?: boolean;
  eyedropper?: boolean;
  /** Opens More Colors…; a sheet's is Excel's. */
  more?: typeof openMoreColors;
}): MenuEntry[] {
  const automatic: MenuEntry = {
    label: 'Automatic',
    icon: <span className="x-automatic-dot" aria-hidden="true" />,
    run: () => onPick(null),
  };
  return [
    ...(automaticTop && none === 'Automatic' ? [automatic, { type: 'divider' } as const] : []),
    { type: 'heading', label: 'Theme Colors' },
    {
      type: 'custom',
      label: 'Theme Colors',
      render: (close) => (
        <Swatches rows={themeGrid(theme)} value={value} onPick={onPick} close={close} />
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
    ...(none === undefined || (automaticTop && none === 'Automatic')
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
      run: () => more(value, onPick, preview),
    },
    ...(eyedropper
      ? ([
          { type: 'divider' },
          { label: 'Eyedropper', icon: 'eyedropper', disabled: true },
        ] as MenuEntry[])
      : []),
  ];
}
