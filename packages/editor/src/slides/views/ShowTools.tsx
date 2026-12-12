// The slide show bar's tools, as PowerPoint for the web's (`220-` to `230-`): See All Slides,
// Drawing Tools (Laser Pointer, Pen, Highlighter, Eraser, Erase All Ink on Slide and twelve
// colours) and End Show. Ink lasts while the show runs and is dropped at its end, as there.
// PowerPoint's camera button (Cameo) is left out, as the catalogue leaves Cameo out; its
// Options button opens nothing that could be seen, so it is left out too.
import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { endShow } from './mode.ts';
import { SlideCanvas } from './SlideCanvas.tsx';
import './show-tools.css';

export type Tool = 'laser' | 'pen' | 'highlighter' | 'eraser';

/** The Drawing Tools menu's colours, in its order. */
export const INK_COLORS = [
  ['White', '#ffffff'],
  ['Black', '#000000'],
  ['Dark Red', '#b22222'],
  ['Red', '#ff0000'],
  ['Orange', '#ffa500'],
  ['Yellow', '#ffff00'],
  ['Light Green', '#00ff00'],
  ['Green', '#008000'],
  ['Light Blue', '#00bfff'],
  ['Blue', '#0000ff'],
  ['Dark Blue', '#00008b'],
  ['Purple', '#800080'],
] as const;

type Stroke = { tool: 'pen' | 'highlighter'; color: string; points: number[] };

/** Widths in slide px, as PowerPoint's ink measures on a 1280 px slide. */
const WIDTH = { pen: 3.75, highlighter: 12 };

/** The show's tools: the tool on, the colours, each slide's ink and See All Slides. */
export function useShowTools() {
  const [tool, setTool] = useState<Tool | undefined>();
  const [colors, setColors] = useState({ pen: '#ff0000', highlighter: '#ffff00' });
  const [last, setLast] = useState<'pen' | 'highlighter'>('pen');
  const [ink, setInk] = useState<Record<string, Stroke[]>>({});
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState(false);
  return {
    tool,
    colors,
    ink,
    all,
    menu,
    setMenu,
    setAll,
    /** The laser's colour: the last ink tool's. */
    laser: colors[last],
    choose(next: Tool) {
      setTool(next);
      if (next === 'pen' || next === 'highlighter') setLast(next);
      setMenu(false);
    },
    color(value: string) {
      const target = tool === 'pen' || tool === 'highlighter' ? tool : last;
      setColors((c) => ({ ...c, [target]: value }));
      setMenu(false);
    },
    setInk,
  };
}

export type ShowTools = ReturnType<typeof useShowTools>;

function ToolIcon({ tool, tools }: { tool: Tool; tools: ShowTools }) {
  const bar = tool === 'pen' || tool === 'highlighter' ? tools.colors[tool] : undefined;
  return (
    <span className="sl-ink-icon">
      <Icon icon={`show:${tool}`} size={16} />
      {bar && <span className="sl-ink-bar" style={{ background: bar }} />}
    </span>
  );
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/** The bar's buttons after Next. */
export function ShowButtons({
  book,
  view,
  tools,
}: {
  book: SlidesBook;
  view: SlidesView;
  tools: ShowTools;
}) {
  const on = tools.tool;
  const color = on === 'pen' || on === 'highlighter' ? tools.colors[on] : tools.laser;
  return (
    <>
      <span className="sl-show-divider" />
      <button
        type="button"
        className="sl-show-button"
        aria-label="See All Slides"
        data-tip="See All Slides"
        onClick={(e) => {
          stop(e);
          tools.setAll(true);
        }}
      >
        <Icon icon="show:all-slides" size={16} />
      </button>
      <span className="sl-ink-anchor">
        <button
          type="button"
          className="sl-show-button"
          aria-label="Drawing Tools"
          aria-haspopup="menu"
          aria-expanded={tools.menu}
          data-tip={tools.menu ? undefined : 'Drawing Tools'}
          onClick={(e) => {
            stop(e);
            tools.setMenu(!tools.menu);
          }}
        >
          {on && on !== 'eraser' ? (
            <ToolIcon tool={on} tools={tools} />
          ) : (
            <Icon icon={on ? 'show:eraser' : 'show:drawing-tools'} size={16} />
          )}
        </button>
        {tools.menu && (
          <div className="sl-ink-menu" role="menu" aria-label="Drawing Tools" onClick={stop}>
            {(
              [
                ['laser', 'Laser Pointer'],
                ['pen', 'Pen'],
                ['highlighter', 'Highlighter'],
                ['eraser', 'Eraser'],
              ] as const
            ).map(([tool, label]) => (
              <button
                key={tool}
                type="button"
                role="menuitemradio"
                aria-checked={on === tool}
                className="sl-ink-item"
                onClick={() => tools.choose(tool)}
              >
                <ToolIcon tool={tool} tools={tools} />
                {label}
              </button>
            ))}
            <button
              type="button"
              role="menuitem"
              className="sl-ink-item"
              onClick={() => {
                const slide = view.state.slide;
                if (slide) tools.setInk((ink) => ({ ...ink, [slide]: [] }));
                tools.setMenu(false);
              }}
            >
              <span className="sl-ink-icon">
                <Icon icon="show:erase-all" size={16} />
              </span>
              Erase All Ink on Slide
            </button>
            <div className="sl-ink-colors" role="group" aria-label="Ink Color">
              {INK_COLORS.map(([name, value]) => (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-label={name}
                  aria-checked={color === value}
                  className="sl-ink-color"
                  style={{ background: value }}
                  onClick={() => tools.color(value)}
                />
              ))}
            </div>
          </div>
        )}
      </span>
      <button
        type="button"
        className="sl-show-button"
        aria-label="End Show"
        data-tip="End Show"
        onClick={(e) => {
          stop(e);
          endShow(book, view);
        }}
      >
        <Icon icon="show:end-show" size={16} />
      </button>
    </>
  );
}

function hits(stroke: Stroke, x: number, y: number, room: number): boolean {
  const r = room + WIDTH[stroke.tool] / 2;
  const p = stroke.points;
  for (let i = 0; i + 1 < p.length; i += 2) {
    const ax = p[i] ?? 0;
    const ay = p[i + 1] ?? 0;
    const bx = p[i + 2] ?? ax;
    const by = p[i + 3] ?? ay;
    const dx = bx - ax;
    const dy = by - ay;
    const t =
      dx || dy
        ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
        : 0;
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= r) return true;
  }
  return false;
}

/** The ink over the shown slide, drawn while a pen, highlighter or eraser is on; the laser's
 * dot follows the pointer. */
export function InkLayer({
  slide,
  tools,
  left,
  top,
  width,
  height,
  slideWidth,
}: {
  slide: string;
  tools: ShowTools;
  left: number;
  top: number;
  width: number;
  height: number;
  slideWidth: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | undefined>(undefined);
  const [dot, setDot] = useState<{ x: number; y: number } | undefined>();
  const strokes = tools.ink[slide] ?? [];
  const scale = width / slideWidth;
  const [, redraw] = useState(0);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    for (const s of drawing.current ? [...strokes, drawing.current] : strokes) {
      const p = s.points;
      ctx.beginPath();
      ctx.moveTo(p[0] ?? 0, p[1] ?? 0);
      for (let i = 2; i + 1 < p.length; i += 2) ctx.lineTo(p[i] ?? 0, p[i + 1] ?? 0);
      if (p.length === 2) ctx.lineTo((p[0] ?? 0) + 0.01, p[1] ?? 0);
      ctx.globalAlpha = s.tool === 'highlighter' ? 0.4 : 1;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = WIDTH[s.tool];
      ctx.lineCap = s.tool === 'highlighter' ? 'square' : 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  });

  const at = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale };
  };
  const erase = (x: number, y: number) => {
    if (strokes.some((s) => hits(s, x, y, 4 / scale)))
      tools.setInk((ink) => ({
        ...ink,
        [slide]: (ink[slide] ?? []).filter((s) => !hits(s, x, y, 4 / scale)),
      }));
  };
  const inking = tools.tool && tools.tool !== 'laser';

  return (
    <div
      className="sl-ink"
      data-tool={tools.tool}
      style={{ left, top, width, height, pointerEvents: tools.tool ? 'auto' : 'none' }}
      onPointerDown={(e) => {
        if (!inking || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const { x, y } = at(e);
        if (tools.tool === 'eraser') erase(x, y);
        else if (tools.tool === 'pen' || tools.tool === 'highlighter')
          drawing.current = { tool: tools.tool, color: tools.colors[tools.tool], points: [x, y] };
        redraw((n) => n + 1);
      }}
      onPointerMove={(e) => {
        const { x, y } = at(e);
        if (tools.tool === 'laser') setDot({ x: x * scale, y: y * scale });
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (tools.tool === 'eraser') erase(x, y);
        else if (drawing.current) {
          drawing.current.points.push(x, y);
          redraw((n) => n + 1);
        }
      }}
      onPointerUp={() => {
        const done = drawing.current;
        drawing.current = undefined;
        if (done) tools.setInk((ink) => ({ ...ink, [slide]: [...(ink[slide] ?? []), done] }));
      }}
      onPointerLeave={() => setDot(undefined)}
      onClick={(e) => {
        // Ink tools draw; a click does not move on.
        if (inking) e.stopPropagation();
      }}
    >
      <canvas ref={canvas} style={{ width, height }} aria-label="Ink" role="img" />
      {tools.tool === 'laser' && dot && (
        <span
          className="sl-laser"
          style={{ left: dot.x, top: dot.y, '--laser': tools.laser } as CSSProperties}
        />
      )}
    </div>
  );
}

/** See All Slides: every slide's picture; one clicked is shown, the back arrow returns. */
export function AllSlides({
  book,
  view,
  tools,
  version,
  repaint,
}: {
  book: SlidesBook;
  view: SlidesView;
  tools: ShowTools;
  version: string | number;
  repaint: number;
}) {
  const shown = useView(view, (s) => s.slide);
  const summary = book.deck.summary();
  const width = 239;
  const height = Math.round((width * summary.height) / summary.width);
  return (
    <div
      className="sl-all-slides"
      role="dialog"
      aria-label="All Slides"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') tools.setAll(false);
      }}
    >
      <button
        type="button"
        className="sl-all-back"
        aria-label="Back"
        autoFocus
        onClick={() => tools.setAll(false)}
      >
        <Icon icon="show:back" size={32} />
      </button>
      <ol className="sl-all-grid">
        {summary.slides.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              className="sl-all-thumb"
              aria-label={`Slide ${i + 1}`}
              aria-current={s.id === shown ? 'true' : undefined}
              onClick={() => {
                view.show(s.id);
                view.set({ ended: false });
                tools.setAll(false);
              }}
            >
              <SlideCanvas
                book={book}
                slide={s.id}
                width={width}
                height={height}
                version={`${version}:${s.revision}`}
                repaint={repaint}
              />
            </button>
            <span className="sl-all-number">{i + 1}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
