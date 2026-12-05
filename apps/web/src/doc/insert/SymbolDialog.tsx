import { useState } from 'react';
import characterData from './symbol-subsets.json';
import { fontStack, installedFonts } from '../../editor/fonts.ts';
import { shortcutForLabel } from '../../editor/shortcuts.ts';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';

// Unicode character names for the ranges offered in Word's symbol picker.
const subsets = Object.entries(characterData).map(([name, { start, names }]) => ({
  name,
  start,
  names,
  end: start + names.length - 1,
}));
function characterName(point: number) {
  const block = subsets.find(({ start, end }) => start <= point && point <= end);
  return block?.names[point - block.start] || '';
}

const key = 'usual-office-recent-symbols';
function recent(): string[] {
  try {
    return Array.from(localStorage.getItem(key) ?? '').slice(0, 16);
  } catch {
    return [];
  }
}
export function rememberSymbol(glyph: string) {
  try {
    localStorage.setItem(
      key,
      [glyph, ...recent().filter((s) => s !== glyph)].slice(0, 16).join(''),
    );
  } catch {
    /* Storage can be unavailable. */
  }
}
export function SymbolDialog({
  pick,
  close,
}: {
  pick: (glyph: string, font?: string) => void;
  close: () => void;
}) {
  const [font, setFont] = useState(''),
    [subset, setSubset] = useState(1),
    [code, setCode] = useState('00A1');
  const block = subsets[subset] ?? subsets[0];
  const point = /^[0-9a-f]{1,6}$/i.test(code) ? parseInt(code, 16) : 0;
  const valid =
    point >= 0x20 &&
    point <= 0x10ffff &&
    !(point >= 0xd800 && point <= 0xdfff) &&
    !(point >= 0x7f && point <= 0x9f) &&
    point !== 0xfffc;
  const chosen = valid ? String.fromCodePoint(point) : '';
  function select(value: string) {
    setCode(value.toUpperCase());
    const index = subsets.findIndex(
      ({ start, end }) => parseInt(value, 16) >= start && parseInt(value, 16) <= end,
    );
    if (index >= 0) setSubset(index);
  }
  function tile(glyph: string) {
    const hex = (glyph.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');
    const description = 'U+' + hex + ' ' + characterName(parseInt(hex, 16));
    const shortcut = shortcutForLabel(glyph);
    return (
      <button
        type="button"
        key={hex}
        title={shortcut ? undefined : description}
        data-tip={shortcut ? description : undefined}
        data-shortcut-label={glyph}
        aria-pressed={glyph === chosen}
        onClick={() => select(hex)}
      >
        {glyph}
      </button>
    );
  }
  return (
    <RibbonDialog
      title="Symbol"
      close={close}
      className="symbol-dialog"
      action="Insert"
      disabled={!valid}
      submit={() => {
        close();
        pick(chosen, font || undefined);
      }}
    >
      <div className="symbol-filters">
        <label>
          Font{' '}
          <select value={font} onChange={(e) => setFont(e.target.value)}>
            <option value="">(normal text)</option>
            {installedFonts().map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Subset{' '}
          <select
            value={subset}
            onChange={(e) => {
              const i = Number(e.target.value);
              setSubset(i);
              if (subsets[i]) select(subsets[i].start.toString(16));
            }}
          >
            {subsets.map(({ name }, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        role="group"
        aria-label="Characters"
        className="symbol-grid"
        style={{ fontFamily: fontStack(font || 'Calibri') }}
      >
        {block?.names.map((name, i) => (name ? tile(String.fromCodePoint(block.start + i)) : null))}
      </div>
      <small>{characterName(point)}</small>
      <div>Recently used symbols</div>
      <div role="group" aria-label="Recently used symbols" className="symbol-recent">
        {recent().map(tile)}
      </div>
      <label>
        Character code <input value={code} maxLength={6} onChange={(e) => select(e.target.value)} />{' '}
        Unicode (hex)
      </label>
    </RibbonDialog>
  );
}
