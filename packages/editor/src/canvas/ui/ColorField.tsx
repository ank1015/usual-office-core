// A colour in one grey field, as Figma's (spec/canvas/stage.md, "The look"): a swatch that opens
// the app's colour picker, the hex, the opacity in percent and an eye.
import { useState } from 'react';

import { colorEntries } from '../../editor/ribbon/home/colors.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { escaped, formatNumber, leave, MIXED, parseNumber } from './Field.tsx';
import { IconButton } from './IconButton.tsx';
import './ui.css';

/** "#abc", "abc", "#aabbcc" → "#aabbcc"; `undefined` for anything else. */
export function parseHex(text: string): string | undefined {
  const t = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(t)) return '#' + [...t].map((c) => c + c).join('');
  if (/^[0-9a-f]{6}$/.test(t)) return '#' + t;
  return undefined;
}

/** The hex as the field shows it: six upper-case digits without "#". */
export function hexText(color: string): string {
  const hex = parseHex(color);
  return hex ? hex.slice(1).toUpperCase() : color;
}

export function ColorField({
  title,
  color,
  none = 'No Color',
  opacity,
  visible,
  disabled,
  onPick,
  onOpacity,
  onVisible,
  onPreview,
}: {
  /** The accessible name: "Background", "Fill". */
  title: string;
  /** A colour, `undefined` for none, or `'mixed'`. */
  color: string | undefined | 'mixed';
  none?: 'No Color' | 'No Fill';
  /** 0–100; leave out to hide the opacity. */
  opacity?: number | 'mixed' | undefined;
  /** Leave out to hide the eye. */
  visible?: boolean | undefined;
  disabled?: boolean | undefined;
  onPick: (color: string | null) => void;
  onOpacity?: ((percent: number) => void) | undefined;
  onVisible?: ((visible: boolean) => void) | undefined;
  /** More Colors…' colour while it is being picked, then `undefined` (shown, not applied). */
  onPreview?: ((color: string | undefined) => void) | undefined;
}) {
  const menu = useDropdown();
  const [hexDraft, setHexDraft] = useState<string>();
  const [opacityDraft, setOpacityDraft] = useState<string>();
  const mixed = color === 'mixed';
  const hex = color === undefined || mixed ? '' : hexText(color);
  const percent = typeof opacity === 'number' ? formatNumber(opacity, 0) : '';
  const commitHex = (e?: React.FocusEvent<HTMLInputElement>) => {
    if (e && escaped(e.currentTarget)) return setHexDraft(undefined);
    if (hexDraft !== undefined && hexDraft !== hex) {
      const parsed = parseHex(hexDraft);
      if (parsed) onPick(parsed);
      else if (hexDraft.trim() === '') onPick(null);
    }
    setHexDraft(undefined);
  };
  const commitOpacity = (e?: React.FocusEvent<HTMLInputElement>) => {
    if (e && escaped(e.currentTarget)) return setOpacityDraft(undefined);
    if (opacityDraft !== undefined && opacityDraft !== percent) {
      const n = parseNumber(opacityDraft, '%');
      if (n !== undefined) onOpacity?.(Math.min(100, Math.max(0, n)));
    }
    setOpacityDraft(undefined);
  };
  return (
    <div
      className="cv-ui-field cv-ui-color"
      role="group"
      aria-label={title}
      data-disabled={disabled || undefined}
      data-hidden={visible === false || undefined}
    >
      <button
        type="button"
        className="cv-ui-swatch"
        aria-label={`${title} color`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        disabled={disabled}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <span
          data-none={color === undefined || undefined}
          data-mixed={mixed || undefined}
          style={color && !mixed ? { background: color } : undefined}
        />
      </button>
      <Dropdown state={menu} label={`${title} color`}>
        {() => (
          <MenuEntries
            entries={colorEntries({
              value: mixed ? undefined : color,
              none,
              onPick,
              ...(onPreview && { preview: onPreview }),
            })}
          />
        )}
      </Dropdown>
      <input
        className="cv-ui-color-hex"
        aria-label={`${title} hex`}
        value={hexDraft ?? hex}
        placeholder={mixed ? MIXED : none}
        disabled={disabled}
        spellCheck={false}
        maxLength={7}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setHexDraft(e.currentTarget.value)}
        onBlur={commitHex}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitHex(undefined);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setHexDraft(undefined);
            leave(e.currentTarget);
          }
        }}
      />
      {opacity !== undefined ? (
        <span className="cv-ui-color-opacity">
          <input
            aria-label={`${title} opacity`}
            inputMode="decimal"
            value={opacityDraft ?? percent}
            placeholder={opacity === 'mixed' ? MIXED : undefined}
            disabled={disabled || !onOpacity}
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setOpacityDraft(e.currentTarget.value)}
            onBlur={commitOpacity}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitOpacity(undefined);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setOpacityDraft(undefined);
                leave(e.currentTarget);
              }
            }}
          />
          <span className="cv-ui-field-unit">%</span>
        </span>
      ) : null}
      {visible !== undefined ? (
        <IconButton
          icon={visible ? 'canvas:eye' : 'canvas:eye-off'}
          label={visible ? 'Hide' : 'Show'}
          pressed={!visible}
          disabled={disabled || !onVisible}
          onClick={() => onVisible?.(!visible)}
        />
      ) : null}
    </div>
  );
}
