// Format Painter (SLIDES-RIBBON-002): copies the selection's formatting — an object's fill,
// outline, effects and text, or the text's — and puts it on what is selected next. A
// double-click keeps it on until Escape or a click on the button.
import type { Op, RunFormat, RunSet } from '@usual-office/core/slides';

import { run, selectedObjects, textTargets } from './commands.ts';
import { effectsOf } from './FormatPane.tsx';
import { drawnLook } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';
import { isEventFor } from '../host.tsx';

const PT_PER_PX = 0.75;

type Copied = { shape: Record<string, unknown> | undefined; text: RunSet | undefined };

// Each editor's own painter, by its view: painting in one leaves another's as it is.
const stops = new WeakMap<SlidesView, () => void>();

/** A drawn colour, `#rrggbb` or `#rrggbbaa`, as an op sets it: its alpha as a modifier. */
function colorSpec(color: string): string | { rgb: string; mods: { alpha: number }[] } {
  const alpha = color.length === 9 ? Number.parseInt(color.slice(7), 16) / 255 : 1;
  return alpha >= 1 ? color.slice(0, 7) : { rgb: color.slice(0, 7), mods: [{ alpha }] };
}

function runSet(r: RunFormat | undefined): RunSet | undefined {
  if (!r) return undefined;
  const set: RunSet = {};
  if (r.font !== undefined) set.font = r.font;
  if (r.size !== undefined) set.size = r.size;
  set.bold = r.bold ?? false;
  set.italic = r.italic ?? false;
  set.underline = r.underline ?? 'none';
  set.strike = r.strike ?? 'none';
  set.baseline = r.baseline ?? 0;
  if (r.color !== undefined) set.color = colorSpec(r.color);
  set.highlight =
    r.highlight === undefined || r.highlight === 'none' ? null : colorSpec(r.highlight);
  return set;
}

function copy(book: SlidesBook, view: SlidesView): Copied | undefined {
  const { editing, slide } = view.state;
  const target = textTargets(book, view)[0];
  let text: RunSet | undefined;
  try {
    text = target ? runSet(book.deck.textFormat(target.id, target.from, target.to).run) : undefined;
  } catch {
    text = undefined;
  }
  if (editing) return { shape: undefined, text };
  const first = selectedObjects(book, view)[0];
  if (!first) return undefined;
  const look = drawnLook(book, slide, first.id);
  const shape: Record<string, unknown> = {};
  if (look?.fill?.type === 'solid')
    shape.fill = { type: 'solid', color: colorSpec(look.fill.color) };
  else if (look && !look.fill) shape.fill = { type: 'none' };
  if (look?.line?.paint.type === 'solid')
    shape.line = {
      fill: { type: 'solid', color: colorSpec(look.line.paint.color) },
      width: Math.round(look.line.width * PT_PER_PX * 100) / 100,
    };
  else if (look && !look.line) shape.line = { fill: { type: 'none' } };
  if (look) shape.effects = effectsOf(look.effects);
  return { shape: Object.keys(shape).length ? shape : undefined, text };
}

function paint(book: SlidesBook, view: SlidesView, copied: Copied, from: readonly string[]) {
  const { editing, objects } = view.state;
  const ops: Op[] = [];
  if (editing && editing.anchor !== editing.focus) {
    if (copied.text) {
      const [a, b] = [editing.anchor, editing.focus].toSorted((x, y) => x - y);
      ops.push({
        type: 'formatText',
        target: editing.id,
        from: a ?? 0,
        to: b ?? 0,
        set: copied.text,
      });
    }
  } else if (!editing && objects.length && objects.join() !== from.join()) {
    for (const o of selectedObjects(book, view)) {
      if (copied.shape && o.kind !== 'table' && o.kind !== 'group')
        ops.push({ type: 'updateShape', shape: o.id, set: copied.shape } as Op);
      if (copied.text && o.text) {
        let length = 0;
        try {
          length = book.deck.plainText(o.id).length;
        } catch {
          length = 0;
        }
        ops.push({ type: 'formatText', target: o.id, from: 0, to: length, set: copied.text });
      }
    }
  } else {
    return false;
  }
  if (ops.length) run(book, ops);
  return true;
}

/** Starts Format Painter, or stops it when it is on. */
export function formatPainter(book: SlidesBook, view: SlidesView, sticky = false): void {
  const on = stops.get(view);
  if (on) {
    on();
    if (!sticky) return;
  }
  const copied = copy(book, view);
  if (!copied) return;
  let from = view.state.objects;
  const up = () => {
    // After the click or drag that made the new selection.
    queueMicrotask(() => {
      if (!paint(book, view, copied, from)) return;
      from = view.state.objects;
      if (!sticky) stop();
    });
  };
  const key = (e: KeyboardEvent) => {
    // Another editor's Escape is its own.
    if (e.key === 'Escape' && isEventFor(view.editor, e)) stop();
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('keydown', key, true);
  view.set({ painting: sticky ? 'sticky' : 'once' });
  const stop = () => {
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    if (stops.get(view) === stop) stops.delete(view);
    view.set({ painting: undefined });
  };
  stops.set(view, stop);
}
