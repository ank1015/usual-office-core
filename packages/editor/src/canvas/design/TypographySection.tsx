// Typography (CANVAS-EDIT-016), shown when the element has text: family, weight, size, line
// height, letter spacing, colour, alignment, decoration and case. While text is edited with part
// of it selected, the runtime applies them to the selected run (CANVAS-EDIT-029).
import { useEffect, useMemo, useState } from 'react';

import { useCanvasFonts, useCanvasTokensByKind } from '../mirror.ts';

import { fontCatalogue, type ProvidedFont } from '../../fonts/provided.ts';
import type { ElementInfo, TextField } from '../runtime/protocol.ts';
import {
  ColorField,
  Field,
  FieldGrid,
  IconButton,
  NumberField,
  Section,
  Select,
  type SelectOption,
} from '../ui/index.ts';
import { colorParts, lengthValue, pickedColor, withAlpha } from './cssValues.ts';
import { FontPicker } from './FontPicker.tsx';
import { Tokened } from './Tokened.tsx';
import { shared, type Shared, type Writer } from './writer.ts';
import { useOptionalEditorHost } from '../../host.tsx';

/** The first family of a `font-family` list, unquoted. */
export function firstFamily(list: string): string {
  const first = list.split(',')[0] ?? '';
  return first.trim().replace(/^["']|["']$/g, '');
}

const GENERIC: Record<ProvidedFont['category'], string> = {
  Serif: 'serif',
  'Sans Serif': 'sans-serif',
  Display: 'sans-serif',
  Handwriting: 'sans-serif',
  Monospace: 'monospace',
};

/** What choosing a Google font writes: `"Family", sans-serif|serif|monospace`. */
export function googleFamily(font: Pick<ProvidedFont, 'family' | 'category'>): string {
  return `"${font.family}", ${GENERIC[font.category]}`;
}

const DEVICE = ['system-ui, sans-serif', 'ui-monospace, monospace'];
const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'] as const;

/** Whether a face's weight (`'400'`, or a variable range `'100 900'`) draws `weight`. */
function hasWeight(face: string, weight: string): boolean {
  const [low = NaN, high = low] = face.split(/\s+/).map(Number);
  const w = Number(weight);
  return w >= low && w <= high;
}
const WEIGHT_NAMES: Record<string, string> = {
  '100': 'Thin',
  '200': 'Extra Light',
  '300': 'Light',
  '400': 'Regular',
  '500': 'Medium',
  '600': 'Semi Bold',
  '700': 'Bold',
  '800': 'Extra Bold',
  '900': 'Black',
};
const CASES = [
  { value: 'none', label: 'No case' },
  { value: 'uppercase', label: 'Uppercase' },
  { value: 'lowercase', label: 'Lowercase' },
  { value: 'capitalize', label: 'Title Case' },
] as const;
const ALIGNS = [
  { value: 'left', icon: 'design:text-left', label: 'Align text left' },
  { value: 'center', icon: 'design:text-center', label: 'Align text center' },
  { value: 'right', icon: 'design:text-right', label: 'Align text right' },
  { value: 'justify', icon: 'design:text-justify', label: 'Justify text' },
] as const;

function useGoogleFonts(): readonly ProvidedFont[] {
  const provider = useOptionalEditorHost()?.services.fonts;
  const offered = provider !== undefined;
  const [fonts, setFonts] = useState<readonly ProvidedFont[]>([]);
  useEffect(() => {
    if (!offered) return;
    let live = true;
    fontCatalogue(provider).then(
      (map) => {
        if (live) setFonts([...map.values()]);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [offered, provider]);
  return offered ? fonts : [];
}

/** A text field's shared value: "Mixed" when the elements or their runs differ. */
function textValue<T>(
  infos: readonly ElementInfo[],
  field: TextField,
  read: (i: ElementInfo) => T,
): Shared<T> {
  if (infos.some((i) => i.textMixed.includes(field))) return 'mixed';
  return shared(infos, read);
}

/**
 * A typed line height: unitless, `Npx` or `N%`. A bare number takes the unit the field shows, so
 * "43.2" in a field showing "30px" is 43.2px, not 43.2 times the font size.
 */
export function lineHeightValue(text: string, shown?: string): string | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (/^\d*\.?\d+$/.test(t)) {
    const unit = /^\d*\.?\d+(px|%)$/.exec(shown?.trim() ?? '')?.[1] ?? '';
    return `${Number(t)}${unit}`;
  }
  if (/^\d*\.?\d+(px|%)$/.test(t)) return t;
  if (t === 'normal' || /^var\(--[\w-]+\)$/.test(t)) return t;
  return undefined;
}

/** A typed letter spacing: `Npx` (a bare number) or `Nem`. */
export function letterSpacingValue(text: string): string | null | undefined {
  const t = text.trim();
  if (/^-?\d*\.?\d+em$/.test(t)) return t;
  if (t === 'normal') return t;
  const v = lengthValue(t, { negative: true });
  return v === null || v === undefined || v.endsWith('px') || v.startsWith('var(') ? v : undefined;
}

export function TypographySection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const session = writer.edit.session;
  const google = useGoogleFonts();
  const providerName = useOptionalEditorHost()?.services.fonts?.name ?? 'Fonts';
  const custom = useCanvasFonts(session);
  const familyTokens = useCanvasTokensByKind(session, 'fontFamily');
  const weightTokens = useCanvasTokensByKind(session, 'fontWeight');
  const frameFamilies = infos.at(-1)?.fontFamilies;
  const family = textValue(infos, 'fontFamily', (i) => firstFamily(i.fontFamily));
  const customFont = custom.find((f) => f.family === family);

  const options = useMemo<SelectOption<string>[]>(() => {
    const list: SelectOption<string>[] = [];
    const seen = new Set<string>();
    const add = (value: string, labelText: string, group: string) => {
      const key = firstFamily(value).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ value, label: labelText, group });
    };
    for (const t of familyTokens) add(`var(${t.name})`, t.name.slice(2), 'Tokens');
    for (const f of custom) add(`"${f.family}"`, f.family, 'Canvas fonts');
    for (const f of frameFamilies ?? []) add(`"${f}"`, f, 'In this frame');
    for (const f of DEVICE) add(f, firstFamily(f), 'Device');
    for (const f of google) add(googleFamily(f), f.family, providerName);
    return list;
  }, [familyTokens, custom, frameFamilies, google, providerName]);
  // The shown value: the option whose first family is the element's.
  const shownFamily =
    family === 'mixed' || family === undefined
      ? family
      : (options.find((o) => firstFamily(o.value).toLowerCase() === family.toLowerCase())?.value ??
        family);

  const weights = useMemo<SelectOption<string>[]>(
    () => [
      ...weightTokens.map((t) => ({
        value: `var(${t.name})`,
        label: t.name.slice(2),
        group: 'Tokens',
      })),
      ...WEIGHTS.filter(
        (w) => !customFont || customFont.faces.some((face) => hasWeight(face.weight, w)),
      ).map((w) => ({
        value: w,
        label: WEIGHT_NAMES[w] ?? w,
        group: weightTokens.length > 0 ? 'Weights' : undefined,
      })),
    ],
    [weightTokens, customFont],
  );
  const color = textValue(infos, 'color', (i) => i.color);
  const paint = colorParts(color);
  const size = textValue(infos, 'fontSize', (i) => i.fontSize);
  const lineHeight = textValue(infos, 'lineHeight', (i) => i.lineHeight);
  const letterSpacing = textValue(infos, 'letterSpacing', (i) => i.letterSpacing);
  const decoration = textValue(infos, 'textDecorationLine', (i) => i.textDecorationLine);
  const lines = typeof decoration === 'string' ? decoration.split(/\s+/) : [];
  const toggleLine = (line: 'underline' | 'line-through') => {
    const on = lines.includes(line);
    const next = on
      ? lines.filter((l) => l !== line && l !== 'none')
      : [...lines.filter((l) => l !== 'none'), line];
    writer.set({ 'text-decoration-line': next.length > 0 ? next.join(' ') : 'none' });
  };
  const align = textValue(infos, 'textAlign', (i) =>
    i.textAlign === 'start' ? 'left' : i.textAlign,
  );

  return (
    <Section title="Typography">
      <FontPicker
        title="Font family"
        value={shownFamily}
        options={options}
        disabled={disabled}
        onChange={(v) => writer.set({ 'font-family': v })}
      />
      <FieldGrid>
        <Select
          title="Font weight"
          value={textValue(infos, 'fontWeight', (i) => i.fontWeight)}
          options={weights}
          disabled={disabled}
          onChange={(v) => writer.set({ 'font-weight': v })}
        />
        <Tokened
          writer={writer}
          title="Font size"
          binding={{
            kind: 'fontSize',
            properties: ['font-size'],
            write: (v) => ({ 'font-size': v }),
            current: typeof size === 'number' ? `${size}px` : undefined,
          }}
        >
          <NumberField
            title="Font size"
            label={<span aria-hidden="true">Aa</span>}
            value={size}
            min={1}
            disabled={disabled}
            onCommit={(px) => writer.style({ 'font-size': `${Math.max(1, px)}px` })}
            onScrub={(px, phase) => writer.scrub(phase, { 'font-size': `${Math.max(1, px)}px` })}
            onClear={() => writer.style({ 'font-size': null })}
          />
        </Tokened>
        <Tokened
          writer={writer}
          title="Line height"
          binding={{
            kind: 'lineHeight',
            properties: ['line-height'],
            write: (v) => ({ 'line-height': v }),
            current: typeof lineHeight === 'string' ? lineHeight : undefined,
          }}
        >
          <Field
            title="Line height"
            label={<span aria-hidden="true">↕</span>}
            value={typeof lineHeight === 'string' ? lineHeight : ''}
            mixed={lineHeight === 'mixed'}
            disabled={disabled}
            onCommit={(text) => {
              const v = lineHeightValue(
                text,
                typeof lineHeight === 'string' ? lineHeight : undefined,
              );
              if (v !== undefined) writer.style({ 'line-height': v });
            }}
          />
        </Tokened>
        <Tokened
          writer={writer}
          title="Letter spacing"
          binding={{
            kind: 'letterSpacing',
            properties: ['letter-spacing'],
            write: (v) => ({ 'letter-spacing': v }),
            current: typeof letterSpacing === 'string' ? letterSpacing : undefined,
          }}
        >
          <Field
            title="Letter spacing"
            label={<span aria-hidden="true">|A|</span>}
            value={typeof letterSpacing === 'string' ? letterSpacing : ''}
            mixed={letterSpacing === 'mixed'}
            disabled={disabled}
            onCommit={(text) => {
              const v = letterSpacingValue(text);
              if (v !== undefined) writer.style({ 'letter-spacing': v });
            }}
          />
        </Tokened>
      </FieldGrid>
      <Tokened
        writer={writer}
        title="Text color"
        binding={{
          kind: 'color',
          properties: ['color'],
          write: (v) => ({ color: v }),
          current:
            typeof paint.color === 'string' && paint.color !== 'mixed' ? paint.color : undefined,
        }}
      >
        <ColorField
          title="Text"
          color={paint.color}
          opacity={paint.opacity}
          disabled={disabled}
          onPick={(c) => writer.set({ color: c === null ? null : pickedColor(c, color) })}
          onPreview={(c) =>
            writer.preview(c === undefined ? null : { color: pickedColor(c, color) })
          }
          onOpacity={(percent) =>
            typeof color === 'string' && writer.style({ color: withAlpha(color, percent / 100) })
          }
        />
      </Tokened>
      <div className="cv-de-row">
        <div className="cv-de-buttons" role="group" aria-label="Text alignment">
          {ALIGNS.map((a) => (
            <IconButton
              key={a.value}
              icon={a.icon}
              label={a.label}
              pressed={align === a.value}
              disabled={disabled}
              onClick={() => writer.set({ 'text-align': a.value })}
            />
          ))}
        </div>
        <div className="cv-de-buttons" role="group" aria-label="Decoration">
          <IconButton
            icon="design:underline"
            label="Underline"
            pressed={lines.includes('underline')}
            disabled={disabled || decoration === 'mixed'}
            onClick={() => toggleLine('underline')}
          />
          <IconButton
            icon="design:strikethrough"
            label="Strikethrough"
            pressed={lines.includes('line-through')}
            disabled={disabled || decoration === 'mixed'}
            onClick={() => toggleLine('line-through')}
          />
        </div>
      </div>
      <Select
        title="Case"
        value={textValue(infos, 'textTransform', (i) => i.textTransform)}
        options={CASES}
        disabled={disabled}
        onChange={(v) => writer.set({ 'text-transform': v === 'none' ? null : v })}
      />
    </Section>
  );
}
