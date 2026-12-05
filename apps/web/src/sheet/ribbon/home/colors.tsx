// Excel's fill, font, and border palettes, with theme and standard swatches and custom colors.

import { themeColors } from '@usual-office/core/sheets';
import { type CSSProperties, type PointerEvent, useState } from 'react';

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

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (rgb: number[]) =>
  '#' + rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');

function toHsv(hex: string) {
  const [r = 0, g = 0, b = 0] = channels(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const diff = max - Math.min(r, g, b);
  const sector =
    diff === 0
      ? 0
      : max === r
        ? (g - b) / diff
        : max === g
          ? (b - r) / diff + 2
          : (r - g) / diff + 4;
  return { hue: ((sector + 6) % 6) * 60, saturation: max === 0 ? 0 : diff / max, brightness: max };
}

function fromHsv({ hue, saturation, brightness }: ReturnType<typeof toHsv>) {
  return hexOf(
    [5, 3, 1].map((n) => {
      const k = (n + hue / 60) % 6;
      return (brightness - brightness * saturation * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
    }),
  );
}

/** The custom picker keeps Hex, RGB, and the saturation/brightness control in sync. */
function MoreColors({
  value,
  onPick,
  close,
}: {
  value: string | undefined;
  onPick: (color: string) => void;
  close: () => void;
}) {
  const initial = value ?? '#ffffff';
  const [hsv, setHsv] = useState(() => toHsv(initial));
  const color = fromHsv(hsv);
  const [hex, setHex] = useState(initial);
  const [rgb, setRgb] = useState(() => channels(initial).map(String));
  const valid =
    /^#[0-9a-f]{6}$/i.test(hex) && rgb.every((c) => /^\d{1,3}$/.test(c) && Number(c) <= 255);
  const setPicker = (next: typeof hsv) => {
    const picked = fromHsv(next);
    setHsv(next);
    setHex(picked);
    setRgb(channels(picked).map(String));
  };
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    setPicker({
      ...hsv,
      saturation: clamp((e.clientX - bounds.left) / bounds.width),
      brightness: clamp(1 - (e.clientY - bounds.top) / bounds.height),
    });
  };

  return (
    <RibbonDialog
      title="Custom Colors"
      className="x-custom-colors"
      close={close}
      action="OK"
      disabled={!valid}
      submit={() => {
        close();
        onPick(color);
      }}
    >
      <div
        className="x-color-gradient"
        role="group"
        aria-label="Saturation and brightness"
        style={{ '--hue': hsv.hue } as CSSProperties}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e);
        }}
      >
        <span style={{ left: `${hsv.saturation * 100}%`, top: `${(1 - hsv.brightness) * 100}%` }} />
      </div>
      <div className="x-color-adjustment">
        <input
          aria-label="Hue"
          className="x-color-hue"
          type="range"
          min={0}
          max={359}
          value={Math.round(hsv.hue)}
          onChange={(e) => setPicker({ ...hsv, hue: e.currentTarget.valueAsNumber })}
        />
        <span
          className="x-color-preview"
          role="img"
          aria-label="Color preview"
          style={{ background: color }}
        />
      </div>
      <div className="x-color-channels">
        <RibbonField label="Hex">
          <input
            value={hex}
            spellCheck={false}
            onChange={(e) => {
              const typed = e.currentTarget.value;
              setHex(typed);
              if (/^#[0-9a-f]{6}$/i.test(typed)) {
                setHsv(toHsv(typed));
                setRgb(channels(typed).map(String));
              }
            }}
          />
        </RibbonField>
        {['Red', 'Green', 'Blue'].map((label, i) => (
          <RibbonField label={label} key={label}>
            <input
              inputMode="numeric"
              value={rgb[i]}
              onChange={(e) => {
                const next = rgb.map((c, index) => (index === i ? e.currentTarget.value : c));
                setRgb(next);
                if (next.every((c) => /^\d{1,3}$/.test(c) && Number(c) <= 255)) {
                  const picked = hexOf(next.map(Number));
                  setHex(picked);
                  setHsv(toHsv(picked));
                }
              }}
            />
          </RibbonField>
        ))}
      </div>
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
  const automatic: MenuEntry = {
    label: 'Automatic',
    icon: <span className="x-automatic-dot" aria-hidden="true" />,
    run: () => onPick(null),
  };
  return [
    ...(none === 'Automatic' ? [automatic, { type: 'divider' } as const] : []),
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
    ...(none !== 'No Fill'
      ? []
      : [
          {
            label: none,
            icon: 'no-fill',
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
  ];
}
