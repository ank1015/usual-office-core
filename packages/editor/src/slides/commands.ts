// The editor's commands as engine batches (SLIDES-EDIT): each is one gesture, applied through
// the tab's book so that it is one change of the workbook's log and one undo step.
import type {
  Clip as EngineClip,
  LayoutView,
  ObjectView,
  Op,
  ParaSet,
  RunSet,
  SlideView,
} from '@usual-office/core/slides';

import { setRibbonTab } from '../editor/ribbon/commands.ts';
import { showToast } from '../editor/toast.tsx';
import { lineEnds, lineTool, unglued } from './glue.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';
import { cellTargets } from './tables/tables.ts';

type Glue = { shape: string; site: number };

/** `ids` crosses as a JSON object (the engine's map). */
const idMap = (pairs: [string, string][]) =>
  Object.fromEntries(pairs) as unknown as Map<string, string>;

/** New ids for a batch, as the engine names things: `s<n>` for a slide, `<slide>-<n>` for an
 * object on it, the smallest free n. Uses O(1) `deck.nextId(prefix)` without scanning slides. */
export function idMaker(book: SlidesBook) {
  const taken = new Set<string>();
  let seededAll = false;
  const seedAll = () => {
    if (seededAll) return;
    seededAll = true;
    for (const s of book.deck.summary().slides) {
      taken.add(s.id);
      for (const id of treeIds(book.deck.slide(s.id).shapes)) taken.add(id);
    }
    for (const m of book.deck.masters())
      for (const page of [m.id, ...m.layouts.map((l) => l.id)]) {
        taken.add(page);
        for (const id of treeIds(book.deck.slide(page).shapes)) taken.add(id);
      }
  };
  const next = (prefix: string) => {
    if (!seededAll) {
      const candidate = book.deck.nextId(prefix);
      if (!taken.has(candidate)) {
        taken.add(candidate);
        return candidate;
      }
      // Multiple ids requested with the same prefix in one batch: if the prefix belongs to a
      // brand-new slide not yet in the deck, no deck scan is needed.
      const existingSlides = new Set(book.deck.summary().slides.map((s) => s.id));
      const isNewSlidePrefix =
        prefix.endsWith('-') &&
        prefix !== 's' &&
        !existingSlides.has(prefix.slice(0, -1)) &&
        taken.has(prefix.slice(0, -1));
      if (!isNewSlidePrefix) seedAll();
    }
    let n = 1;
    while (taken.has(prefix + n)) n++;
    taken.add(prefix + n);
    return prefix + n;
  };
  return {
    slide: () => next('s'),
    object: (slide: string) => next(`${slide}-`),
    take: (id: string) => void taken.add(id),
  };
}

/** Every object id in a tree of objects. */
export function treeIds(objects: readonly ObjectView[]): string[] {
  return objects.flatMap((o) => [o.id, ...treeIds(o.children)]);
}

/** The slides read at the deck's version: the ribbon's controls, the panes and the stage read
 * the same slide many times between two edits. */
// By book: two editors on a page each keep their own.
const viewedBy = new WeakMap<
  SlidesBook,
  { version: number; slides: Map<string, SlideView | undefined> }
>();

export function slideView(book: SlidesBook, slide: string): SlideView | undefined {
  let viewed = viewedBy.get(book);
  if (viewed?.version !== book.version) {
    viewed = { version: book.version, slides: new Map() };
    viewedBy.set(book, viewed);
  }
  if (viewed.slides.has(slide)) return viewed.slides.get(slide);
  let view: SlideView | undefined;
  try {
    view = book.deck.slide(slide, { resolved: true });
  } catch {
    view = undefined;
  }
  viewed.slides.set(slide, view);
  return view;
}

/** Runs a batch; a refusal is shown, not thrown. Answers whether it applied. */
export function run(book: SlidesBook, ops: Op[], key?: string): boolean {
  try {
    book.apply(ops, key);
    return true;
  } catch (error) {
    showToast(
      error instanceof Error ? refusalText(error) : "This can't be done here.",
      book.editor,
    );
    return false;
  }
}

function refusalText(error: Error): string {
  return error.message || "This can't be done here.";
}

/** The layouts of the master a slide's layout belongs to. */
export function layoutsFor(book: SlidesBook, slide: string | undefined): LayoutView[] {
  const all = book.deck.layouts();
  const layout = slide ? slideView(book, slide)?.layout : undefined;
  const master = all.find((l) => l.id === layout)?.master ?? all[0]?.master;
  return all.filter((l) => l.master === master);
}

/** The layout PowerPoint gives a new slide after `slide`: its own, or Title and Content after
 * a title slide (SLIDES-EDIT-002). */
export function nextLayout(book: SlidesBook, slide: string | undefined): string | undefined {
  const layouts = layoutsFor(book, slide);
  const current = slide ? slideView(book, slide)?.layout : undefined;
  const kind = layouts.find((l) => l.id === current)?.type;
  if (!current || kind === 'title')
    return (layouts.find((l) => l.type === 'obj') ?? layouts[0])?.id;
  return current;
}

/** Adds a slide after the shown one (or at the end) and shows it. */
export function newSlide(book: SlidesBook, view: SlidesView, layout?: string): void {
  const { slide } = view.state;
  const chosen = layout ?? nextLayout(book, slide);
  if (!chosen) return;
  const at = slide ? (slideView(book, slide)?.index ?? -1) + 1 : book.deck.summary().slideCount;
  const id = idMaker(book).slide();
  if (run(book, [{ type: 'addSlide', id, layout: chosen, at }])) view.show(id);
}

/** The selected slides in deck order. */
export function selectedSlides(book: SlidesBook, view: SlidesView): string[] {
  const chosen = new Set(view.state.slides);
  return book.deck
    .summary()
    .slides.filter((s) => chosen.has(s.id))
    .map((s) => s.id);
}

export function duplicateSlides(book: SlidesBook, view: SlidesView): void {
  const slides = selectedSlides(book, view);
  if (!slides.length) return;
  const make = idMaker(book);
  const pairs: [string, string][] = [];
  const copies: string[] = [];
  for (const slide of slides) {
    const copy = make.slide();
    copies.push(copy);
    pairs.push([slide, copy]);
    for (const id of treeIds(book.deck.slide(slide).shapes)) pairs.push([id, make.object(copy)]);
  }
  if (run(book, [{ type: 'duplicateSlides', slides, ids: idMap(pairs) }]))
    view.set({ slide: copies[0], slides: copies, objects: [] });
}

export function deleteSlides(book: SlidesBook, view: SlidesView): void {
  const slides = selectedSlides(book, view);
  const summary = book.deck.summary();
  if (!slides.length || slides.length >= summary.slideCount) {
    if (slides.length) showToast('A presentation keeps at least one slide.', view.editor);
    return;
  }
  const first = summary.slides.findIndex((s) => s.id === slides[0]);
  const left = summary.slides.filter((s) => !slides.includes(s.id));
  if (!run(book, [{ type: 'deleteSlides', slides }])) return;
  const next = left[Math.min(Math.max(first, 0), left.length - 1)];
  if (next) view.show(next.id);
}

/** Moves the selected slides so the first is at `to` of the others. */
/** Moves the selected slides to `to`, into `section` when given (dropped under its header). */
export function moveSlides(book: SlidesBook, view: SlidesView, to: number, section?: string): void {
  const slides = selectedSlides(book, view);
  if (!slides.length) return;
  run(book, [{ type: 'moveSlides', slides, to: Math.max(0, to), ...(section && { section }) }]);
}

export function setHidden(book: SlidesBook, view: SlidesView, hidden: boolean): void {
  const slides = selectedSlides(book, view);
  run(
    book,
    slides.map((slide) => ({ type: 'updateSlide', slide, set: { hidden } })),
  );
}

export function setLayout(book: SlidesBook, view: SlidesView, layout: string): void {
  const slides = selectedSlides(book, view);
  if (slides.length) run(book, [{ type: 'setLayout', slides, layout }]);
}

/** The selected objects on the shown slide, as the engine has them. */
export function selectedObjects(book: SlidesBook, view: SlidesView): ObjectView[] {
  const { slide, objects } = view.state;
  if (!slide || !objects.length) return [];
  const shapes = slideView(book, slide)?.shapes ?? [];
  const chosen = new Set(objects);
  return flatObjects(shapes).filter((o) => chosen.has(o.id));
}

/** Objects and, after each group, its children, at every depth. */
export function flatObjects(objects: readonly ObjectView[]): ObjectView[] {
  return objects.flatMap((o) => [o, ...flatObjects(o.children)]);
}

export function deleteObjects(book: SlidesBook, view: SlidesView): void {
  const shapes = view.state.objects;
  if (shapes.length && run(book, [{ type: 'deleteShapes', shapes: [...shapes] }]))
    view.set({ objects: [] });
}

/** ⌘D: copies of the selected objects, offset as PowerPoint offsets them (SLIDES-EDIT-005). */
export function duplicateObjects(book: SlidesBook, view: SlidesView): void {
  const objects = selectedObjects(book, view);
  const { slide } = view.state;
  if (!objects.length || !slide) return;
  const make = idMaker(book);
  const pairs = treeIds(objects).map((id): [string, string] => [id, make.object(slide)]);
  const ids = new Map(pairs);
  if (
    run(book, [
      {
        type: 'duplicateShapes',
        shapes: objects.map((o) => o.id),
        ids: idMap(pairs),
        offset: { x: 10, y: 10 },
      },
    ])
  )
    view.set({ objects: objects.map((o) => ids.get(o.id) ?? o.id) });
}

/** Moves the selected objects by `dx`, `dy` px: one batch, joined while the keys repeat. */
export function nudge(book: SlidesBook, view: SlidesView, dx: number, dy: number): void {
  const objects = selectedObjects(book, view);
  if (!objects.length) return;
  run(
    book,
    [
      ...unglued(objects, view.state.objects),
      ...objects.map((o): Op => ({
        type: 'updateShape',
        shape: o.id,
        set: { x: o.x + dx, y: o.y + dy },
      })),
    ],
    'nudge',
  );
}

/** The text a text command changes: the selection in the text being edited, or else the whole
 * text of each selected object that has text. */
export function textTargets(
  book: SlidesBook,
  view: SlidesView,
): { id: string; from: number; to: number }[] {
  const { editing } = view.state;
  if (editing) {
    const from = Math.min(editing.anchor, editing.focus);
    const to = Math.max(editing.anchor, editing.focus);
    return [{ id: editing.id, from, to }];
  }
  const cells = cellTargets(book, view);
  if (cells) return cells;
  return selectedObjects(book, view).flatMap((o) => {
    if (!o.text) return [];
    let length = 0;
    try {
      length = book.deck.plainText(o.id).length;
    } catch {
      return [];
    }
    return [{ id: o.id, from: 0, to: length }];
  });
}

/** Character formatting over the targets; at a caret, for the next typing there. */
export function formatText(book: SlidesBook, view: SlidesView, set: RunSet): void {
  const targets = textTargets(book, view);
  if (!targets.length) return;
  const { editing, pending } = view.state;
  if (editing && editing.anchor === editing.focus) {
    const length = book.deck.plainText(editing.id).length;
    // An empty body keeps it on its end mark; elsewhere it waits for the typing.
    if (length === 0) run(book, [{ type: 'formatText', target: editing.id, from: 0, to: 0, set }]);
    else view.set({ pending: { ...pending, ...set } });
    return;
  }
  book.seal();
  run(
    book,
    targets.map((t) => ({ type: 'formatText', target: t.id, from: t.from, to: t.to, set })),
  );
  book.seal();
}

/** `textFormat` gives an alignment as the file has it; `formatParagraphs` takes the API's name. */
const ALIGN_NAMES: Record<string, string> = {
  l: 'left',
  ctr: 'center',
  r: 'right',
  just: 'justify',
  justLow: 'justifyLow',
  dist: 'distributed',
  thaiDist: 'thaiDistributed',
};

/** Paragraph formatting over every paragraph the targets touch. */
export function formatParagraphs(book: SlidesBook, view: SlidesView, set: ParaSet): void {
  const targets = textTargets(book, view);
  if (!targets.length) return;
  const named = set.align ? { ...set, align: ALIGN_NAMES[set.align] ?? set.align } : set;
  book.seal();
  run(
    book,
    targets.map((t) => ({
      type: 'formatParagraphs',
      target: t.id,
      from: t.from,
      to: t.to,
      set: named,
    })),
  );
  book.seal();
}

/** Inserts a shape, a text box or a line on the shown slide, at a box or PowerPoint's default
 * size in the slide's middle, and selects it. A line goes from its box's start to its end, as
 * its flips say, its ends glued where they were drawn on connection sites. */
export function insertShape(
  book: SlidesBook,
  view: SlidesView,
  tool: string,
  box?: {
    x: number;
    y: number;
    width?: number;
    height?: number;
    flipH?: boolean;
    flipV?: boolean;
  },
  glue?: { start?: Glue | undefined; end?: Glue | undefined },
): void {
  const { slide } = view.state;
  if (!slide) return;
  const { width, height } = book.deck.summary();
  const textBox = tool === 'textBox';
  // Slide Master › Insert Placeholder (SLIDES-EDIT-013) draws `placeholder:content` or `:text`.
  const placeholder = tool.startsWith('placeholder:') ? tool.slice(12) : undefined;
  const line = lineTool(tool);
  const size = textBox
    ? { width: 240, height: 40 }
    : placeholder
      ? { width: 192, height: 192 }
      : line
        ? { width: 96, height: 0 }
        : { width: 96, height: 96 };
  // A box as drawn, a point clicked (the default size from there), or the slide's middle.
  const place = box
    ? {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: box.width ?? size.width,
        height: box.height ?? size.height,
      }
    : {
        x: Math.round((width - size.width) / 2),
        y: Math.round((height - size.height) / 2),
        ...size,
      };
  const id = idMaker(book).object(slide);
  const ops: Op[] = [];
  if (textBox) ops.push({ type: 'addShape', id, on: slide, kind: 'textBox', ...place });
  else if (placeholder)
    ops.push({ type: 'addShape', id, on: slide, kind: 'placeholder', placeholder, ...place } as Op);
  else if (line) {
    const ends = lineEnds(line);
    ops.push({
      type: 'addShape',
      id,
      on: slide,
      kind: 'connector',
      geometry: line.geometry,
      ...place,
      ...(ends && { line: ends }),
    } as Op);
    if (box?.flipH || box?.flipV)
      ops.push({
        type: 'updateShape',
        shape: id,
        set: { flipH: box.flipH ?? false, flipV: box.flipV ?? false },
      });
    if (glue?.start || glue?.end)
      ops.push({
        type: 'updateShape',
        shape: id,
        set: { glue: { start: glue.start ?? null, end: glue.end ?? null } },
      });
  } else ops.push({ type: 'addShape', id, on: slide, kind: 'shape', geometry: tool, ...place });
  if (!run(book, ops)) return;
  view.set({ objects: [id], drawing: undefined });
  // A drawn shape or line shows the Shape tab (SLIDES-RIBBON-001).
  if (!textBox && !placeholder) setRibbonTab({ tab: 'Shape' }, view.editor);
}

/** What Cut and Copy keep: objects or slides, each with the ids of everything in it, and, for
 * a cut, the ops that put them back as the deck had them. `data` is what they are, with their
 * pictures' bytes, for a paste into another deck (SLIDES-EDIT-012). */
type Clip = {
  kind: 'objects' | 'slides';
  trees: [string, string[]][];
  restore?: Op[] | undefined;
  from: SlidesBook;
  data:
    { clip: EngineClip; assets: { sha256: string; mime: string; bytes: Uint8Array }[] } | string;
};

/** The clip and pictures that a paste into another deck needs, or why there are none. */
function clipData(book: SlidesBook, ids: readonly string[]): Clip['data'] {
  try {
    const clip = book.deck.clip([...ids]);
    const used = new Set(((clip.assets ?? []) as { sha256: string }[]).map((a) => a.sha256));
    const assets = book.deck
      .assets()
      .filter((a) => used.has(a.sha256))
      .flatMap((a) => {
        const bytes = book.deck.assetBytes(a.id);
        return bytes ? [{ sha256: a.sha256, mime: a.type, bytes }] : [];
      });
    return { clip, assets };
  } catch (error) {
    return error instanceof Error ? error.message : "This can't be copied.";
  }
}

// One for the page, as the system's clipboard is: what is cut or copied in one editor pastes in
// another. So is its stamp.
let clip: Clip | undefined;

export const hasClip = () => clip !== undefined;

/** The text Cut and Copy put on the system clipboard, to tell their paste from another app's:
 * the objects' or slides' text. */
let stamp: string | undefined;

function stampClipboard(book: SlidesBook, trees: [string, string[]][]): void {
  const texts: string[] = [];
  for (const [, ids] of trees)
    for (const id of ids) {
      try {
        const text = book.deck.plainText(id);
        if (text) texts.push(text);
      } catch {
        // No text.
      }
    }
  const text = texts.join('\n') || ' ';
  stamp = text;
  void navigator.clipboard?.writeText(text).catch(() => {
    stamp = undefined;
  });
}

/** Whether a paste whose plain text is `text` is of what was cut or copied here. */
export function ownClip(text: string): boolean {
  return clip !== undefined && (stamp === undefined || text === stamp);
}
export const clipKind = () => clip?.kind;

function objectTrees(book: SlidesBook, ids: readonly string[]): [string, string[]][] | undefined {
  const out: [string, string[]][] = [];
  for (const id of ids) {
    const tree = findTree(book, id);
    if (!tree) return undefined;
    out.push([id, treeIds([tree])]);
  }
  return out;
}

function slideTrees(book: SlidesBook, ids: readonly string[]): [string, string[]][] | undefined {
  try {
    return ids.map((s) => [s, treeIds(book.deck.slide(s).shapes)]);
  } catch {
    return undefined;
  }
}

export function copySelection(book: SlidesBook, view: SlidesView): void {
  const { focus, objects } = view.state;
  const trees =
    focus === 'slide' && objects.length
      ? objectTrees(book, objects)
      : slideTrees(book, selectedSlides(book, view));
  if (trees?.length) {
    const ids = trees.map(([id]) => id);
    const kind = focus === 'slide' && objects.length ? 'objects' : 'slides';
    clip = { kind, trees, from: book, data: clipData(book, ids) };
    stampClipboard(book, trees);
  }
}

export function cutSelection(book: SlidesBook, view: SlidesView): void {
  const { focus, objects } = view.state;
  try {
    if (focus === 'slide' && objects.length) {
      const trees = objectTrees(book, objects);
      if (!trees) return;
      stampClipboard(book, trees);
      const data = clipData(book, objects);
      const restore = book.apply([{ type: 'deleteShapes', shapes: [...objects] }]);
      clip = { kind: 'objects', trees, restore, from: book, data };
      view.set({ objects: [] });
      return;
    }
    const slides = selectedSlides(book, view);
    const summary = book.deck.summary();
    if (slides.length >= summary.slideCount) {
      showToast('A presentation keeps at least one slide.', view.editor);
      return;
    }
    const trees = slideTrees(book, slides);
    if (!trees) return;
    const left = summary.slides.filter((s) => !slides.includes(s.id));
    stampClipboard(book, trees);
    const data = clipData(book, slides);
    const restore = book.apply([{ type: 'deleteSlides', slides }]);
    clip = { kind: 'slides', trees, restore, from: book, data };
    if (left[0]) view.show(left[0].id);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "This can't be cut.", view.editor);
  }
}

/** Pastes what was cut or copied: objects on the shown slide, slides after the shown one. A
 * cut's things are put back, copied and taken away again, in one batch. */
export function paste(book: SlidesBook, view: SlidesView): void {
  const { slide } = view.state;
  if (!clip || !slide) return;
  if (clip.from !== book) {
    pasteFrom(book, view, clip, slide);
    return;
  }
  const cut = clip.restore !== undefined;
  const sources = clip.trees.map(([id]) => id);
  const trees = cut
    ? clip.trees
    : clip.kind === 'objects'
      ? objectTrees(book, sources)
      : slideTrees(book, sources);
  if (!trees) {
    showToast('What was copied is no longer there.', view.editor);
    return;
  }
  const restore = clip.restore ?? [];
  const make = idMaker(book);
  // A cut's things come back with their ids: those are not free.
  for (const [, ids] of clip.restore ? trees : []) for (const id of ids) make.take(id);
  if (clip.kind === 'objects') {
    const here = new Set(slideView(book, slide)?.shapes.map((o) => o.id));
    const onShown = sources.some((id) => here.has(id));
    const pairs = trees.flatMap(([, ids]) =>
      ids.map((id): [string, string] => [id, make.object(slide)]),
    );
    const ids = new Map(pairs);
    const ops: Op[] = [
      ...restore,
      {
        type: 'duplicateShapes',
        shapes: sources,
        ids: idMap(pairs),
        on: slide,
        // Copies land 10 px down and right on the slide they came from, and in the same place
        // on another one, as PowerPoint's do (SLIDES-EDIT-012).
        ...(cut || !onShown ? {} : { offset: { x: 10, y: 10 } }),
      },
      ...(cut ? [{ type: 'deleteShapes', shapes: sources } as const] : []),
    ];
    if (run(book, ops)) view.set({ objects: sources.map((s) => ids.get(s) ?? s) });
    return;
  }
  const pairs: [string, string][] = [];
  const copies: string[] = [];
  for (const [source] of trees) make.take(source);
  for (const [source, objects] of trees) {
    const copy = make.slide();
    copies.push(copy);
    pairs.push([source, copy]);
    for (const id of objects) pairs.push([id, make.object(copy)]);
  }
  // The copies go after the shown slide: once a cut's slides are gone again, the others are
  // as they are now.
  const shown = slideView(book, slide)?.index ?? book.deck.summary().slideCount - 1;
  const ops: Op[] = [
    ...restore,
    { type: 'duplicateSlides', slides: sources, ids: idMap(pairs) },
    ...(cut ? [{ type: 'deleteSlides', slides: sources } as const] : []),
    { type: 'moveSlides', slides: copies, to: shown + 1 },
  ];
  if (run(book, ops)) view.set({ slide: copies[0], slides: copies, objects: [] });
}

/** A paste of what was copied in another deck: its pictures first, then the slides after the
 * shown one, or the objects where they were on the shown slide, as PowerPoint pastes into
 * another presentation. */
function pasteFrom(book: SlidesBook, view: SlidesView, from: Clip, slide: string): void {
  if (typeof from.data === 'string') {
    showToast(from.data, view.editor);
    return;
  }
  const make = idMaker(book);
  const ops: Op[] = [];
  const have = new Set(book.deck.assets().map((a) => a.sha256));
  const taken = new Set(book.deck.assets().map((a) => a.id));
  for (const a of from.data.assets) {
    if (have.has(a.sha256)) continue;
    have.add(a.sha256);
    let n = 1;
    while (taken.has(`image${n}`)) n++;
    taken.add(`image${n}`);
    ops.push({ type: 'addAsset', id: `image${n}`, mime: a.mime, bytes: a.bytes });
  }
  const pairs: [string, string][] = [];
  if (from.kind === 'objects') {
    for (const [, ids] of from.trees) for (const id of ids) pairs.push([id, make.object(slide)]);
    ops.push({ type: 'pasteFrom', clip: from.data.clip, ids: idMap(pairs), on: slide });
    const ids = new Map(pairs);
    if (run(book, ops)) view.set({ objects: from.trees.map(([s]) => ids.get(s) ?? s) });
    return;
  }
  const copies: string[] = [];
  for (const [source, objects] of from.trees) {
    const copy = make.slide();
    copies.push(copy);
    pairs.push([source, copy]);
    for (const id of objects) pairs.push([id, make.object(copy)]);
  }
  const at = (slideView(book, slide)?.index ?? book.deck.summary().slideCount - 1) + 1;
  ops.push({ type: 'pasteFrom', clip: from.data.clip, ids: idMap(pairs), at });
  if (run(book, ops)) view.set({ slide: copies[0], slides: copies, objects: [] });
}

function findTree(book: SlidesBook, id: string): ObjectView | undefined {
  // Slides, and the masters and layouts Slide Master view edits.
  const pages = [
    ...book.deck.summary().slides.map((s) => s.id),
    ...book.deck.masters().flatMap((m) => [m.id, ...m.layouts.map((l) => l.id)]),
  ];
  for (const page of pages) {
    const found = findIn(book.deck.slide(page).shapes, id);
    if (found) return found;
  }
  return undefined;
}

function findIn(objects: readonly ObjectView[], id: string): ObjectView | undefined {
  for (const o of objects) {
    if (o.id === id) return o;
    const inner = findIn(o.children, id);
    if (inner) return inner;
  }
  return undefined;
}

/** Undo or redo, showing a slide that comes back, as PowerPoint does. */
export function travel(book: SlidesBook, view: SlidesView, back: boolean): void {
  const before = new Set(book.deck.summary().slides.map((s) => s.id));
  if (back) book.undo();
  else book.redo();
  const returned = book.deck.summary().slides.find((s) => !before.has(s.id));
  if (returned) view.show(returned.id);
}
