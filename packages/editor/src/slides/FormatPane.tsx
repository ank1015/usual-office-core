// The Format Options pane (SLIDES-EDIT-008), as PowerPoint for the web has it: Shape Options
// (size, rotation, Lock Aspect Ratio), Text Options (autofit and margins), Shadow and
// Reflection. Each change is one batch; a slider's drag is one undo step.
import type { EffectsView, Op } from '@usual-office/core/slides';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { Icon, MenuButton } from '../editor/ribbon/controls.tsx';
import { openPane } from '../editor/ribbon/hosts.tsx';
import { colorMenu } from './menus.tsx';
import { run, selectedObjects } from './commands.ts';
import { useDeckVersion } from './hooks.ts';
import { drawnLook, PX_PER_INCH, resize, themeSwatches } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

const PT_PER_PX = 0.75;
const inches = (px: number) => `${Math.round((px / PX_PER_INCH) * 1000) / 1000}"`;
const fromInches = (text: string) => Number.parseFloat(text.replace(/["in\s]/g, '')) * PX_PER_INCH;

export function Section({
  title,
  open: initial = false,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return (
    <section className="sl-pane-section">
      <button
        type="button"
        className="sl-pane-section-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon icon={open ? 'chevron-down' : 'chevron-right'} />
        {title}
      </button>
      {open && (
        <div id={id} className="sl-pane-section-body">
          {children}
        </div>
      )}
    </section>
  );
}

/** A text box with up and down arrows that commits when left, on Enter, or on an arrow. */
function Spin({
  label,
  value,
  step,
  onCommit,
}: {
  label: string;
  value: string;
  step: (by: 1 | -1) => void;
  onCommit: (text: string) => void;
}) {
  return <SpinInput key={value} label={label} value={value} step={step} onCommit={onCommit} />;
}

function SpinInput({
  label,
  value,
  step,
  onCommit,
}: {
  label: string;
  value: string;
  step: (by: 1 | -1) => void;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <label className="sl-pane-row">
      <span>{label}</span>
      <span className="sl-spin">
        <input
          className="sl-pane-field"
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => draft !== value && onCommit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft !== value) onCommit(draft);
            if (e.key === 'Escape') setDraft(value);
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              step(e.key === 'ArrowUp' ? 1 : -1);
            }
          }}
        />
        <span className="sl-spin-arrows">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Increase ${label}`}
            onClick={() => step(1)}
          >
            <Icon icon="chevron-up" />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Decrease ${label}`}
            onClick={() => step(-1)}
          >
            <Icon icon="chevron-down" />
          </button>
        </span>
      </span>
    </label>
  );
}

/** A slider with its value at the right; a drag is one undo step. */
export function Slider({
  label,
  value,
  min = 0,
  max,
  unit,
  onChange,
  onDone,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  unit: string;
  onChange: (value: number) => void;
  onDone: () => void;
}) {
  // Coalesce high-frequency slider drags to at most 1 WASM commit per animation frame while
  // keeping the slider thumb and readout responsive at 60fps.
  const [draft, setDraft] = useState<number | undefined>(undefined);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const pending = useRef<number | undefined>(undefined);
  const raf = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (raf.current !== undefined) cancelAnimationFrame(raf.current);
    },
    [],
  );

  const flush = () => {
    if (raf.current !== undefined) {
      cancelAnimationFrame(raf.current);
      raf.current = undefined;
    }
    const next = pending.current;
    pending.current = undefined;
    if (next !== undefined) onChangeRef.current(next);
  };

  const commitDone = () => {
    flush();
    setDraft(undefined);
    onDone();
  };

  const shown = draft ?? value;
  return (
    <label className="sl-pane-slider-row">
      <span>{label}</span>
      <input
        type="range"
        className="sl-pane-slider"
        aria-label={label}
        min={min}
        max={max}
        value={Math.round(shown)}
        onChange={(e) => {
          const next = Number(e.currentTarget.value);
          setDraft(next);
          pending.current = next;
          if (raf.current === undefined) {
            raf.current = requestAnimationFrame(() => {
              raf.current = undefined;
              const v = pending.current;
              pending.current = undefined;
              if (v !== undefined) onChangeRef.current(v);
            });
          }
        }}
        onPointerUp={commitDone}
        onKeyUp={commitDone}
        onBlur={commitDone}
      />
      <span className="sl-pane-value">
        {Math.round(shown)}
        {unit}
      </span>
    </label>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="sl-pane-switch-row">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="sl-pane-switch"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    </label>
  );
}

function Radio({
  name,
  label,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="sl-pane-check">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}

/** Shadow and Reflection as the pane shows them, in its units; PowerPoint's values when off. */
export type Shadow = {
  on: boolean;
  color: string;
  transparency: number;
  blur: number;
  angle: number;
  distance: number;
};
export type Reflection = {
  on: boolean;
  transparency: number;
  size: number;
  blur: number;
  distance: number;
};

export function shadowOf(effects: EffectsView | undefined): Shadow {
  const s = effects?.shadow;
  if (!s) return { on: false, color: '#000000', transparency: 60, blur: 5, angle: 45, distance: 3 };
  const alpha = Number.parseInt(s.color.slice(7, 9) || 'ff', 16) / 255;
  return {
    on: true,
    color: s.color.slice(0, 7),
    transparency: Math.round((1 - alpha) * 100),
    blur: s.blur * PT_PER_PX,
    angle: s.direction,
    distance: s.distance * PT_PER_PX,
  };
}

export function reflectionOf(effects: EffectsView | undefined): Reflection {
  const r = effects?.reflection;
  if (!r) return { on: false, transparency: 50, size: 54, blur: 0, distance: 4 };
  return {
    on: true,
    transparency: Math.round((1 - r.opacity) * 100),
    size: Math.round(r.size * 100),
    blur: r.blur * PT_PER_PX,
    distance: r.distance * PT_PER_PX,
  };
}

/** Both effects as `updateShape` sets them: a change to one keeps the other, and the glow and
 * soft edges the object has. */
export function effectsSet(shadow: Shadow, reflection: Reflection, kept: EffectsView | undefined) {
  const alpha = Math.round((1 - shadow.transparency / 100) * 1000) / 1000;
  const glow = kept?.glow;
  return {
    effects: {
      ...(glow && { glow: { color: glow[0], radius: glow[1] } }),
      ...(kept?.softEdge !== undefined && { softEdges: { radius: kept.softEdge } }),
      ...(shadow.on && {
        shadow: {
          color: alpha >= 1 ? shadow.color : { rgb: shadow.color, mods: [{ alpha }] },
          blur: shadow.blur / PT_PER_PX,
          distance: shadow.distance / PT_PER_PX,
          angle: shadow.angle,
        },
      }),
      ...(reflection.on && {
        reflection: {
          transparency: reflection.transparency / 100,
          size: reflection.size / 100,
          blur: reflection.blur / PT_PER_PX,
          distance: reflection.distance / PT_PER_PX,
        },
      }),
    },
  };
}

/** An object's shadow, reflection, glow and soft edges as `updateShape` sets them, for Format
 * Painter. */
export function effectsOf(effects: EffectsView | undefined) {
  return effectsSet(shadowOf(effects), reflectionOf(effects), effects).effects;
}

function FormatOptions({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const slide = useView(view, (s) => s.slide);
  const name = useId();
  const objects = selectedObjects(book, view);
  const first = objects[0];
  if (!first) return <p className="sl-pane-empty">No object is selected.</p>;
  const shapes = objects.map((o) => o.id);
  const update = (set: Record<string, unknown>, key?: string) =>
    run(book, [{ type: 'updateShapes', shapes, set } as Op], key);
  const locked = first.locks.includes('aspect');
  const size = (side: 'width' | 'height', px: number) => resize(book, view, side, px, locked);
  const turn = (deg: number) => update({ rotation: ((deg % 360) + 360) % 360 });
  const look = drawnLook(book, slide, first.id);
  const shadow = shadowOf(look?.effects);
  const reflection = reflectionOf(look?.effects);
  const setShadow = (next: Partial<Shadow>, key?: string) =>
    update(effectsSet({ ...shadow, on: true, ...next }, reflection, look?.effects), key);
  const setReflection = (next: Partial<Reflection>, key?: string) =>
    update(effectsSet(shadow, { ...reflection, on: true, ...next }, look?.effects), key);
  const texts = objects.filter((o) => o.text);
  let body;
  try {
    body = texts[0] ? book.deck.textFormat(texts[0].id, 0, 0).body : undefined;
  } catch {
    body = undefined;
  }
  const setBody = (s: Record<string, unknown>) =>
    run(
      book,
      texts.map((o) => ({ type: 'setBodyProperties', target: o.id, set: s }) as Op),
    );
  const step = 0.1 * PX_PER_INCH;
  const margin = (side: 'left' | 'right' | 'top' | 'bottom', label: string, px: number) => (
    <Spin
      label={label}
      value={inches(px)}
      step={(by) => setBody({ insets: { [side]: Math.max(0, px + by * step) } })}
      onCommit={(t) => {
        const v = fromInches(t);
        if (v >= 0) setBody({ insets: { [side]: v } });
      }}
    />
  );
  const [left, top, right, bottom] = body?.insets ?? [0, 0, 0, 0];
  return (
    <div className="sl-pane">
      <Section title="Shape Options" open>
        <Spin
          label="Width"
          value={inches(first.width)}
          step={(by) => size('width', first.width + by * step)}
          onCommit={(t) => size('width', fromInches(t))}
        />
        <Spin
          label="Height"
          value={inches(first.height)}
          step={(by) => size('height', first.height + by * step)}
          onCommit={(t) => size('height', fromInches(t))}
        />
        <Spin
          label="Rotation Angle"
          value={`${Math.round(first.rotation * 10) / 10}°`}
          step={(by) => turn(first.rotation + by)}
          onCommit={(t) => {
            const deg = Number.parseFloat(t);
            if (Number.isFinite(deg)) turn(deg);
          }}
        />
        <label className="sl-pane-check">
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) => update({ locks: { aspect: e.currentTarget.checked } })}
          />
          Lock Aspect Ratio
        </label>
      </Section>
      {body && (
        <Section title="Text Options" open>
          <Radio
            name={`${name}-fit`}
            label="Do not Autofit"
            checked={body.autofit === 'none'}
            onChange={() => setBody({ autofit: 'none' })}
          />
          <Radio
            name={`${name}-fit`}
            label="Shrink text on overflow"
            checked={body.autofit === 'shrink'}
            onChange={() => setBody({ autofit: { shrink: {} } })}
          />
          <Radio
            name={`${name}-fit`}
            label="Resize shape to fit text"
            checked={body.autofit === 'resize'}
            onChange={() => setBody({ autofit: 'resize' })}
          />
          {margin('left', 'Left Margin', left)}
          {margin('right', 'Right Margin', right)}
          {margin('top', 'Top Margin', top)}
          {margin('bottom', 'Bottom Margin', bottom)}
        </Section>
      )}
      <Section title="Shadow">
        <Switch
          label="Add Shadow"
          checked={shadow.on}
          onChange={(on) => update(effectsSet({ ...shadow, on }, reflection, look?.effects))}
        />
        <div className="sl-pane-row">
          <span>Color</span>
          <MenuButton
            label="Shadow Color"
            icon="fill-color"
            menuRole="dialog"
            menuClassName="x-color-menu"
            menu={() =>
              colorMenu({
                value: shadow.color,
                theme: themeSwatches(book),
                onPick: (color) => color && setShadow({ color }),
              })
            }
          />
        </div>
        <Slider
          label="Transparency"
          value={shadow.transparency}
          max={100}
          unit="%"
          onChange={(v) => setShadow({ transparency: v }, 'shadow-transparency')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Blur"
          value={shadow.blur}
          max={100}
          unit="pt"
          onChange={(v) => setShadow({ blur: v }, 'shadow-blur')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Angle"
          value={shadow.angle}
          max={359}
          unit="°"
          onChange={(v) => setShadow({ angle: v }, 'shadow-angle')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Distance"
          value={shadow.distance}
          max={200}
          unit="pt"
          onChange={(v) => setShadow({ distance: v }, 'shadow-distance')}
          onDone={() => book.seal()}
        />
      </Section>
      <Section title="Reflection">
        <Switch
          label="Add Reflection"
          checked={reflection.on}
          onChange={(on) => update(effectsSet(shadow, { ...reflection, on }, look?.effects))}
        />
        <Slider
          label="Transparency"
          value={reflection.transparency}
          max={100}
          unit="%"
          onChange={(v) => setReflection({ transparency: v }, 'reflection-transparency')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Size"
          value={reflection.size}
          max={100}
          unit="%"
          onChange={(v) => setReflection({ size: v }, 'reflection-size')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Blur"
          value={reflection.blur}
          max={100}
          unit="pt"
          onChange={(v) => setReflection({ blur: v }, 'reflection-blur')}
          onDone={() => book.seal()}
        />
        <Slider
          label="Distance"
          value={reflection.distance}
          max={100}
          unit="pt"
          onChange={(v) => setReflection({ distance: v }, 'reflection-distance')}
          onDone={() => book.seal()}
        />
      </Section>
    </div>
  );
}

export function openFormatShape(book: SlidesBook, view: SlidesView): void {
  openPane(
    {
      id: 'slides-format-options',
      title: 'Format Options',
      render: () => <FormatOptions book={book} view={view} />,
    },
    view.editor,
  );
}
