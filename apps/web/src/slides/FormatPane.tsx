// The Format pane at the right (SLIDES-EDIT-008): Format Shape with Shape Options (fill, line,
// size and position) and Text Options (the text box), and Format Background. Each change is one
// batch; a slider's drag is one undo step.
import type { Op, Paint } from '@usual-office/core/slides';
import { type ReactNode, useId, useState } from 'react';

import { openPane } from '../editor/ribbon/hosts.tsx';
import { run, selectedObjects, slideView } from './commands.ts';
import { useDeckVersion } from './hooks.ts';
import { drawnLook, PX_PER_INCH, resize } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

const inches = (px: number) => `${(px / PX_PER_INCH).toFixed(2)}"`;
const fromInches = (text: string) => Number.parseFloat(text.replace(/["in\s]/g, '')) * PX_PER_INCH;
const PT_PER_PX = 0.75;

function solidColor(paint: Paint | undefined): { color: string; alpha: number } | undefined {
  if (paint?.type !== 'solid') return undefined;
  const alpha = Number.parseInt(paint.color.slice(7, 9) || 'ff', 16) / 255;
  return { color: paint.color.slice(0, 7), alpha };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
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

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="sl-pane-row">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A text box that commits when left or on Enter. */
function Field({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
}) {
  return <FieldInput key={value} label={label} value={value} onCommit={onCommit} />;
}

function FieldInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="sl-pane-field"
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && draft !== value) onCommit(draft);
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
}

/** A slider whose drag is one undo step (the batches join by key until it is let go). */
function Slider({
  label,
  value,
  onChange,
  onDone,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onDone: () => void;
}) {
  return (
    <input
      type="range"
      className="sl-pane-slider"
      aria-label={label}
      min={0}
      max={100}
      value={Math.round(value)}
      onChange={(e) => onChange(Number(e.currentTarget.value))}
      onPointerUp={onDone}
      onKeyUp={onDone}
    />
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

const hexAlpha = (color: string, alpha: number) =>
  alpha >= 1 ? color : { rgb: color, mods: [{ alpha: Math.round(alpha * 1000) / 1000 }] };

function ShapeOptions({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const slide = useView(view, (s) => s.slide);
  const objects = selectedObjects(book, view);
  const first = objects[0];
  const name = useId();
  if (!first) return <p className="sl-pane-empty">No object is selected.</p>;
  const shapes = objects.map((o) => o.id);
  const look = drawnLook(book, slide, first.id);
  const fill = solidColor(look?.fill);
  const line = look?.line;
  const lineColor = solidColor(line?.paint);
  const update = (set: Record<string, unknown>, key?: string) =>
    run(book, [{ type: 'updateShapes', shapes, set } as Op], key);
  const lined = first.kind !== 'table' && first.kind !== 'group';
  return (
    <>
      {first.kind !== 'connector' && (
        <Section title="Fill">
          <Radio
            name={`${name}-fill`}
            label="No fill"
            checked={!look?.fill}
            onChange={() => update({ fill: { type: 'none' } })}
          />
          <Radio
            name={`${name}-fill`}
            label="Solid fill"
            checked={!!fill}
            onChange={() => update({ fill: { type: 'solid', color: fill?.color ?? '#2f6fb0' } })}
          />
          {fill && (
            <>
              <Row label="Color">
                <input
                  type="color"
                  aria-label="Fill Color"
                  value={fill.color}
                  onChange={(e) =>
                    update(
                      {
                        fill: { type: 'solid', color: hexAlpha(e.currentTarget.value, fill.alpha) },
                      },
                      'fill-color',
                    )
                  }
                />
              </Row>
              <Row label="Transparency">
                <Slider
                  label="Fill Transparency"
                  value={(1 - fill.alpha) * 100}
                  onChange={(v) =>
                    update(
                      { fill: { type: 'solid', color: hexAlpha(fill.color, 1 - v / 100) } },
                      'fill-alpha',
                    )
                  }
                  onDone={() => book.seal()}
                />
              </Row>
            </>
          )}
        </Section>
      )}
      {lined && (
        <Section title="Line">
          <Radio
            name={`${name}-line`}
            label="No line"
            checked={!lineColor}
            onChange={() => update({ line: { fill: { type: 'none' } } })}
          />
          <Radio
            name={`${name}-line`}
            label="Solid line"
            checked={!!lineColor}
            onChange={() =>
              update({ line: { fill: { type: 'solid', color: lineColor?.color ?? '#000000' } } })
            }
          />
          {lineColor && line && (
            <>
              <Row label="Color">
                <input
                  type="color"
                  aria-label="Line Color"
                  value={lineColor.color}
                  onChange={(e) =>
                    update(
                      { line: { fill: { type: 'solid', color: e.currentTarget.value } } },
                      'line-color',
                    )
                  }
                />
              </Row>
              <Row label="Width">
                <Field
                  label="Line Width"
                  value={`${Math.round(line.width * PT_PER_PX * 100) / 100} pt`}
                  onCommit={(t) => {
                    const pt = Number.parseFloat(t);
                    if (pt >= 0 && pt <= 1584) update({ line: { width: pt } });
                  }}
                />
              </Row>
              <Row label="Dash type">
                <select
                  className="sl-pane-select"
                  aria-label="Dash type"
                  value={line.dash?.length ? 'dash' : 'solid'}
                  onChange={(e) => update({ line: { dash: e.currentTarget.value } })}
                >
                  {[
                    ['solid', 'Solid'],
                    ['sysDot', 'Round Dot'],
                    ['sysDash', 'Square Dot'],
                    ['dash', 'Dash'],
                    ['dashDot', 'Dash Dot'],
                    ['lgDash', 'Long Dash'],
                    ['lgDashDot', 'Long Dash Dot'],
                    ['lgDashDotDot', 'Long Dash Dot Dot'],
                  ].map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                </select>
              </Row>
            </>
          )}
        </Section>
      )}
      <Section title="Size">
        <Row label="Height">
          <Field
            label="Shape Height"
            value={inches(first.height)}
            onCommit={(t) => resize(book, view, 'height', fromInches(t))}
          />
        </Row>
        <Row label="Width">
          <Field
            label="Shape Width"
            value={inches(first.width)}
            onCommit={(t) => resize(book, view, 'width', fromInches(t))}
          />
        </Row>
        <Row label="Rotation">
          <Field
            label="Rotation"
            value={`${Math.round(first.rotation * 10) / 10}°`}
            onCommit={(t) => {
              const deg = Number.parseFloat(t);
              if (Number.isFinite(deg)) update({ rotation: ((deg % 360) + 360) % 360 });
            }}
          />
        </Row>
      </Section>
      <Section title="Position">
        <Row label="Horizontal position">
          <Field
            label="Horizontal position"
            value={inches(first.x)}
            onCommit={(t) => {
              const x = fromInches(t);
              if (Number.isFinite(x))
                run(book, [{ type: 'updateShape', shape: first.id, set: { x } }]);
            }}
          />
        </Row>
        <Row label="Vertical position">
          <Field
            label="Vertical position"
            value={inches(first.y)}
            onCommit={(t) => {
              const y = fromInches(t);
              if (Number.isFinite(y))
                run(book, [{ type: 'updateShape', shape: first.id, set: { y } }]);
            }}
          />
        </Row>
      </Section>
    </>
  );
}

function TextOptions({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const objects = selectedObjects(book, view).filter((o) => o.text);
  const first = objects[0];
  const name = useId();
  if (!first) return <p className="sl-pane-empty">No text is selected.</p>;
  let body;
  try {
    body = book.deck.textFormat(first.id, 0, 0).body;
  } catch {
    return null;
  }
  const set = (s: Record<string, unknown>) =>
    run(
      book,
      objects.map((o) => ({ type: 'setBodyProperties', target: o.id, set: s }) as Op),
    );
  const [left, top, right, bottom] = body.insets;
  const inset = (side: 'left' | 'top' | 'right' | 'bottom', label: string, px: number) => (
    <Row label={label}>
      <Field
        label={`${label} margin`}
        value={inches(px)}
        onCommit={(t) => {
          const v = fromInches(t);
          if (v >= 0) set({ insets: { [side]: v } });
        }}
      />
    </Row>
  );
  return (
    <Section title="Text Box">
      <Row label="Vertical alignment">
        <select
          className="sl-pane-select"
          aria-label="Vertical alignment"
          value={body.anchor}
          onChange={(e) => set({ anchor: e.currentTarget.value })}
        >
          <option value="top">Top</option>
          <option value="middle">Middle</option>
          <option value="bottom">Bottom</option>
        </select>
      </Row>
      <Radio
        name={`${name}-fit`}
        label="Do not Autofit"
        checked={body.autofit === 'none'}
        onChange={() => set({ autofit: 'none' })}
      />
      <Radio
        name={`${name}-fit`}
        label="Shrink text on overflow"
        checked={body.autofit === 'shrink'}
        onChange={() => set({ autofit: { shrink: {} } })}
      />
      <Radio
        name={`${name}-fit`}
        label="Resize shape to fit text"
        checked={body.autofit === 'resize'}
        onChange={() => set({ autofit: 'resize' })}
      />
      {inset('left', 'Left', left)}
      {inset('right', 'Right', right)}
      {inset('top', 'Top', top)}
      {inset('bottom', 'Bottom', bottom)}
      <label className="sl-pane-check">
        <input
          type="checkbox"
          checked={body.wrap}
          onChange={(e) => set({ wrap: e.currentTarget.checked })}
        />
        Wrap text in shape
      </label>
    </Section>
  );
}

function FormatShape({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const [tab, setTab] = useState<'shape' | 'text'>('shape');
  return (
    <div className="sl-pane">
      <div className="sl-pane-tabs" role="tablist">
        {(
          [
            ['shape', 'Shape Options'],
            ['text', 'Text Options'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className="sl-pane-tab"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'shape' ? (
        <ShapeOptions book={book} view={view} />
      ) : (
        <TextOptions book={book} view={view} />
      )}
    </div>
  );
}

function FormatBackground({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const slides = useView(view, (s) => s.slides);
  const name = useId();
  if (!slide) return null;
  // The background is the display list's first item, with the slide's id.
  const drawn = drawnLook(book, slide, slide)?.fill;
  const color = drawn?.type === 'solid' ? drawn.color.slice(0, 7) : '#ffffff';
  const targets = slides.length ? [...slides] : [slide];
  const hidden = slideView(book, slide)?.showMasterShapes === false;
  return (
    <div className="sl-pane">
      <Section title="Fill">
        <Radio name={`${name}-bg`} label="Solid fill" checked onChange={() => undefined} />
        <Row label="Color">
          <input
            type="color"
            aria-label="Background Color"
            value={color}
            onChange={(e) =>
              run(
                book,
                [
                  {
                    type: 'setBackground',
                    targets,
                    fill: { type: 'solid', color: e.currentTarget.value },
                  },
                ],
                'background-color',
              )
            }
          />
        </Row>
        <label className="sl-pane-check">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(e) =>
              run(
                book,
                targets.map((s) => ({
                  type: 'updateSlide',
                  slide: s,
                  set: { showMasterShapes: !e.currentTarget.checked },
                })),
              )
            }
          />
          Hide background graphics
        </label>
      </Section>
      <div className="sl-pane-buttons">
        <button
          type="button"
          className="x-btn-secondary"
          onClick={() =>
            run(book, [{ type: 'setBackground', targets: 'all', fill: { type: 'solid', color } }])
          }
        >
          Apply to All
        </button>
        <button
          type="button"
          className="x-btn-secondary"
          onClick={() => run(book, [{ type: 'setBackground', targets, fill: null }])}
        >
          Reset Background
        </button>
      </div>
    </div>
  );
}

export function openFormatShape(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-format-shape',
    title: 'Format Shape',
    render: () => <FormatShape book={book} view={view} />,
  });
}

export function openFormatBackground(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-format-background',
    title: 'Format Background',
    render: () => <FormatBackground book={book} view={view} />,
  });
}
