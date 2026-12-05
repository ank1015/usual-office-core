import { useState } from 'react';
import { fontStack, installedFonts } from '../../editor/fonts.ts';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';

const subsets = [
  ['Basic Latin', 0x21, 0x7e],
  ['Latin-1 Supplement', 0xa1, 0xff],
  ['Latin Extended-A', 0x100, 0x17f],
  ['Greek and Coptic', 0x370, 0x3ff],
  ['Cyrillic', 0x400, 0x4ff],
  ['General Punctuation', 0x2010, 0x205e],
  ['Currency Symbols', 0x20a0, 0x20c0],
  ['Arrows', 0x2190, 0x21ff],
  ['Mathematical Operators', 0x2200, 0x22ff],
  ['Geometric Shapes', 0x25a0, 0x25ff],
  ['Miscellaneous Symbols', 0x2600, 0x26ff],
] as const;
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
  const [, start, end] = subsets[subset]!;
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
      ([, first, last]) => parseInt(value, 16) >= first && parseInt(value, 16) <= last,
    );
    if (index >= 0) setSubset(index);
  }
  function tile(glyph: string) {
    const hex = glyph.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    return (
      <button
        type="button"
        key={hex}
        title={'U+' + hex + ' ' + glyph}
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
              select(subsets[i]![1].toString(16));
            }}
          >
            {subsets.map(([name], i) => (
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
        {Array.from({ length: end - start + 1 }, (_, i) => tile(String.fromCodePoint(start + i)))}
      </div>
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
