// Layout (CANVAS-EDIT-013, -014, -015): width and height with their modes, Keep ratio, min and
// max, the display, auto layout (direction, wrap, the 3 × 3 alignment, the cross axis, spacing
// and gaps), padding and margin.
import { useState, type ReactNode } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { actions } from '../actions.ts';
import type { ElementInfo } from '../runtime/protocol.ts';
import { Field, FieldGrid, IconButton, NumberField, Section, Select } from '../ui/index.ts';
import {
  alignmentCell,
  alignmentStyles,
  flexAxes,
  lengthValue,
  ratioOf,
  ratioOff,
  ratioOn,
  ratioSize,
  sizeMode,
  sizeStyles,
  spacingForm,
  spacingStyles,
  type Axis,
  type SidePart,
  type SizeMode,
  type Styles,
} from './cssValues.ts';
import { Line } from './Line.tsx';
import { MenuSelect } from './MenuSelect.tsx';
import { Tokened } from './Tokened.tsx';
import { shared, type Shared, type Writer } from './writer.ts';

export const label = (icon: string) => <Icon icon={`design:${icon}`} size={16} />;

/** The axis an element's flex parent lays it along, or null outside a flex box. */
export function mainAxisOf(info: ElementInfo): Axis | null {
  const p = info.layoutParent;
  if (!p || !/^(inline-)?flex$/.test(p.display)) return null;
  const row = p.flexDirection.startsWith('row');
  const horizontal = !/^(vertical|sideways)/.test(p.writingMode);
  return row === horizontal ? 'width' : 'height';
}

function modeOf(info: ElementInfo, axis: Axis): SizeMode {
  const main = mainAxisOf(info) === axis;
  return sizeMode(axis === 'width' ? info.widthValue : info.heightValue, main, info.flexGrow);
}

function ratioIsOn(info: ElementInfo): boolean {
  const v = info.aspectRatio.trim();
  return v !== '' && v !== 'auto';
}

const MODES: readonly { value: SizeMode; label: string }[] = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'fill', label: 'Fill' },
  { value: 'hug', label: 'Hug' },
  { value: 'auto', label: 'Auto' },
];

const DISPLAYS = [
  'block',
  'flex',
  'grid',
  'inline-block',
  'inline-flex',
  'inline',
  'none',
] as const;
const CROSS = ['flex-start', 'center', 'flex-end', 'stretch', 'baseline'] as const;
const SPACING = [
  { value: 'flex-start', label: 'Fixed' },
  { value: 'space-between', label: 'Space between' },
  { value: 'space-around', label: 'Space around' },
  { value: 'space-evenly', label: 'Space evenly' },
] as const;
const CELLS = ['top', 'middle', 'bottom'].flatMap((row) =>
  ['left', 'center', 'right'].map((column) => `${row} ${column}`),
);

const title = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1).replaceAll('-', ' ');

/** What a content box's `width` or `height` leaves out: its padding and border on the axis. */
const extrasOf = (info: ElementInfo, axis: Axis) =>
  info.boxSizing === 'content-box' ? info.boxExtras[axis] : 0;

/** W and H read the rendered (border box) size, as the grips take it. */
const shownSize = (info: ElementInfo, axis: Axis) =>
  Math.round((info[axis] + extrasOf(info, axis)) * 100) / 100;

/**
 * The styles a typed size writes, Keep ratio and the flex main axis followed. The size typed is
 * the border box: a content box is written without its padding and border.
 */
function typedSize(info: ElementInfo, axis: Axis, typed: number): Styles {
  const px = Math.max(0, Math.round((typed - extrasOf(info, axis)) * 100) / 100);
  const ratio = ratioIsOn(info) ? ratioOf(info.aspectRatio, info.naturalAspectRatio) : null;
  const other: Axis = axis === 'width' ? 'height' : 'width';
  const main = mainAxisOf(info) === axis;
  const base = sizeStyles(axis, 'fixed', { px, flexMain: main });
  return ratio ? { ...base, ...ratioSize(axis, px, ratio, modeOf(info, other)) } : base;
}

function modeStyles(info: ElementInfo, axis: Axis, mode: SizeMode): Styles {
  return sizeStyles(axis, mode, {
    px: axis === 'width' ? info.width : info.height,
    flexMain: mainAxisOf(info) === axis,
    edges: axis === 'width' ? info.boxExtras.width : info.boxExtras.height,
    contentBox: info.boxSizing === 'content-box',
  });
}

function Size({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const sizable = !disabled && infos.every((i) => i.geometry.sizable);
  const ratio = shared(infos, ratioIsOn);
  const axisField = (axis: Axis) => (
    <NumberField
      label={axis === 'width' ? 'W' : 'H'}
      title={axis === 'width' ? 'Width' : 'Height'}
      value={shared(infos, (i) => shownSize(i, axis))}
      min={0}
      disabled={!sizable}
      onCommit={(px) => writer.style((i) => typedSize(i, axis, px), [axis])}
      onScrub={(px, phase) => writer.scrub(phase, (i) => typedSize(i, axis, px))}
    />
  );
  const modeField = (axis: Axis) => (
    <Select
      label={axis === 'width' ? 'W' : 'H'}
      title={axis === 'width' ? 'Width mode' : 'Height mode'}
      value={shared(infos, (i) => modeOf(i, axis))}
      options={MODES}
      disabled={disabled}
      onChange={(mode) => writer.set((i) => modeStyles(i, axis, mode))}
    />
  );
  return (
    <>
      <div className="cv-de-row" data-trailing="">
        <FieldGrid>
          {axisField('width')}
          {axisField('height')}
        </FieldGrid>
        <IconButton
          icon={ratio === true ? 'design:link' : 'design:unlink'}
          label="Keep ratio"
          pressed={ratio === true}
          disabled={disabled}
          onClick={() =>
            writer.set((i) => {
              const modes = { width: modeOf(i, 'width'), height: modeOf(i, 'height') };
              return ratio === true
                ? ratioOff({ width: i.width, height: i.height }, modes)
                : ratioOn(i.width, i.height, modes);
            })
          }
        />
      </div>
      <div className="cv-de-row" data-trailing="">
        <FieldGrid>
          {modeField('width')}
          {modeField('height')}
        </FieldGrid>
        <span className="cv-de-spacer" />
      </div>
    </>
  );
}

const UNSET = new Set(['', 'auto', 'none', '0px', '0']);

function MinMax({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const field = (property: 'minWidth' | 'maxWidth' | 'minHeight' | 'maxHeight', name: string) => {
    const css = property.replace(/[A-Z]/, (c) => `-${c.toLowerCase()}`);
    const value = shared(infos, (i) => (UNSET.has(i[property]) ? '' : i[property]));
    return (
      <Field
        label={name}
        title={title(css)}
        value={typeof value === 'string' ? value : ''}
        mixed={value === 'mixed'}
        disabled={disabled}
        onCommit={(text) => {
          const v = lengthValue(text);
          if (v !== undefined) writer.style({ [css]: v });
        }}
      />
    );
  };
  return (
    <FieldGrid>
      {field('minWidth', 'Min W')}
      {field('maxWidth', 'Max W')}
      {field('minHeight', 'Min H')}
      {field('maxHeight', 'Max H')}
    </FieldGrid>
  );
}

const mainGap = (i: ElementInfo) => (i.flexDirection.startsWith('row') ? 'column-gap' : 'row-gap');

function AutoLayout({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const primary = infos.at(-1);
  if (!primary) return null;
  const direction = shared(infos, (i) => i.flexDirection);
  const row = typeof direction === 'string' && direction.startsWith('row');
  const reversed = typeof direction === 'string' && direction.endsWith('-reverse');
  const axes = flexAxes(primary.flexDirection, primary.writingMode, primary.direction);
  const [column, cellRow] = alignmentCell(primary.justifyContent, primary.alignItems, axes);
  const spacing = shared(infos, (i) =>
    i.justifyContent.startsWith('space-') ? i.justifyContent : 'flex-start',
  );
  const gap = (which: 'main' | 'cross') => {
    const property = (i: ElementInfo) => {
      const main = mainGap(i);
      return which === 'main' ? main : main === 'row-gap' ? 'column-gap' : 'row-gap';
    };
    const read = (i: ElementInfo) => (property(i) === 'row-gap' ? i.rowGap : i.columnGap);
    const write = (px: number | null) => (i: ElementInfo) => ({
      [property(i)]: px === null ? null : `${Math.max(0, px)}px`,
    });
    return (
      <NumberField
        label={label(row === (which === 'main') ? 'gap-h' : 'gap-v')}
        title={which === 'main' ? 'Gap' : 'Cross gap'}
        value={shared(infos, read)}
        min={0}
        disabled={disabled}
        onCommit={(px) => writer.style(write(px), [`${which}-gap`])}
        onScrub={(px, phase) => writer.scrub(phase, write(px))}
        onClear={() => writer.style(write(null), [`${which}-gap`])}
      />
    );
  };
  const setDirection = (toRow: boolean, reverse: boolean) =>
    writer.set({ 'flex-direction': `${toRow ? 'row' : 'column'}${reverse ? '-reverse' : ''}` });
  return (
    <>
      <div className="cv-de-row">
        <div className="cv-de-buttons" role="group" aria-label="Direction">
          <IconButton
            icon="design:arrow-right"
            label="Horizontal layout"
            pressed={direction !== 'mixed' && row}
            disabled={disabled}
            onClick={() => setDirection(true, reversed)}
          />
          <IconButton
            icon="design:arrow-down"
            label="Vertical layout"
            pressed={direction !== 'mixed' && !row}
            disabled={disabled}
            onClick={() => setDirection(false, reversed)}
          />
          <IconButton
            icon="design:reverse"
            label="Reverse"
            pressed={reversed}
            disabled={disabled || direction === 'mixed'}
            onClick={() => setDirection(row, !reversed)}
          />
          <IconButton
            icon="design:wrap"
            label="Wrap"
            pressed={shared(infos, (i) => i.flexWrap) === 'wrap'}
            disabled={disabled}
            onClick={() =>
              writer.set({
                'flex-wrap': shared(infos, (i) => i.flexWrap) === 'wrap' ? 'nowrap' : 'wrap',
              })
            }
          />
        </div>
      </div>
      <div className="cv-de-row" data-align="">
        <div className="cv-de-cells" role="group" aria-label="Alignment">
          {CELLS.map((name, n) => {
            const c = n % 3;
            const r = Math.floor(n / 3);
            return (
              <button
                key={name}
                type="button"
                className="cv-de-cell"
                aria-label={`Align ${name}`}
                aria-pressed={c === column && r === cellRow}
                disabled={disabled}
                onClick={() =>
                  writer.set((i) =>
                    alignmentStyles(
                      c,
                      r,
                      flexAxes(i.flexDirection, i.writingMode, i.direction),
                      i.justifyContent,
                    ),
                  )
                }
              >
                <span />
              </button>
            );
          })}
        </div>
        <div className="cv-de-stack">
          <Select
            label="Cross"
            title="Cross axis"
            value={shared(infos, (i) => i.alignItems)}
            options={CROSS.map((v) => ({ value: v, label: title(v.replace('flex-', '')) }))}
            disabled={disabled}
            onChange={(v) => writer.set({ 'align-items': v })}
          />
          <Select
            label="Space"
            title="Spacing"
            value={spacing}
            options={SPACING}
            disabled={disabled}
            onChange={(v) => writer.set({ 'justify-content': v })}
          />
        </div>
      </div>
      <div className="cv-de-group">
        <div className="cv-de-label">Gap</div>
        <Line>
          <FieldGrid>
            {gap('main')}
            {gap('cross')}
          </FieldGrid>
        </Line>
      </div>
    </>
  );
}

function Gaps({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const field = (property: 'row-gap' | 'column-gap') => {
    const write = (px: number | null) => ({
      [property]: px === null ? null : `${Math.max(0, px)}px`,
    });
    return (
      <Tokened
        writer={writer}
        title={property === 'row-gap' ? 'Row gap' : 'Column gap'}
        binding={{
          kind: 'spacing',
          properties: [property],
          write: (v) => ({ [property]: v }),
          current: undefined,
        }}
      >
        <NumberField
          label={label(property === 'row-gap' ? 'gap-v' : 'gap-h')}
          title={property === 'row-gap' ? 'Row gap' : 'Column gap'}
          value={shared(infos, (i) => (property === 'row-gap' ? i.rowGap : i.columnGap))}
          min={0}
          disabled={disabled}
          onCommit={(px) => writer.style(write(px))}
          onScrub={(px, phase) => writer.scrub(phase, write(px))}
          onClear={() => writer.style(write(null))}
        />
      </Tokened>
    );
  };
  return (
    <div className="cv-de-group">
      <div className="cv-de-label">Gap</div>
      <Line>
        <FieldGrid>
          {field('column-gap')}
          {field('row-gap')}
        </FieldGrid>
      </Line>
    </div>
  );
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Padding or margin: the horizontal and vertical pairs, or each side. */
function Spacing({ writer, property }: { writer: Writer; property: 'padding' | 'margin' }) {
  const { infos, disabled } = writer;
  const read = (i: ElementInfo) => i[property];
  const fourSided = infos.some((i) => spacingForm(read(i)).length === 4);
  const [split, setSplit] = useState<boolean | null>(null);
  const sides = split ?? fourSided;
  const name = property === 'padding' ? 'Padding' : 'Margin';
  const value = (index: number): Shared<number> => shared(infos, (i) => read(i)[index] ?? 0);
  const pair = (a: number, b: number): Shared<number> => {
    const v = shared(infos, (i) => (read(i)[a] === read(i)[b] ? (read(i)[a] ?? 0) : null));
    return v === null ? 'mixed' : v;
  };
  const write = (part: SidePart, text: string) => {
    const v = lengthValue(text, property === 'margin' ? { negative: true, auto: true } : {});
    if (v !== undefined) writer.style(spacingStyles(property, part, v));
  };
  const field = (part: SidePart, shown: Shared<number>, glyph: ReactNode, what: string) =>
    property === 'padding' ? (
      <Tokened
        key={part}
        writer={writer}
        title={`${what} ${property}`}
        binding={{
          kind: 'spacing',
          properties: Object.keys(spacingStyles(property, part, null)),
          write: (v) => spacingStyles(property, part, v),
          current: typeof shown === 'number' ? `${shown}px` : undefined,
        }}
      >
        <NumberField
          label={glyph}
          title={`${what} ${property}`}
          value={shown}
          min={0}
          disabled={disabled}
          onCommit={(px) => write(part, String(px))}
          onScrub={(px, phase) =>
            writer.scrub(phase, spacingStyles(property, part, `${Math.max(0, px)}px`))
          }
          onClear={() => write(part, '')}
        />
      </Tokened>
    ) : (
      <Field
        key={part}
        label={glyph}
        title={`${what} ${property}`}
        value={typeof shown === 'number' ? String(shown) : ''}
        mixed={shown === 'mixed'}
        disabled={disabled}
        onCommit={(text) => write(part, text)}
      />
    );
  return (
    <div className="cv-de-group">
      <div className="cv-de-label">{name}</div>
      <div className="cv-de-row" data-trailing="">
        {sides ? (
          <FieldGrid columns={4}>
            {SIDES.map((side, i) => field(side, value(i), side[0]?.toUpperCase(), title(side)))}
          </FieldGrid>
        ) : (
          <FieldGrid>
            {field('horizontal', pair(1, 3), label('pad-h'), 'Horizontal')}
            {field('vertical', pair(0, 2), label('pad-v'), 'Vertical')}
          </FieldGrid>
        )}
        <IconButton
          icon="design:sides"
          label={`Individual ${property}`}
          pressed={sides}
          disabled={disabled}
          onClick={() => setSplit(!sides)}
        />
      </div>
    </div>
  );
}

export function LayoutSection({ writer }: { writer: Writer }) {
  const { infos, disabled } = writer;
  const display = shared(infos, (i) => i.display);
  const flex = infos.length > 0 && infos.every((i) => /^(inline-)?flex$/.test(i.display));
  const anyMinMax = infos.some(
    (i) => ![i.minWidth, i.maxWidth, i.minHeight, i.maxHeight].every((v) => UNSET.has(v)),
  );
  const [minMax, setMinMax] = useState(false);
  const session = writer.edit.session;
  return (
    <Section
      title={flex ? 'Auto layout' : 'Layout'}
      actions={
        <>
          <IconButton
            icon="design:more"
            label="Min and max"
            pressed={minMax || anyMinMax}
            disabled={disabled || anyMinMax}
            onClick={() => setMinMax(!minMax)}
          />
          <IconButton
            icon={flex ? 'design:minus' : 'design:plus'}
            label={flex ? 'Remove auto layout' : 'Add auto layout'}
            shortcut={flex ? '⌥⇧A' : '⇧A'}
            disabled={disabled}
            onClick={() =>
              actions.run(flex ? 'element.removeAutoLayout' : 'element.addAutoLayout', {
                session,
                source: 'button',
              })
            }
          />
        </>
      }
    >
      <Size writer={writer} />
      {minMax || anyMinMax ? <MinMax writer={writer} /> : null}
      <Line>
        <MenuSelect
          label="Display"
          title="Display"
          value={display}
          options={DISPLAYS.map((d) => ({ value: d, label: title(d) }))}
          disabled={disabled}
          onChange={(d) => writer.set({ display: d })}
        />
      </Line>
      {flex ? <AutoLayout writer={writer} /> : <Gaps writer={writer} />}
      <Spacing writer={writer} property="padding" />
      <Spacing writer={writer} property="margin" />
    </Section>
  );
}
