// Appearance, Fill, Stroke and Effects (CANVAS-EDIT-017, -018, -033), in Figma's order: opacity,
// corner radius, blend, visibility and clipping; the box's or the vector's fill, or its picture;
// the border or the vector's stroke; shadows and blurs.
import { useState } from 'react';

import { actions } from '../actions.ts';
import type { ElementInfo } from '../runtime/protocol.ts';
import { ColorField, FieldGrid, IconButton, NumberField, Section, Select } from '../ui/index.ts';
import {
  blurOf,
  colorParts,
  NEW_SHADOW,
  parseShadows,
  pickedColor,
  withAlpha,
  withBlur,
  writeShadows,
  type Shadow,
  type Styles,
} from './cssValues.ts';
import { BACKGROUND_SIZINGS, IMG_SIZINGS, isStandalone, sizingOf, sizingStyles } from './image.ts';
import { label } from './LayoutSection.tsx';
import { openReplaceImage } from './ReplaceImageDialog.tsx';
import { Line } from './Line.tsx';
import { MenuSelect } from './MenuSelect.tsx';
import { Tokened } from './Tokened.tsx';
import { shared, type Writer } from './writer.ts';

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const titleCase = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).replaceAll('-', ' ');

// ---------------------------------------------------------------------------------------------
// Appearance

/** Blend modes in Figma's groups: normal, darken, lighten, contrast, inversion, component. */
const BLENDS = [
  ['normal'],
  ['darken', 'multiply', 'color-burn'],
  ['lighten', 'screen', 'color-dodge'],
  ['overlay', 'soft-light', 'hard-light'],
  ['difference', 'exclusion'],
  ['hue', 'saturation', 'color', 'luminosity'],
] as const;

const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;

/** A radius in its unit: `%` keeps a percentage radius one (an ellipse's `50%`). */
const inUnit = (n: number, unit: 'px' | '%' | undefined) =>
  unit === '%' ? `${Math.max(0, n)}%` : px(Math.max(0, n));
const all = (n: number | null, unit?: 'px' | '%') => ({
  'border-radius': n === null ? null : inUnit(n, unit),
});

export function AppearanceSection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const radii = shared(infos, (i) => i.radii);
  const uniform = Array.isArray(radii) && radii.every((r) => r === radii[0]);
  const [split, setSplit] = useState<boolean | null>(null);
  const corners = split ?? (radii === 'mixed' || (Array.isArray(radii) && !uniform));
  const radius = radii === 'mixed' ? 'mixed' : uniform ? radii?.[0] : 'mixed';
  const units = shared(infos, (i) => i.radiusUnits);
  const unitAt = (n: number) => (units === 'mixed' ? undefined : units?.[n]);
  const unit = units !== 'mixed' && units?.every((u) => u === '%') ? '%' : undefined;
  const visible = shared(infos, (i) => i.visibility !== 'hidden');
  const opacity = shared(infos, (i) => Math.round(i.opacity * 100));
  const clips = shared(infos, (i) => i.clipsContent);
  return (
    <Section
      title="Appearance"
      actions={
        <>
          <IconButton
            icon="design:clip"
            label="Clip content"
            pressed={clips === true}
            disabled={disabled}
            onClick={() => writer.set({ overflow: clips === true ? 'visible' : 'hidden' })}
          />
          <IconButton
            icon={visible === false ? 'canvas:eye-off' : 'canvas:eye'}
            label={visible === false ? 'Show' : 'Hide'}
            pressed={visible === false}
            disabled={disabled}
            onClick={() => writer.set({ visibility: visible === false ? 'visible' : 'hidden' })}
          />
        </>
      }
    >
      <Line>
        <FieldGrid>
          <Tokened
            writer={writer}
            title="Opacity"
            binding={{
              kind: 'opacity',
              properties: ['opacity'],
              write: (v) => ({ opacity: v }),
              current: typeof opacity === 'number' ? String(opacity / 100) : undefined,
            }}
          >
            <NumberField
              label={label('opacity')}
              title="Opacity"
              unit="%"
              value={opacity}
              min={0}
              max={100}
              precision={0}
              disabled={disabled}
              onCommit={(p) => writer.style({ opacity: String(p / 100) })}
              onScrub={(p, phase) => writer.scrub(phase, { opacity: String(p / 100) })}
              onClear={() => writer.style({ opacity: null })}
            />
          </Tokened>
          <MenuSelect
            label={label('blend')}
            title="Blend"
            value={shared(infos, (i) => i.mixBlendMode)}
            options={BLENDS.flatMap((group, g) =>
              group.map((b) => ({ value: b, label: titleCase(b), group: String(g) })),
            )}
            disabled={disabled}
            onChange={(b) => writer.set({ 'mix-blend-mode': b === 'normal' ? null : b })}
          />
        </FieldGrid>
      </Line>
      <div className="cv-de-row" data-trailing="">
        {corners ? (
          <FieldGrid columns={4}>
            {CORNERS.map((corner, n) => {
              const write = (v: number | null) => ({
                [`border-${corner}-radius`]: v === null ? null : inUnit(v, unitAt(n)),
              });
              return (
                <NumberField
                  key={corner}
                  label={
                    <span aria-hidden="true">
                      {corner === 'top-left'
                        ? '┌'
                        : corner === 'top-right'
                          ? '┐'
                          : corner === 'bottom-right'
                            ? '┘'
                            : '└'}
                    </span>
                  }
                  title={`${titleCase(corner)} radius`}
                  unit={unitAt(n) === '%' ? '%' : undefined}
                  value={shared(infos, (i) => i.radii[n] ?? 0)}
                  min={0}
                  disabled={disabled}
                  onCommit={(v) => writer.style(write(v))}
                  onScrub={(v, phase) => writer.scrub(phase, write(v))}
                  onClear={() => writer.style(write(null))}
                />
              );
            })}
          </FieldGrid>
        ) : (
          <div className="cv-de-slider">
            <Tokened
              writer={writer}
              title="Corner radius"
              binding={{
                kind: 'radius',
                properties: CORNERS.map((c) => `border-${c}-radius`),
                shorthand: 'border-radius',
                write: (v) => ({ 'border-radius': v }),
                current: typeof radius === 'number' ? inUnit(radius, unit) : undefined,
              }}
            >
              <NumberField
                label={label('radius')}
                title="Corner radius"
                unit={unit}
                value={radius}
                min={0}
                disabled={disabled}
                onCommit={(v) => writer.style(all(v, unit))}
                onScrub={(v, phase) => writer.scrub(phase, all(Math.min(100, v), unit))}
                onClear={() => writer.style(all(null))}
              />
            </Tokened>
            <input
              type="range"
              aria-label="Corner radius slider"
              min={0}
              max={100}
              step={1}
              value={typeof radius === 'number' ? Math.min(100, radius) : 0}
              disabled={disabled}
              onChange={(e) => writer.style(all(Number(e.currentTarget.value), unit))}
            />
          </div>
        )}
        <IconButton
          icon="design:corners"
          label="Individual corners"
          pressed={corners}
          disabled={disabled}
          onClick={() => setSplit(!corners)}
        />
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// Fill

function hasFill(i: ElementInfo): boolean {
  if (i.vector) return !!i.vectorPaint && i.vectorPaint.fill !== 'none';
  return colorParts(i.backgroundColor).color !== undefined || i.image !== null;
}

function ImageFill({ writer, info }: { writer: Writer; info: ElementInfo }) {
  const image = info.image;
  if (!image) return null;
  const { edit, frame, disabled } = writer;
  return (
    <div className="cv-de-row" data-trailing="">
      <Select
        title="Image sizing"
        value={sizingOf(image)}
        options={image.kind === 'img' ? IMG_SIZINGS : BACKGROUND_SIZINGS}
        disabled={disabled}
        onChange={(s) =>
          writer.set(
            (i) =>
              i.image &&
              sizingStyles(i.image, s, i.image.kind === 'img' && isStandalone(edit, frame, i)),
          )
        }
      />
      <div className="cv-de-buttons">
        <IconButton
          icon="design:crop"
          label="Crop"
          disabled={disabled || writer.ids.length !== 1}
          onClick={() => {
            const element = writer.ids[0];
            if (element) edit.set({ tool: { kind: 'crop', frame, element } });
          }}
        />
        <IconButton
          icon="design:replace"
          label="Replace image"
          disabled={disabled || writer.ids.length !== 1}
          onClick={() => openReplaceImage(edit, frame, info, image)}
        />
      </div>
    </div>
  );
}

export function FillSection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const primary = infos.at(-1);
  const vector = infos.length > 0 && infos.every((i) => i.vector);
  const filled = infos.some(hasFill);
  const session = writer.edit.session;
  const box = shared(infos, (i) => i.backgroundColor);
  const vectorFill = shared(infos, (i) => i.vectorPaint?.fill ?? 'none');
  const vectorOpacity = shared(infos, (i) => Math.round((i.vectorPaint?.fillOpacity ?? 1) * 100));
  const boxPaint = colorParts(box);
  const vectorPaint = colorParts(vectorFill);
  return (
    <Section
      title="Fill"
      actions={
        filled ? (
          <IconButton
            icon="design:minus"
            label="Remove fill"
            shortcut="⌥/"
            disabled={disabled}
            onClick={() => actions.run('element.removeFill', { session, source: 'button' })}
          />
        ) : (
          <IconButton
            icon="design:plus"
            label="Add fill"
            disabled={disabled}
            onClick={() =>
              writer.set((i) =>
                i.vector
                  ? { fill: '#000000', 'fill-opacity': null }
                  : { 'background-color': '#ffffff' },
              )
            }
          />
        )
      }
    >
      {!filled ? undefined : vector ? (
        <Tokened
          writer={writer}
          title="Fill"
          binding={{
            kind: 'color',
            properties: [],
            written: (i) => i.vectorPaint?.inlineFill,
            write: (v) => ({ fill: v, 'fill-opacity': v.startsWith('var(') ? '1' : null }),
            current:
              typeof vectorPaint.color === 'string' && vectorPaint.color !== 'mixed'
                ? vectorPaint.color
                : undefined,
          }}
        >
          <ColorField
            title="Fill"
            none="No Fill"
            color={vectorPaint.color}
            opacity={vectorOpacity}
            disabled={disabled}
            onPick={(c) => writer.set({ fill: c ?? 'none' })}
            onPreview={(c) => writer.preview(c === undefined ? null : { fill: c })}
            onOpacity={(p) => writer.style({ 'fill-opacity': String(p / 100) })}
          />
        </Tokened>
      ) : (
        <>
          {boxPaint.color !== undefined || !primary?.image ? (
            <Tokened
              writer={writer}
              title="Fill"
              binding={{
                kind: 'color',
                properties: ['background-color'],
                write: (v) => ({ 'background-color': v }),
                current:
                  typeof boxPaint.color === 'string' && boxPaint.color !== 'mixed'
                    ? boxPaint.color
                    : undefined,
              }}
            >
              <ColorField
                title="Fill"
                none="No Fill"
                color={boxPaint.color}
                opacity={boxPaint.opacity}
                disabled={disabled}
                onPick={(c) =>
                  writer.set({
                    'background-color': c === null ? 'transparent' : pickedColor(c, box),
                  })
                }
                onPreview={(c) =>
                  writer.preview(
                    c === undefined ? null : { 'background-color': pickedColor(c, box) },
                  )
                }
                onOpacity={(p) =>
                  typeof box === 'string' &&
                  writer.style({ 'background-color': withAlpha(box, p / 100) })
                }
              />
            </Tokened>
          ) : null}
          {primary?.image && writer.ids.length === 1 ? (
            <ImageFill writer={writer} info={primary} />
          ) : null}
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// Stroke

const SIDES = ['all', 'top', 'right', 'bottom', 'left'] as const;
type Side = (typeof SIDES)[number];
const SIDE_INDEX: Record<Exclude<Side, 'all'>, number> = { top: 0, right: 1, bottom: 2, left: 3 };

/** A border property for a side choice: the shorthand's longhands, or one side's. */
function borderStyles(side: Side, part: 'color' | 'width' | 'style', value: string | null): Styles {
  if (side === 'all') return { [`border-${part}`]: value };
  return { [`border-${side}-${part}`]: value };
}

/** "1px right": the widths when the sides differ. */
export function sidesHint(widths: readonly number[]): string | null {
  if (widths.every((w) => w === widths[0])) return null;
  const names = ['top', 'right', 'bottom', 'left'];
  return widths
    .flatMap((w, n) => (w > 0 ? [`${Math.round(w * 100) / 100}px ${names[n]}`] : []))
    .join(', ');
}

export function StrokeSection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const [side, setSide] = useState<Side>('all');
  const vector = infos.length > 0 && infos.every((i) => i.vector);
  const stroked = infos.some((i) =>
    i.vector
      ? !!i.vectorPaint && i.vectorPaint.stroke !== 'none' && i.vectorPaint.strokeWidth > 0
      : i.borderWidths.some((w) => w > 0) && i.borderStyle !== 'none',
  );
  const widthOf = (i: ElementInfo) =>
    side === 'all' ? Math.max(...i.borderWidths) : (i.borderWidths[SIDE_INDEX[side]] ?? 0);
  const withStyle = (i: ElementInfo, styles: Styles): Styles =>
    i.borderStyle === 'none' || i.borderStyle === ''
      ? { ...borderStyles(side, 'style', 'solid'), ...styles }
      : styles;
  const add = () =>
    writer.set((i) =>
      i.vector
        ? { stroke: '#000000', 'stroke-width': '1' }
        : { 'border-width': '1px', 'border-style': 'solid', 'border-color': '#000000' },
    );
  const remove = () =>
    writer.set((i) =>
      i.vector
        ? { stroke: 'none' }
        : { 'border-width': null, 'border-style': 'none', 'border-color': null },
    );
  const primary = infos.at(-1);
  const hint = !vector && primary ? sidesHint(primary.borderWidths) : null;
  let body = null;
  if (stroked && vector) {
    const paint = colorParts(shared(infos, (i) => i.vectorPaint?.stroke ?? 'none'));
    body = (
      <>
        <Tokened
          writer={writer}
          title="Stroke"
          binding={{
            kind: 'color',
            properties: [],
            written: (i) => i.vectorPaint?.inlineStroke,
            write: (v) => ({ stroke: v }),
            current:
              typeof paint.color === 'string' && paint.color !== 'mixed' ? paint.color : undefined,
          }}
        >
          <ColorField
            title="Stroke"
            color={paint.color}
            disabled={disabled}
            onPick={(c) => writer.set({ stroke: c ?? 'none' })}
            onPreview={(c) => writer.preview(c === undefined ? null : { stroke: c })}
          />
        </Tokened>
        <NumberField
          label={<span aria-hidden="true">≡</span>}
          title="Stroke width"
          value={shared(infos, (i) => i.vectorPaint?.strokeWidth ?? 0)}
          min={0}
          disabled={disabled}
          onCommit={(w) => writer.style({ 'stroke-width': String(Math.max(0, w)) })}
          onScrub={(w, phase) => writer.scrub(phase, { 'stroke-width': String(Math.max(0, w)) })}
        />
      </>
    );
  } else if (stroked) {
    const color = shared(infos, (i) => i.borderColor);
    const paint = colorParts(color);
    const width = (w: number) => (i: ElementInfo) =>
      withStyle(i, borderStyles(side, 'width', px(Math.max(0, w))));
    body = (
      <>
        <Tokened
          writer={writer}
          title="Stroke"
          binding={{
            kind: 'color',
            properties:
              side === 'all'
                ? [
                    'border-top-color',
                    'border-right-color',
                    'border-bottom-color',
                    'border-left-color',
                  ]
                : [`border-${side}-color`],
            shorthand: side === 'all' ? 'border-color' : undefined,
            write: (v) => (i) => withStyle(i, borderStyles(side, 'color', v)),
            current:
              typeof paint.color === 'string' && paint.color !== 'mixed' ? paint.color : undefined,
          }}
        >
          <ColorField
            title="Stroke"
            color={paint.color}
            opacity={paint.opacity}
            disabled={disabled}
            onPick={(c) =>
              c === null
                ? remove()
                : writer.set((i) =>
                    withStyle(i, borderStyles(side, 'color', pickedColor(c, color))),
                  )
            }
            onPreview={(c) =>
              writer.preview(
                c === undefined
                  ? null
                  : (i) => withStyle(i, borderStyles(side, 'color', pickedColor(c, color))),
              )
            }
            onOpacity={(p) =>
              typeof color === 'string' &&
              writer.style(borderStyles(side, 'color', withAlpha(color, p / 100)))
            }
          />
        </Tokened>
        <FieldGrid columns={3}>
          <NumberField
            label={<span aria-hidden="true">≡</span>}
            title="Stroke width"
            value={shared(infos, widthOf)}
            min={0}
            disabled={disabled}
            onCommit={(w) => writer.style(width(w), ['border-width'])}
            onScrub={(w, phase) => writer.scrub(phase, width(w))}
          />
          <Select
            title="Stroke style"
            value={shared(infos, (i) => i.borderStyle)}
            options={(['solid', 'dashed', 'dotted'] as const).map((s) => ({
              value: s,
              label: titleCase(s),
            }))}
            disabled={disabled}
            onChange={(s) => writer.set(borderStyles(side, 'style', s))}
          />
          <Select
            title="Stroke sides"
            value={side}
            options={SIDES.map((s) => ({ value: s, label: titleCase(s) }))}
            disabled={disabled}
            onChange={setSide}
          />
        </FieldGrid>
        {hint ? <div className="cv-de-hint">{hint}</div> : null}
      </>
    );
  }
  return (
    <Section
      title="Stroke"
      actions={
        <IconButton
          icon={stroked ? 'design:minus' : 'design:plus'}
          label={stroked ? 'Remove stroke' : 'Add stroke'}
          disabled={disabled}
          onClick={stroked ? remove : add}
        />
      }
    >
      {body ?? undefined}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// Effects

type EffectKind = 'drop' | 'inner' | 'layerBlur' | 'backgroundBlur';
type ShadowEffect = { kind: 'drop' | 'inner'; index: number; shadow: Shadow };
type BlurEffect = { kind: 'layerBlur' | 'backgroundBlur'; blur: number };
type Effect = ShadowEffect | BlurEffect;

const isShadow = (e: Effect): e is ShadowEffect => e.kind === 'drop' || e.kind === 'inner';

const EFFECT_KINDS: readonly { value: EffectKind; label: string }[] = [
  { value: 'drop', label: 'Drop shadow' },
  { value: 'inner', label: 'Inner shadow' },
  { value: 'layerBlur', label: 'Layer blur' },
  { value: 'backgroundBlur', label: 'Background blur' },
];

/** An element's effects: its `box-shadow` entries, then its blurs. */
export function effectsOf(i: ElementInfo): Effect[] {
  const out: Effect[] = parseShadows(i.boxShadow).map((shadow, index) => ({
    kind: shadow.inset ? 'inner' : 'drop',
    index,
    shadow,
  }));
  const layer = blurOf(i.filter);
  if (layer !== null) out.push({ kind: 'layerBlur', blur: layer });
  const background = blurOf(i.backdropFilter);
  if (background !== null) out.push({ kind: 'backgroundBlur', blur: background });
  return out;
}

/** The styles that write one element's effects after a change to its shadows or a blur. */
function shadowsStyles(i: ElementInfo, change: (list: Shadow[]) => Shadow[]): Styles {
  return { 'box-shadow': writeShadows(change(parseShadows(i.boxShadow))) ?? 'none' };
}

function blurStyles(i: ElementInfo, kind: 'layerBlur' | 'backgroundBlur', blur: number | null) {
  const property = kind === 'layerBlur' ? 'filter' : 'backdrop-filter';
  const value = kind === 'layerBlur' ? i.filter : i.backdropFilter;
  return { [property]: withBlur(value, blur) };
}

function EffectRow({ writer, effect, n }: { writer: Writer; effect: Effect; n: number }) {
  const { disabled } = writer;
  const removeStyles = (i: ElementInfo): Styles =>
    effect.kind === 'drop' || effect.kind === 'inner'
      ? shadowsStyles(i, (list) => list.filter((_, k) => k !== effect.index))
      : blurStyles(i, effect.kind, null);
  const toKind = (kind: EffectKind) =>
    writer.set((i) => {
      if (kind === effect.kind) return null;
      const shadow = effect.kind === 'drop' || effect.kind === 'inner' ? effect.shadow : NEW_SHADOW;
      if (
        (kind === 'drop' || kind === 'inner') &&
        (effect.kind === 'drop' || effect.kind === 'inner')
      )
        return shadowsStyles(i, (list) =>
          list.map((s, k) => (k === effect.index ? { ...s, inset: kind === 'inner' } : s)),
        );
      const removed = removeStyles(i);
      if (kind === 'drop' || kind === 'inner')
        return {
          ...removed,
          ...shadowsStyles(i, (list) => [...list, { ...shadow, inset: kind === 'inner' }]),
        };
      return {
        ...removed,
        ...blurStyles(
          i,
          kind,
          effect.kind === 'layerBlur' || effect.kind === 'backgroundBlur' ? effect.blur : 4,
        ),
      };
    });
  const name = EFFECT_KINDS.find((k) => k.value === effect.kind)?.label ?? '';
  let fields = null;
  if (effect.kind === 'drop' || effect.kind === 'inner') {
    const shadowField = (key: 'x' | 'y' | 'blur' | 'spread', text: string) => {
      const write = (v: number) => (i: ElementInfo) =>
        shadowsStyles(i, (list) =>
          list.map((s, k) =>
            k === effect.index ? { ...s, [key]: key === 'blur' ? Math.max(0, v) : v } : s,
          ),
        );
      return (
        <NumberField
          key={key}
          label={text}
          title={`${name} ${key}`}
          value={effect.shadow[key]}
          {...(key === 'blur' && { min: 0 })}
          disabled={disabled}
          onCommit={(v) => writer.style(write(v), ['box-shadow'])}
          onScrub={(v, phase) => writer.scrub(phase, write(v))}
        />
      );
    };
    const paint = colorParts(effect.shadow.color);
    fields = (
      <>
        <FieldGrid columns={4}>
          {shadowField('x', 'X')}
          {shadowField('y', 'Y')}
          {shadowField('blur', 'B')}
          {shadowField('spread', 'S')}
        </FieldGrid>
        <ColorField
          title={`${name} color`}
          color={paint.color}
          opacity={paint.opacity}
          disabled={disabled}
          onPick={(c) =>
            c &&
            writer.set((i) =>
              shadowsStyles(i, (list) =>
                list.map((s, k) =>
                  k === effect.index ? { ...s, color: pickedColor(c, s.color) } : s,
                ),
              ),
            )
          }
          onOpacity={(p) =>
            writer.style(
              (i) =>
                shadowsStyles(i, (list) =>
                  list.map((s, k) =>
                    k === effect.index ? { ...s, color: withAlpha(s.color, p / 100) } : s,
                  ),
                ),
              ['box-shadow'],
            )
          }
        />
      </>
    );
  } else if (!isShadow(effect)) {
    const kind = effect.kind;
    fields = (
      <NumberField
        label="B"
        title={`${name} radius`}
        value={effect.blur}
        min={0}
        disabled={disabled}
        onCommit={(v) => writer.style((i) => blurStyles(i, kind, v))}
        onScrub={(v, phase) => writer.scrub(phase, (i) => blurStyles(i, kind, v))}
      />
    );
  }
  return (
    <div className="cv-de-effect" role="group" aria-label={`${name} ${n + 1}`}>
      <div className="cv-de-row" data-trailing="">
        <Select
          title="Effect"
          value={effect.kind}
          options={EFFECT_KINDS}
          disabled={disabled}
          onChange={toKind}
        />
        <IconButton
          icon="design:minus"
          label={`Remove ${name.toLowerCase()}`}
          disabled={disabled}
          onClick={() => writer.set(removeStyles)}
        />
      </div>
      {fields}
    </div>
  );
}

export function EffectsSection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const listed = shared(infos, effectsOf);
  return (
    <Section
      title="Effects"
      actions={
        <IconButton
          icon="design:plus"
          label="Add effect"
          disabled={disabled}
          onClick={() => writer.set((i) => shadowsStyles(i, (list) => [...list, NEW_SHADOW]))}
        />
      }
    >
      {listed === 'mixed' ? (
        <div className="cv-de-hint">Mixed</div>
      ) : listed && listed.length > 0 ? (
        listed.map((effect, n) => (
          <EffectRow key={`${effect.kind}${n}`} writer={writer} effect={effect} n={n} />
        ))
      ) : undefined}
    </Section>
  );
}
