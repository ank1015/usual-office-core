import { type CSSProperties, type PointerEvent, useEffect, useState } from 'react';

import { RibbonDialog, RibbonField } from '../controls.tsx';

type RGB = [number, number, number];
type HSV = { hue: number; saturation: number; brightness: number };

const CHANNELS = ['Red', 'Green', 'Blue'] as const;
const clamp = (value: number, max = 1) => Math.max(0, Math.min(max, value));

function fromHex(hex: string): RGB {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)) as RGB;
}

function asHex(rgb: RGB): string {
  return (
    '#' +
    rgb
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function fromRgb([r, g, b]: RGB, previousHue = 0): HSV {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let hue = previousHue;
  if (delta) {
    const sector =
      max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    hue = (sector * 60 + 360) % 360;
  }
  return { hue, saturation: max ? delta / max : 0, brightness: max / 255 };
}

function asRgb({ hue, saturation, brightness }: HSV): RGB {
  return [5, 3, 1].map((offset) => {
    const sector = (offset + hue / 60) % 6;
    return Math.round(255 * brightness * (1 - saturation * clamp(Math.min(sector, 4 - sector))));
  }) as RGB;
}

function validHex(text: string): string | undefined {
  const hex = text.trim().replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? '#' + hex.toUpperCase() : undefined;
}

export function CustomColors({
  value,
  onPick,
  onPreview,
  close,
}: {
  value: string | undefined;
  onPick: (color: string) => void;
  /** Each colour while it is being picked, then `undefined` when the dialog closes. */
  onPreview?: ((color: string | undefined) => void) | undefined;
  close: () => void;
}) {
  const original = validHex(value ?? '') ?? '#000000';
  const [color, setColor] = useState(() => fromRgb(fromHex(original)));
  const [draft, setDraft] = useState<{ field: string; text: string }>();
  const rgb = asRgb(color);
  const hex = asHex(rgb);
  useEffect(() => {
    onPreview?.(hex);
  }, [hex, onPreview]);
  useEffect(() => () => onPreview?.(undefined), [onPreview]);
  const invalid =
    draft !== undefined &&
    (draft.field === 'Hex' ? !validHex(draft.text) : !/^\d{1,3}$/.test(draft.text));
  const show = (field: string, fallback: string | number) =>
    draft?.field === field ? draft.text : fallback;

  function pickPoint(event: PointerEvent<HTMLButtonElement>) {
    const square = event.currentTarget.getBoundingClientRect();
    setDraft(undefined);
    setColor({
      ...color,
      saturation: clamp((event.clientX - square.left) / square.width),
      brightness: clamp(1 - (event.clientY - square.top) / square.height),
    });
  }

  return (
    <RibbonDialog
      title="Custom Colors"
      className="x-custom-colors"
      close={close}
      action="OK"
      disabled={invalid}
      submit={() => {
        close();
        onPick(hex);
      }}
    >
      <button
        type="button"
        aria-label="Color spectrum"
        className="x-color-spectrum"
        style={{ '--color-hue': color.hue } as CSSProperties}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pickPoint(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) pickPoint(event);
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.01;
          const horizontal = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          const vertical = event.key === 'ArrowDown' ? -1 : event.key === 'ArrowUp' ? 1 : 0;
          if (!horizontal && !vertical) return;
          event.preventDefault();
          setColor({
            ...color,
            saturation: clamp(color.saturation + horizontal * step),
            brightness: clamp(color.brightness + vertical * step),
          });
        }}
      >
        <span
          style={{ left: `${color.saturation * 100}%`, top: `${(1 - color.brightness) * 100}%` }}
        />
      </button>
      <RibbonField label="Hue">
        <input
          className="x-color-hue"
          type="range"
          min="0"
          max="359"
          value={Math.min(359, Math.round(color.hue))}
          onChange={(event) => setColor({ ...color, hue: Number(event.target.value) })}
        />
      </RibbonField>
      <div className="x-color-preview" aria-label="Color preview" style={{ background: hex }} />
      <RibbonField label="Hex">
        <input
          autoFocus
          spellCheck={false}
          value={show('Hex', hex)}
          onBlur={() => setDraft(undefined)}
          onChange={(event) => {
            const text = event.target.value;
            setDraft({ field: 'Hex', text });
            const typed = validHex(text);
            if (typed) setColor(fromRgb(fromHex(typed), color.hue));
          }}
        />
      </RibbonField>
      <div className="x-color-channels">
        {CHANNELS.map((field, i) => (
          <RibbonField key={field} label={field}>
            <input
              type="number"
              min="0"
              max="255"
              value={show(field, rgb[i] ?? 0)}
              onBlur={() => setDraft(undefined)}
              onChange={(event) => {
                const text = event.target.value;
                setDraft({ field, text });
                if (!/^\d{1,3}$/.test(text)) return;
                const next = [...rgb] as RGB;
                next[i] = clamp(Number(text), 255);
                setColor(fromRgb(next, color.hue));
              }}
            />
          </RibbonField>
        ))}
      </div>
    </RibbonDialog>
  );
}
