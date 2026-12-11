// Excel's fill, font, and border palettes: Word's, with the workbook's theme and Excel's More Colors.

import { themeColors } from '@usual-office/core/sheets';
import { type CSSProperties, type PointerEvent, useState } from 'react';

import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import {
  colorEntries as baseColorEntries,
  STANDARD,
  Swatches,
  themeGrid as baseThemeGrid,
} from '../../../editor/ribbon/home/colors.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import type { InScope } from '../../scope.ts';

export { STANDARD, Swatches };
export const themeGrid = () => baseThemeGrid(themeColors());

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
export function openMoreColors(
  scope: InScope,
  value: string | undefined,
  onPick: (color: string) => void,
) {
  openDialog(scope, (close) => <MoreColors value={value} onPick={onPick} close={close} />);
}

export function colorEntries({
  scope,
  ...options
}: {
  scope: InScope;
  value: string | undefined;
  onPick: (color: string | null) => void;
  none: 'No Fill' | 'Automatic' | undefined;
  highlight?: () => void;
}): MenuEntry[] {
  return baseColorEntries({
    ...options,
    theme: themeColors(),
    automaticTop: true,
    eyedropper: false,
    more: (value, onPick) => openMoreColors(scope, value, onPick),
  });
}
