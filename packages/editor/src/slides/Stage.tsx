// The slide in Normal view (SLIDES-EDIT-001, -003, -004, -005): drawn by the painter, fitted to
// the window until zoomed, with the selection's handles over it. Each gesture is one batch.
import type { DisplayList, ObjectView, Op } from '@usual-office/core/slides';
import {
  type KeyboardEvent,
  memo,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  copySelection,
  cutSelection,
  deleteObjects,
  duplicateObjects,
  idMaker,
  flatObjects,
  insertShape,
  nudge,
  run,
  selectedObjects,
  setLayout,
  slideView,
  treeIds,
} from './commands.ts';
import { backgroundEntries } from './background.tsx';
import { openFormatShape } from './FormatPane.tsx';
import { bulletMenu, layoutGallery, numberingMenu } from './menus.tsx';
import { openParagraph } from './ParagraphDialog.tsx';
import { shapeEntries } from './ShapesGallery.tsx';
import { openAltText, openSelectionPane } from './ShapeRibbon.tsx';
import { group, restack, ungroup } from './shapeCommands.ts';
import { Dropdown, MenuEntries, type MenuEntry, useDropdown } from '../editor/ribbon/menu.tsx';
import {
  type Box,
  boxMatrix,
  boxOf,
  bounds,
  HANDLES,
  hits,
  isLine,
  lineBox,
  lineEnds,
  ownToSlide,
  type Point,
  resized,
  rotation,
  slideToOwn,
  toSlide,
} from './geometry.ts';
import { useDeckVersion, useRepaint } from './hooks.ts';
import { TextEditing } from './TextEditing.tsx';
import { layoutStarts, timedPaint } from './perf.ts';
import { endEditing, plainText, startEditing, typeText } from './textEdit.ts';
import { hitText, paragraphAt, textItemOf, toItem, wordAt } from './textGeometry.ts';
import { imageOf } from './images.ts';
import { commentEntries, newComment } from './comments/Comments.tsx';
import { useCropping } from './insert/crop.tsx';
import { linksAreBuiltIn, openLink } from './insert/dialogs.tsx';
import { objectMenu, StageExtras, textMenu } from './insert/extras.tsx';
import { proofingLanguageEntry } from './review/Review.tsx';
import { measure } from './measure.ts';
import { gluable, lineTool, objectUnder, type Site, siteNear, sitesOf, unglued } from './glue.ts';
import { type Matrix, paintSlide } from './paint.ts';
import { type MiniAt, miniKind, MiniToolbar } from './MiniToolbar.tsx';
import { pasteData, pasteFromClipboard, pasteTextFromClipboard } from './paste.ts';
import { PasteOptions } from './PasteOptions.tsx';
import { PeerObjects } from './presence.tsx';
import { Ruler } from './Ruler.tsx';
import { notePointer } from './SlidesRibbon.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';
import { extensionEntries } from '../extensions/registry.ts';
import type { EditorInstance } from '../host.tsx';
import { slideKeyBlocked } from './shortcuts.ts';

/** Room around the fitted slide, in CSS px. */
const PAD = 32;
/** Arrange's keys: ⌘⇧F Bring to Front, ⌘⇧⌥F Bring Forward, ⌘⇧⌥B Send Backward, ⌘⇧⌥[ Send to
 * Back. By key code, as Option changes the key's character on a Mac. */
function arrangeKey(e: KeyboardEvent): 'front' | 'forward' | 'backward' | 'back' | undefined {
  if (!e.altKey) return e.code === 'KeyF' ? 'front' : undefined;
  if (e.code === 'KeyF') return 'forward';
  if (e.code === 'KeyB') return 'backward';
  if (e.code === 'BracketLeft') return 'back';
  return undefined;
}

/** Arrange's commands, by the key's order. */
const ARRANGE_IDS = {
  front: 'home.bring-to-front',
  forward: 'home.bring-forward',
  backward: 'home.send-backward',
  back: 'home.send-to-back',
} as const;

const glueOf = (s: Site | undefined) => s && { shape: s.shape, site: s.site };

/** How near a connection site, in CSS px, a line's end glues to it. */
const REACH = 10;
/** How far the pointer goes before a press is a drag. */
const SLOP = 3;
/** The rotate handle's distance above the box, in CSS px. */
const ROTATE_GAP = 22;

type Gesture =
  | {
      kind: 'move';
      ids: string[];
      boxes: Map<string, Box>;
      from: Point;
      at: Point;
      moved: boolean;
      /** Smart guides the moved objects line up with, in slide px. */
      guides?: { x: number[]; y: number[] };
    }
  | {
      kind: 'resize';
      id: string;
      handle: readonly [number, number];
      boxes: Map<string, Box>;
      next: Map<string, Box>;
    }
  | { kind: 'rotate'; boxes: Map<string, Box>; next: Map<string, Box> }
  | { kind: 'adjust'; id: string; box: Box; handle: number; at: Point }
  | { kind: 'end'; id: string; box: Box; which: 0 | 1; next: Box; site?: Site | undefined }
  | { kind: 'marquee'; from: Point; at: Point; adding: boolean }
  | {
      kind: 'draw';
      geometry: string;
      from: Point;
      at: Point;
      start?: Site | undefined;
      end?: Site | undefined;
    }
  | { kind: 'text'; id: string; anchor: number };

/** A slide laid out for the editor: prompts drawn, the text being edited without its prompt.
 * Kept while the deck, the faces and pictures, and what is edited stay the same. */
// By book: two editors on a page each keep their own.
const laidOut = new WeakMap<SlidesBook, { key: string; list: DisplayList | undefined }>();
function slideList(
  book: SlidesBook,
  slide: string | undefined,
  editing: string | undefined,
  revision: string,
): DisplayList | undefined {
  const key = `${slide}:${editing}:${revision}`;
  const kept = laidOut.get(book);
  if (kept?.key === key) return kept.list;
  let list: DisplayList | undefined;
  if (slide) {
    const laid = layoutStarts();
    try {
      list = book.deck.displayList(slide, measure, {
        prompts: true,
        now: Date.now(),
        ...(editing ? { editing } : {}),
      });
    } catch {
      list = undefined;
    }
    laid();
  }
  laidOut.set(book, { key, list });
  return list;
}

/** How near, in screen px, an edge or centre comes before a smart guide takes it. */
const GUIDE_SNAP = 5;

/** The low edge, centre and high edge of boxes, across or down. */
function span(list: Box[], across: boolean): number[] {
  const lo = Math.min(...list.map((b) => (across ? b.x : b.y)));
  const hi = Math.max(...list.map((b) => (across ? b.x + b.width : b.y + b.height)));
  return [lo, (lo + hi) / 2, hi];
}

/** The move after smart guides: the moved boxes' left, centre and right (and top, middle and
 * bottom) snap to the nearest of the other objects' and the slide's, within `reach`. */
function smartGuides(
  boxes: Box[],
  by: Point,
  others: Box[],
  size: { width: number; height: number },
  reach: number,
): { dx: number; dy: number; guides: { x: number[]; y: number[] } } {
  if (!boxes.length) return { dx: by.x, dy: by.y, guides: { x: [], y: [] } };
  const axis = (across: boolean, move: number, length: number) => {
    const mine = span(boxes, across).map((v) => v + move);
    const lines = [0, length / 2, length, ...others.flatMap((o) => span([o], across))];
    let best: number | undefined;
    for (const m of mine)
      for (const l of lines) {
        const d = l - m;
        if (Math.abs(d) <= reach && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
      }
    if (best === undefined) return { move, guides: [] };
    const snapped = mine.map((m) => m + (best ?? 0));
    return {
      move: move + best,
      guides: [...new Set(lines.filter((l) => snapped.some((m) => Math.abs(m - l) < 0.01)))],
    };
  };
  const x = axis(true, by.x, size.width);
  const y = axis(false, by.y, size.height);
  return { dx: x.move, dy: y.move, guides: { x: x.guides, y: y.guides } };
}

/** Objects whose text can be edited in place. */
const canEdit = (o: ObjectView | undefined): o is ObjectView =>
  !!o && (o.kind === 'shape' || o.kind === 'textBox');

const EMPTY_POINTS: Point[] = [];

type StaticLayerCache = {
  canvas: HTMLCanvasElement;
  list: DisplayList;
  w: number;
  h: number;
  z: number;
  left: number;
  top: number;
  dpr: number;
  keys: string;
};

type PointerSample = {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey: boolean;
};

export const Stage = memo(function Stage({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const version = useDeckVersion(book);
  const repaint = useRepaint();
  const slide = useView(view, (s) => s.slide);
  const selected = useView(view, (s) => s.objects);
  const drawing = useView(view, (s) => s.drawing);
  const painting = useView(view, (s) => s.painting);
  const ruler = useView(view, (s) => s.ruler);
  // Subscribe only to `editing?.id` (NOT full `editing` with anchor/focus) so arrow-key caret
  // moves only re-render `<TextEditing>` and never `<Stage>`!
  const editingId = useView(view, (s) => s.editing?.id);
  // Crop mode shows its own handles (SLIDES-EDIT-004).
  const cropping = useCropping(view);
  const zoom = useView(view, (s) => s.zoom);
  const fitted = useView(view, (s) => s.fitted);
  const scroller = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const slideBox = useRef<HTMLDivElement>(null);
  // Cached slideBox rect updated on pointerdown, layout changes, resize, and scroll so
  // `pointermove` never triggers synchronous layout reflow.
  const slideRect = useRef<{ left: number; top: number } | undefined>(undefined);
  const staticLayer = useRef<StaticLayerCache | undefined>(undefined);
  const pendingMove = useRef<PointerSample | undefined>(undefined);
  const moveRaf = useRef<number | undefined>(undefined);
  const clicks = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const menu = useDropdown();
  const pasted = useView(view, (s) => s.pasted);
  const [mini, setMini] = useState<MiniAt>();
  const closeMini = useCallback(() => setMini(undefined), []);
  const [gesture, setShown] = useState<Gesture>();
  // The gesture as the last pointer event left it, which may be ahead of what was drawn.
  const live = useRef<Gesture>(undefined);
  const setGesture = (next: Gesture | undefined) => {
    live.current = next;
    setShown(next);
  };
  // Where the pointer is while a line is drawn or its end dragged: the object under it shows
  // its connection sites.
  const [hover, setHover] = useState<Point>();
  const { width: slideWidth, height: slideHeight } = useMemo(
    () => book.deck.summary(),
    // Re-read when deck version changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [book, version],
  );
  const z = (zoom === 'fit' ? fitted : zoom) / 100;

  const refreshSlideRect = useCallback(() => {
    const r = slideBox.current?.getBoundingClientRect();
    slideRect.current = r ? { left: r.left, top: r.top } : undefined;
  }, []);

  // Fit to the window (SLIDES-EDIT-001).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => {
      setArea((a) =>
        a.width === el.clientWidth && a.height === el.clientHeight
          ? a
          : { width: el.clientWidth, height: el.clientHeight },
      );
      const w = el.clientWidth - PAD * 2;
      const h = el.clientHeight - PAD * 2;
      if (w <= 0 || h <= 0) return;
      view.set({
        fitted: Math.max(10, Math.floor(Math.min(w / slideWidth, h / slideHeight) * 100)),
      });
      refreshSlideRect();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    el.addEventListener('scroll', refreshSlideRect, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', refreshSlideRect);
    };
  }, [view, slideWidth, slideHeight, refreshSlideRect]);

  useEffect(
    () => () => {
      if (moveRaf.current !== undefined) cancelAnimationFrame(moveRaf.current);
    },
    [],
  );

  // Memoize WASM slide view and lookup maps by `(book, version, slide)` instead of rebuilding
  // them on every `pointermove` frame!
  const { objects, byId, parentOf } = useMemo(() => {
    const shapes: ObjectView[] = slide ? (slideView(book, slide)?.shapes ?? []) : [];
    const flat = flatObjects(shapes);
    return {
      objects: shapes,
      byId: new Map(flat.map((o) => [o.id, o])),
      parentOf: new Map(flat.flatMap((g) => g.children.map((c) => [c.id, g] as const))),
    };
    // Re-read when deck version or active slide changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [book, version, slide]);
  const pastedObject = pasted ? byId.get(pasted.id) : undefined;
  const pastedBox = pastedObject && boxOf(pastedObject);
  const chosen = useMemo(
    () => selected.map((id) => byId.get(id)).filter((o): o is ObjectView => !!o),
    [selected, byId],
  );

  // What a gesture shows before it is applied: the objects drawn where it takes them.
  const changed = useMemo(() => {
    const out = new Map<string, Matrix>();
    if (!gesture) return out;
    if (gesture.kind === 'move' && gesture.moved) {
      const dx = gesture.at.x - gesture.from.x;
      const dy = gesture.at.y - gesture.from.y;
      for (const id of gesture.ids) out.set(id, [1, 0, 0, 1, dx, dy]);
    } else if (gesture.kind === 'resize' || gesture.kind === 'rotate') {
      for (const [id, box] of gesture.next) {
        const was = gesture.boxes.get(id);
        if (was) out.set(id, boxMatrix(was, box));
      }
    } else if (gesture.kind === 'end') {
      out.set(gesture.id, boxMatrix(gesture.box, gesture.next));
    }
    return out;
  }, [gesture]);

  // The area drawn: the slide with room around it, or the window when that is larger. Objects
  // partly off the slide are drawn over the backdrop, as PowerPoint's editor draws them.
  const innerWidth = Math.max(area.width, slideWidth * z + PAD * 2);
  const innerHeight = Math.max(area.height, slideHeight * z + PAD * 2);
  const left = Math.round((innerWidth - slideWidth * z) / 2);
  const top = Math.round((innerHeight - slideHeight * z) / 2);

  // The slide laid out, the text being edited without its prompt.
  const list = slideList(book, slide, editingId, `${version}:${repaint}`);
  const editedText = editingId ? textItemOf(list, editingId) : undefined;

  // Keep cached slideBox rect in sync when canvas layout changes.
  useLayoutEffect(() => {
    refreshSlideRect();
  }, [refreshSlideRect, left, top, z, innerWidth, innerHeight]);

  // Paint. During active move/resize/rotate gestures (`changed.size > 0`), snapshot static slide
  // items once onto an offscreen canvas and composite only the dragged items each frame.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !slide) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(innerWidth * dpr);
    const h = Math.round(innerHeight * dpr);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!list) return;
    const image = (asset: string) => imageOf(book.deck, asset);
    const offset = { x: left * dpr, y: top * dpr };
    const scale = z * dpr;
    timedPaint(() => {
      if (changed.size > 0 && typeof document !== 'undefined') {
        const keys = [...changed.keys()].toSorted().join('\0');
        let cache = staticLayer.current;
        if (
          !cache ||
          cache.list !== list ||
          cache.w !== w ||
          cache.h !== h ||
          cache.z !== z ||
          cache.left !== left ||
          cache.top !== top ||
          cache.dpr !== dpr ||
          cache.keys !== keys
        ) {
          const off = cache?.canvas ?? document.createElement('canvas');
          if (off.width !== w) off.width = w;
          if (off.height !== h) off.height = h;
          const offCtx = off.getContext('2d');
          if (offCtx) {
            offCtx.setTransform(1, 0, 0, 1, 0, 0);
            offCtx.clearRect(0, 0, w, h);
            paintSlide(offCtx, list, { scale, image, changed, offset, layer: 'static' });
            cache = { canvas: off, list, w, h, z, left, top, dpr, keys };
            staticLayer.current = cache;
          } else {
            cache = undefined;
          }
        }
        if (cache) {
          ctx.drawImage(cache.canvas, 0, 0);
          paintSlide(ctx, list, { scale, image, changed, offset, layer: 'changed' });
          return;
        }
      } else {
        staticLayer.current = undefined;
      }
      paintSlide(ctx, list, { scale, image, changed, offset });
    });
    // What it shows: drawn again with each change of the deck, a face or a picture.
    el.dataset['drawn'] = `${version}:${repaint}`;
  }, [canvas, book, slide, list, version, repaint, z, innerWidth, innerHeight, left, top, changed]);

  const point = (e: { clientX: number; clientY: number }): Point => {
    const r = slideRect.current ?? slideBox.current?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z } : { x: 0, y: 0 };
  };

  const isInside = (id: string, outer: string) => {
    for (let o = parentOf.get(id); o; o = parentOf.get(o.id)) if (o.id === outer) return true;
    return false;
  };
  const childAt = (outer: ObjectView, p: Point) =>
    outer.children.toReversed().find((c) => !c.hidden && hits(boxOf(c), p, 4 / z));
  const frontmost = (p: Point) =>
    objects.toReversed().find((o) => !o.hidden && hits(boxOf(o), p, 4 / z));

  // The right-click menu: an object's, or the slide's on empty space.
  function context(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    notePointer();
    refreshSlideRect();
    if (!view.state.editing) {
      const hit = frontmost(point(e));
      if (hit && !selected.includes(hit.id)) view.set({ objects: [hit.id] });
      if (!hit) view.set({ objects: [] });
    }
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    menu.show({ getBoundingClientRect: () => at });
    const kind = miniKind(book, view);
    setMini(kind && { kind, x: e.clientX, top: e.clientY, bottom: e.clientY, menu: true });
  }

  /** The mini toolbar by the selected objects, after a click selects them. */
  function miniBySelection() {
    const kind = miniKind(book, view);
    const el = overlay.current;
    const picked = selectedObjects(book, view);
    if (!kind || kind === 'text' || !el || !picked.length) return;
    const r = el.getBoundingClientRect();
    const xs = picked.map((o) => boxOf(o));
    const x0 = Math.min(...xs.map((b) => b.x));
    const y0 = Math.min(...xs.map((b) => b.y));
    const y1 = Math.max(...xs.map((b) => b.y + b.height));
    setMini({
      kind,
      x: r.left + left + x0 * z,
      top: r.top + top + y0 * z - ROTATE_GAP,
      bottom: r.top + top + y1 * z,
    });
  }

  /** The right-click menus PowerPoint for the web has: in text, on objects, on the slide. */
  function contextEntries(): MenuEntry[] {
    const picked = selectedObjects(book, view);
    const editing = view.state.editing;
    if (editing) {
      const field = () => overlay.current?.querySelector<HTMLTextAreaElement>('.sl-text-field');
      const command = (name: 'cut' | 'copy') => {
        field()?.focus({ preventScroll: true });
        document.execCommand(name);
      };
      // With nothing selected, Cut and Copy are off (`48-text-context-menu.png`).
      const none = editing.anchor === editing.focus;
      return textMenu(book, view, [
        { label: 'Cut', icon: 'cut', shortcut: 'mod+x', disabled: none, run: () => command('cut') },
        {
          label: 'Copy',
          icon: 'copy',
          shortcut: 'mod+c',
          disabled: none,
          run: () => command('copy'),
        },
        {
          label: 'Paste',
          icon: 'paste',
          shortcut: 'mod+v',
          run: () => void pasteTextFromClipboard(book, view),
        },
        { type: 'divider' },
        { label: 'Bullet', icon: 'doc:bullets', submenu: () => bulletMenu(book, view) },
        { label: 'Numbering', icon: 'doc:numbering', submenu: () => numberingMenu(book, view) },
        {
          label: 'Paragraph Options',
          icon: 'doc:paragraph-options',
          run: () => openParagraph(book, view),
        },
      ]);
    }
    const clipboard: MenuEntry[] = [
      {
        label: 'Cut',
        icon: 'cut',
        shortcut: 'mod+x',
        disabled: !picked.length,
        run: () => cutSelection(book, view),
      },
      {
        label: 'Copy',
        icon: 'copy',
        shortcut: 'mod+c',
        disabled: !picked.length,
        run: () => copySelection(book, view),
      },
      {
        label: 'Paste',
        icon: 'paste',
        shortcut: 'mod+v',
        run: () => void pasteFromClipboard(book, view),
      },
      { type: 'divider' },
    ];
    if (!picked.length)
      return [
        {
          label: 'Paste',
          icon: 'paste',
          shortcut: 'mod+v',
          run: () => void pasteFromClipboard(book, view),
        },
        { type: 'divider' },
        {
          label: 'Slide Layout',
          icon: 'slides:layout',
          submenu: () =>
            layoutGallery(
              book,
              slide,
              (layout) => setLayout(book, view, layout),
              slide ? slideView(book, slide)?.layout : undefined,
            ),
        },
        {
          label: 'Background',
          icon: 'fill-color',
          submenu: () => backgroundEntries(book, view),
        },
        { type: 'divider' },
        {
          label: 'Ruler',
          icon: 'doc:ruler',
          checked: view.state.ruler,
          run: () => view.set({ ruler: !view.state.ruler }),
        },
        ...commentEntries(book, view),
      ];
    const only = picked.length === 1 ? picked[0] : undefined;
    const theirs = objectMenu(book, view, picked, clipboard);
    if (theirs) return theirs;
    // Group › is there with two or more objects, or a group, first after the clipboard
    // (`174-two-shapes-context-menu.png`); one shape's menu has none (`171-`).
    const grouping = picked.length > 1 || picked.some((o) => o.kind === 'group');
    return [
      ...clipboard,
      ...(grouping
        ? [
            {
              label: 'Group',
              icon: 'tabs:group',
              submenu: () => [
                {
                  label: 'Group',
                  icon: 'tabs:group',
                  disabled: picked.length < 2,
                  run: () => group(book, view),
                },
                {
                  label: 'Ungroup',
                  icon: 'tabs:ungroup',
                  disabled: !picked.some((o) => o.kind === 'group'),
                  run: () => ungroup(book, view),
                },
              ],
            },
          ]
        : []),
      {
        label: 'Layers',
        icon: 'doc:select',
        shortcut: 'mod+F10',
        run: () => openSelectionPane(book, view),
      },
      {
        label: 'Change Shape',
        icon: 'insert:shapes',
        disabled: !picked.some((o) => o.kind === 'shape' || o.kind === 'textBox'),
        submenu: () =>
          shapeEntries(
            (preset) =>
              run(
                book,
                picked.map((o) => ({ type: 'changeShape', shape: o.id, geometry: preset })),
              ),
            { change: true },
          ),
      },
      { label: 'Format Options', run: () => openFormatShape(book, view) },
      {
        label: 'Arrange',
        icon: 'insert:bring-to-front',
        submenu: () => [
          { type: 'heading', label: 'Order Objects' },
          {
            label: 'Bring to Front',
            icon: 'insert:bring-to-front',
            run: () => restack(book, view, 'front'),
          },
          {
            label: 'Bring Forward',
            icon: 'insert:bring-forward',
            run: () => restack(book, view, 'forward'),
          },
          {
            label: 'Send to Back',
            icon: 'insert:send-to-back',
            run: () => restack(book, view, 'back'),
          },
          {
            label: 'Send Backward',
            icon: 'insert:send-backward',
            run: () => restack(book, view, 'backward'),
          },
        ],
      },
      { type: 'divider' },
      {
        label: 'Alt Text',
        icon: 'picture:alt-text',
        disabled: !only,
        run: () => openAltText(book, view),
      },
      { type: 'divider' },
      proofingLanguageEntry(book, view),
      ...commentEntries(book, view),
    ];
  }

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    notePointer();
    refreshSlideRect();
    setMini(undefined);
    view.set({ focus: 'slide' });
    const p = point(e);
    const editing = view.state.editing;
    // Clicks in a row at one place: 2 selects a word, 3 a paragraph.
    const last = clicks.current;
    const count =
      e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5
        ? last.count + 1
        : 1;
    clicks.current = { at: e.timeStamp, x: e.clientX, y: e.clientY, count };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (drawing) {
      const start = lineTool(drawing) ? siteNear(book, gluable(objects), p, REACH / z) : undefined;
      const from = start ?? p;
      setGesture({ kind: 'draw', geometry: drawing, from, at: from, start });
      return;
    }
    const handle = (e.target as Element).closest<HTMLElement>('[data-handle]');
    if (editing && !handle) {
      const object = byId.get(editing.id);
      if (object && hits(boxOf(object), p, 0)) {
        const at = editedText ? hitText(editedText, toItem(editedText, p)) : 0;
        const text = plainText(book, editing.id);
        let [anchor, focus] = [at, at];
        if (count === 2) [anchor, focus] = wordAt(text, at);
        else if (count >= 3) [anchor, focus] = paragraphAt(text, at);
        else if (e.shiftKey) anchor = editing.anchor;
        book.seal();
        view.set({ editing: { id: editing.id, anchor, focus } });
        setGesture({ kind: 'text', id: editing.id, anchor });
        return;
      }
      endEditing(book, view);
    }
    if (handle) {
      const id = handle.dataset['object'] ?? '';
      const object = byId.get(id);
      if (!object) return;
      const kind = handle.dataset['handle'];
      const boxes = new Map(chosen.map((o) => [o.id, boxOf(o)]));
      if (kind === 'rotate') setGesture({ kind: 'rotate', boxes, next: new Map(boxes) });
      else if (kind === 'adjust')
        setGesture({
          kind: 'adjust',
          id,
          box: boxOf(object),
          handle: Number(handle.dataset['index']),
          at: p,
        });
      else if (kind === 'end') {
        const box = boxOf(object);
        setGesture({
          kind: 'end',
          id,
          box,
          which: handle.dataset['index'] === '1' ? 1 : 0,
          next: box,
        });
      } else {
        const [hx, hy] = (kind ?? '0,0').split(',').map(Number);
        setGesture({ kind: 'resize', id, handle: [hx ?? 0, hy ?? 0], boxes, next: new Map(boxes) });
      }
      return;
    }
    let hit = frontmost(p);
    // A click on a selected group, or in the group of a selected child, selects the child under
    // the pointer (SLIDES-EDIT-003).
    const current = selected.length === 1 ? selected[0] : undefined;
    if (
      hit?.kind === 'group' &&
      current &&
      (current === hit.id || isInside(current, hit.id)) &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey
    ) {
      const scope = current === hit.id ? hit : (parentOf.get(current) ?? hit);
      hit = childAt(scope, p) ?? childAt(hit, p) ?? hit;
    }
    if (!hit) {
      if (!e.shiftKey) view.set({ objects: [] });
      setGesture({ kind: 'marquee', from: p, at: p, adding: e.shiftKey });
      return;
    }
    let ids = selected.includes(hit.id) ? [...selected] : [hit.id];
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      ids = selected.includes(hit.id)
        ? selected.filter((id) => id !== hit.id)
        : [...selected, hit.id];
      view.set({ objects: ids });
      if (!ids.includes(hit.id)) return;
    } else view.set({ objects: ids });
    const boxes = new Map(
      ids.flatMap((id) => {
        const o = byId.get(id);
        return o ? [[id, boxOf(o)] as const] : [];
      }),
    );
    setGesture({ kind: 'move', ids, boxes, from: p, at: p, moved: false });
  }

  function applyMove(e: PointerSample) {
    const g = live.current;
    if (!g && !lineTool(drawing)) return;
    const p = point(e);
    if (!g) {
      setHover(p);
      return;
    }
    switch (g.kind) {
      case 'move': {
        let at = p;
        // Shift moves along one axis.
        if (e.shiftKey) {
          const dx = Math.abs(p.x - g.from.x);
          const dy = Math.abs(p.y - g.from.y);
          at = dx > dy ? { x: p.x, y: g.from.y } : { x: g.from.x, y: p.y };
        }
        const moved = g.moved || Math.hypot(p.x - g.from.x, p.y - g.from.y) * z > SLOP;
        // Smart guides: edges and centres line up with other objects' and the slide's.
        const others = objects
          .filter(
            (o) => !g.ids.includes(o.id) && !g.ids.some((id) => isInside(id, o.id)) && !o.hidden,
          )
          .map(boxOf);
        const snapped = smartGuides(
          [...g.boxes.values()],
          { x: at.x - g.from.x, y: at.y - g.from.y },
          others,
          { width: slideWidth, height: slideHeight },
          GUIDE_SNAP / z,
        );
        setGesture({
          ...g,
          at: { x: g.from.x + snapped.dx, y: g.from.y + snapped.dy },
          moved,
          guides: snapped.guides,
        });
        return;
      }
      case 'resize': {
        const grabbed = g.boxes.get(g.id);
        if (!grabbed) return;
        const object = byId.get(g.id);
        const aspect =
          e.shiftKey || object?.kind === 'picture' || !!object?.locks.includes('aspect');
        const options = { aspect, fromCentre: e.altKey };
        const done = resized(grabbed, g.handle, p, options);
        const sx = grabbed.width > 0 ? done.width / grabbed.width : 1;
        const sy = grabbed.height > 0 ? done.height / grabbed.height : 1;
        const next = new Map<string, Box>();
        for (const [id, box] of g.boxes) {
          if (id === g.id) next.set(id, done);
          else {
            // The others change by as much, each from its own opposite side.
            const [hx, hy] = e.altKey ? [0, 0] : g.handle;
            const nw = box.width * sx;
            const nh = box.height * sy;
            const c = toSlide(box, {
              x: (hx * (nw - box.width)) / 2,
              y: (hy * (nh - box.height)) / 2,
            });
            next.set(id, { ...box, x: c.x - nw / 2, y: c.y - nh / 2, width: nw, height: nh });
          }
        }
        setGesture({ ...g, next });
        return;
      }
      case 'rotate': {
        const first = g.boxes.values().next().value;
        if (!first) return;
        const turned = rotation(first, p, e.shiftKey);
        const delta = turned - first.rotation;
        const next = new Map<string, Box>();
        for (const [id, box] of g.boxes)
          next.set(id, { ...box, rotation: (((box.rotation + delta) % 360) + 360) % 360 });
        setGesture({ ...g, next });
        return;
      }
      case 'adjust':
        setGesture({ ...g, at: p });
        return;
      case 'end': {
        const [start, end] = lineEnds(g.box);
        const object = byId.get(g.id);
        const site =
          object?.kind === 'connector'
            ? siteNear(book, gluable(objects, g.id), p, REACH / z)
            : undefined;
        const at = site ?? p;
        setHover(p);
        setGesture({
          ...g,
          site,
          next: g.which === 0 ? lineBox(at, end) : lineBox(start, at),
        });
        return;
      }
      case 'marquee':
        setGesture({ ...g, at: p });
        return;
      case 'draw': {
        const near = lineTool(g.geometry)
          ? siteNear(book, gluable(objects), p, REACH / z)
          : undefined;
        setHover(p);
        setGesture({ ...g, at: near ?? p, end: near });
        return;
      }
      case 'text': {
        if (!editedText) return;
        const at = hitText(editedText, toItem(editedText, p));
        view.set({ editing: { id: g.id, anchor: g.anchor, focus: at } });
        return;
      }
    }
  }

  const applyMoveRef = useRef(applyMove);
  applyMoveRef.current = applyMove;

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!live.current && !lineTool(drawing)) return;
    pendingMove.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
    };
    if (moveRaf.current === undefined) {
      moveRaf.current = requestAnimationFrame(() => {
        moveRaf.current = undefined;
        const sample = pendingMove.current;
        pendingMove.current = undefined;
        if (sample) applyMoveRef.current(sample);
      });
    }
  }

  function doubleClick(e: MouseEvent<HTMLDivElement>) {
    if (view.state.editing || drawing) return;
    refreshSlideRect();
    const p = point(e);
    const hit = frontmost(p);
    if (!canEdit(hit)) return;
    const item = textItemOf(list, hit.id);
    const text = plainText(book, hit.id);
    const at = item ? hitText(item, toItem(item, p)) : text.length;
    const [anchor, focus] = text ? wordAt(text, at) : [0, 0];
    startEditing(view, hit.id, anchor, focus);
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    if (moveRaf.current !== undefined) {
      cancelAnimationFrame(moveRaf.current);
      moveRaf.current = undefined;
    }
    pendingMove.current = undefined;
    applyMove({
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
    });
    const g = live.current;
    setGesture(undefined);
    if (!g || !slide) return;
    switch (g.kind) {
      case 'text': {
        // Text selected with a drag brings the mini toolbar over the pointer.
        const now = view.state.editing;
        if (now && now.anchor !== now.focus && clicks.current.count === 1)
          setMini({ kind: 'text', x: e.clientX, top: e.clientY - 18, bottom: e.clientY + 10 });
        return;
      }
      case 'move': {
        if (!g.moved) {
          // A click on an empty placeholder's prompt starts editing it.
          const only = g.ids.length === 1 ? byId.get(g.ids[0] ?? '') : undefined;
          if (only?.placeholder && only.empty && canEdit(only) && clicks.current.count === 1)
            startEditing(view, only.id, 0);
          else if (clicks.current.count === 1) miniBySelection();
          return;
        }
        const dx = g.at.x - g.from.x;
        const dy = g.at.y - g.from.y;
        // Option (Alt) held as the drag ends: copies go there, and the originals stay.
        if (e.altKey && slide) {
          const make = idMaker(book);
          const tops = flatObjects(objects).filter((o) => g.ids.includes(o.id));
          const pairs = treeIds(tops).map((id): [string, string] => [id, make.object(slide)]);
          const copies = new Map(pairs);
          if (
            run(book, [
              {
                type: 'duplicateShapes',
                shapes: tops.map((o) => o.id),
                ids: Object.fromEntries(pairs) as unknown as Map<string, string>,
                offset: { x: dx, y: dy },
              },
            ])
          )
            view.set({ objects: tops.map((o) => copies.get(o.id) ?? o.id) });
          return;
        }
        run(book, [
          ...unglued(flatObjects(objects), g.boxes.keys()),
          ...[...g.boxes].map(([id, b]): Op => ({
            type: 'updateShape',
            shape: id,
            set: { x: b.x + dx, y: b.y + dy },
          })),
        ]);
        return;
      }
      case 'resize':
      case 'rotate':
        run(
          book,
          [...g.next].map(([id, b]) => ({
            type: 'updateShape',
            shape: id,
            set:
              g.kind === 'rotate'
                ? { rotation: b.rotation }
                : { x: b.x, y: b.y, width: b.width, height: b.height },
          })),
        );
        return;
      case 'adjust': {
        const object = byId.get(g.id);
        if (!object?.geometry) return;
        try {
          const adjust = book.deck.adjustAt(g.id, g.handle, slideToOwn(g.box, g.at));
          const op: Op = {
            type: 'changeShape',
            shape: g.id,
            geometry: object.geometry,
            adjust: adjust as unknown as Map<string, number>,
          };
          run(book, [op]);
        } catch {
          // A handle the shape no longer has.
        }
        return;
      }
      case 'end': {
        const b = g.next;
        run(book, [
          {
            type: 'updateShape',
            shape: g.id,
            set: {
              x: b.x,
              y: b.y,
              width: b.width,
              height: b.height,
              rotation: 0,
              flipH: b.flipH,
              flipV: b.flipV,
              ...(byId.get(g.id)?.kind === 'connector' && {
                glue: {
                  [g.which === 0 ? 'start' : 'end']: g.site
                    ? { shape: g.site.shape, site: g.site.site }
                    : null,
                },
              }),
            },
          },
        ]);
        return;
      }
      case 'marquee': {
        const x0 = Math.min(g.from.x, g.at.x);
        const y0 = Math.min(g.from.y, g.at.y);
        const x1 = Math.max(g.from.x, g.at.x);
        const y1 = Math.max(g.from.y, g.at.y);
        if ((x1 - x0) * z < SLOP && (y1 - y0) * z < SLOP) return;
        const inside = objects
          .filter((o) => {
            if (o.hidden) return false;
            const r = bounds(boxOf(o));
            return r.x >= x0 && r.y >= y0 && r.x + r.width <= x1 && r.y + r.height <= y1;
          })
          .map((o) => o.id);
        view.set({ objects: g.adding ? [...new Set([...selected, ...inside])] : inside });
        return;
      }
      case 'draw': {
        const w = Math.abs(g.at.x - g.from.x);
        const h = Math.abs(g.at.y - g.from.y);
        const tiny = w * z < SLOP && h * z < SLOP;
        const line = lineTool(g.geometry) !== undefined;
        insertShape(
          book,
          view,
          g.geometry,
          tiny
            ? g.from
            : line
              ? lineBox(g.from, g.at)
              : {
                  x: Math.min(g.from.x, g.at.x),
                  y: Math.min(g.from.y, g.at.y),
                  width: w,
                  height: h,
                },
          tiny ? undefined : { start: glueOf(g.start), end: glueOf(g.end) },
        );
        setHover(undefined);
        return;
      }
    }
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (view.state.editing) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const only = chosen.length === 1 ? chosen[0] : undefined;
    // Typing on a selected shape edits its text: at the end with the key, or all of it with
    // Enter or F2.
    if (canEdit(only) && !mod && !e.altKey && !e.nativeEvent.isComposing) {
      if ([...k].length === 1) {
        const length = plainText(book, only.id).length;
        startEditing(view, only.id, length);
        typeText(book, view, k);
        done();
        return;
      }
      if (k === 'Enter' || k === 'F2') {
        startEditing(view, only.id, 0, plainText(book, only.id).length);
        done();
        return;
      }
    }
    if (k === 'Delete' || k === 'Backspace') {
      if (selected.length) {
        deleteObjects(book, view);
        done();
      }
    } else if (k.startsWith('Arrow') && !mod) {
      if (!selected.length) return;
      const step = 1;
      nudge(
        book,
        view,
        k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0,
        k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0,
      );
      done();
    } else if (k === 'Escape') {
      // A group's child selects its group, then nothing.
      const parent = selected.length === 1 ? parentOf.get(selected[0] ?? '') : undefined;
      if (drawing) view.set({ drawing: undefined });
      else view.set({ objects: parent ? [parent.id] : [] });
      done();
    } else if (k === 'Tab') {
      const visible = objects.filter((o) => !o.hidden);
      if (!visible.length) return;
      const at = visible.findIndex((o) => o.id === selected.at(-1));
      const next = e.shiftKey
        ? visible[(at <= 0 ? visible.length : at) - 1]
        : visible[(at + 1) % visible.length];
      if (next) view.set({ objects: [next.id] });
      done();
    } else if (
      mod &&
      e.shiftKey &&
      selected.length &&
      arrangeKey(e) &&
      !slideKeyBlocked(e, ARRANGE_IDS[arrangeKey(e) ?? 'front'])
    ) {
      restack(book, view, arrangeKey(e) ?? 'front');
      done();
    } else if (
      mod &&
      e.shiftKey &&
      e.code === 'KeyM' &&
      !slideKeyBlocked(e, 'insert.new-comment')
    ) {
      newComment(book, view);
      done();
    } else if (
      mod &&
      !e.shiftKey &&
      k.toLowerCase() === 'k' &&
      linksAreBuiltIn(book) &&
      !slideKeyBlocked(e, 'insert.link')
    ) {
      openLink(book, view);
      done();
    } else if (mod && k === 'F10' && !slideKeyBlocked(e, 'home.selection-pane')) {
      openSelectionPane(book, view);
      done();
    } else if (mod && k.toLowerCase() === 'a' && !slideKeyBlocked(e, 'home.select-all')) {
      view.set({ objects: objects.filter((o) => !o.hidden).map((o) => o.id) });
      done();
    } else if (mod && k.toLowerCase() === 'd' && !slideKeyBlocked(e, 'home.duplicate')) {
      duplicateObjects(book, view);
      done();
    } else if (mod && k.toLowerCase() === 'c' && !slideKeyBlocked(e, 'home.copy')) {
      copySelection(book, view);
      done();
    } else if (mod && k.toLowerCase() === 'x' && !slideKeyBlocked(e, 'home.cut')) {
      cutSelection(book, view);
      done();
    }
  }

  const s = (v: number) => v * z;
  const lining =
    lineTool(drawing) !== undefined ||
    (gesture?.kind === 'end' && byId.get(gesture.id)?.kind === 'connector');
  const under =
    lining && hover
      ? objectUnder(
          gluable(objects, gesture?.kind === 'end' ? gesture.id : undefined),
          hover,
          REACH / z,
        )
      : undefined;
  const sitesShown = under ? sitesOf(book, under) : [];
  const overlayParts = (
    <svg
      className="sl-overlay-svg"
      width={s(slideWidth)}
      height={s(slideHeight)}
      aria-hidden="true"
    >
      {objects
        // In Slide Master view every placeholder shows its box (`70-slide-master.jpg`).
        .filter(
          (o) =>
            o.placeholder && (o.empty || view.state.mode === 'master') && !selected.includes(o.id),
        )
        .map((o) => (
          <BoxOutline key={'ph-' + o.id} box={boxOf(o)} z={z} className="sl-placeholder" />
        ))}
      {chosen.length === 1 && chosen[0] && parentOf.get(chosen[0].id) && (
        <BoxOutline
          box={boxOf(parentOf.get(chosen[0].id) as ObjectView)}
          z={z}
          className="sl-group-box"
        />
      )}
      {chosen.map((o) => {
        if (o.id === cropping) return null;
        const box =
          (gesture?.kind === 'resize' || gesture?.kind === 'rotate'
            ? gesture.next.get(o.id)
            : gesture?.kind === 'end' && gesture.id === o.id
              ? gesture.next
              : undefined) ?? boxOf(o);
        const moved =
          gesture?.kind === 'move' && gesture.moved && gesture.ids.includes(o.id)
            ? { x: gesture.at.x - gesture.from.x, y: gesture.at.y - gesture.from.y }
            : undefined;
        const shown = moved ? { ...box, x: box.x + moved.x, y: box.y + moved.y } : box;
        return (
          <Handles
            key={o.id}
            object={o}
            box={shown}
            z={z}
            book={book}
            gesture={gesture}
            editing={editingId === o.id}
          />
        );
      })}
      {gesture?.kind === 'move' &&
        gesture.moved &&
        gesture.guides?.x.map((x) => (
          <line
            key={'gx' + x}
            className="sl-guide"
            x1={s(x)}
            x2={s(x)}
            y1={0}
            y2={s(slideHeight)}
          />
        ))}
      {gesture?.kind === 'move' &&
        gesture.moved &&
        gesture.guides?.y.map((y) => (
          <line key={'gy' + y} className="sl-guide" x1={0} x2={s(slideWidth)} y1={s(y)} y2={s(y)} />
        ))}
      {gesture?.kind === 'marquee' && (
        <rect
          className="sl-marquee"
          x={s(Math.min(gesture.from.x, gesture.at.x))}
          y={s(Math.min(gesture.from.y, gesture.at.y))}
          width={s(Math.abs(gesture.at.x - gesture.from.x))}
          height={s(Math.abs(gesture.at.y - gesture.from.y))}
        />
      )}
      {sitesShown.map((site) => (
        <circle
          key={`${site.shape}:${site.site}`}
          className="sl-site"
          cx={s(site.x)}
          cy={s(site.y)}
          r={3.5}
        />
      ))}
      {gesture?.kind === 'draw' &&
        (lineTool(gesture.geometry) ? (
          <line
            className="sl-drawing"
            x1={s(gesture.from.x)}
            y1={s(gesture.from.y)}
            x2={s(gesture.at.x)}
            y2={s(gesture.at.y)}
          />
        ) : (
          <rect
            className="sl-drawing"
            x={s(Math.min(gesture.from.x, gesture.at.x))}
            y={s(Math.min(gesture.from.y, gesture.at.y))}
            width={s(Math.abs(gesture.at.x - gesture.from.x))}
            height={s(Math.abs(gesture.at.y - gesture.from.y))}
          />
        ))}
    </svg>
  );

  return (
    <div className="sl-stage" ref={scroller}>
      <div
        ref={overlay}
        className="sl-overlay"
        style={{ width: innerWidth, height: innerHeight }}
        tabIndex={0}
        role="application"
        aria-label="Slide editor"
        data-slide={slide}
        data-drawing={drawing ? '' : undefined}
        data-painting={painting ? '' : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          if (moveRaf.current !== undefined) {
            cancelAnimationFrame(moveRaf.current);
            moveRaf.current = undefined;
          }
          pendingMove.current = undefined;
          setGesture(undefined);
        }}
        onDoubleClick={doubleClick}
        onContextMenu={context}
        onKeyDown={key}
        onPaste={(e) => {
          // Edited text takes its own paste; on the slide, ⌘V's data goes as PowerPoint puts it.
          if (view.state.editing) return;
          e.preventDefault();
          pasteData(book, view, e.clipboardData);
        }}
        onFocus={() => view.set({ focus: 'slide' })}
      >
        <div
          className="sl-slide-shadow"
          style={{ left, top, width: s(slideWidth), height: s(slideHeight) }}
        />
        {ruler && (
          <Ruler
            book={book}
            view={view}
            object={editingId ? byId.get(editingId) : undefined}
            left={left}
            top={top}
            width={s(slideWidth)}
            height={s(slideHeight)}
            z={z}
          />
        )}
        <canvas
          ref={canvas}
          className="sl-canvas"
          style={{ width: innerWidth, height: innerHeight }}
          aria-hidden="true"
        />
        <div
          ref={slideBox}
          className="sl-slide"
          style={{ left, top, width: s(slideWidth), height: s(slideHeight) }}
          role="img"
          aria-label="Slide"
        >
          <TextEditing book={book} view={view} item={editedText} z={z} />
          {overlayParts}
          <PeerObjects tab={book.tab} slide={slide} byId={byId} z={z} />
          <StageExtras book={book} view={view} list={list} objects={objects} z={z} />
        </div>
        {pastedBox && (
          <PasteOptions
            book={book}
            view={view}
            at={{
              x: left + (pastedBox.x + pastedBox.width) * z,
              y: top + (pastedBox.y + pastedBox.height) * z + 4,
            }}
          />
        )}
      </div>
      <Dropdown state={menu} label="Object" onDismiss={closeMini}>
        {() => (
          <>
            {mini?.menu && (
              <MiniToolbar book={book} view={view} at={mini} close={() => menu.close()} />
            )}
            <MenuEntries entries={withExtensions(contextEntries(), book.editor)} />
          </>
        )}
      </Dropdown>
      {mini && !mini.menu && <MiniToolbar book={book} view={view} at={mini} close={closeMini} />}
    </div>
  );
});

const BoxOutline = memo(function BoxOutline({
  box,
  z,
  className,
}: {
  box: Box;
  z: number;
  className: string;
}) {
  const c = toSlide(box, { x: 0, y: 0 });
  return (
    <rect
      className={className}
      x={-(box.width * z) / 2}
      y={-(box.height * z) / 2}
      width={box.width * z}
      height={box.height * z}
      transform={`translate(${c.x * z} ${c.y * z}) rotate(${box.rotation})`}
    />
  );
});

/** A selected object's outline and handles: PowerPoint's eight round ones, the rotate handle,
 * the yellow adjust handles, or a line's two ends. */
const Handles = memo(function Handles({
  object,
  box,
  z,
  book,
  gesture,
  editing,
}: {
  object: ObjectView;
  box: Box;
  z: number;
  book: SlidesBook;
  gesture: Gesture | undefined;
  editing: boolean;
}) {
  const rawAdjust = useMemo(() => {
    if (isLine(object) || !object.geometry || object.kind !== 'shape') return EMPTY_POINTS;
    try {
      return book.deck.adjustHandles(object.id);
    } catch {
      return EMPTY_POINTS;
    }
  }, [book, object]);
  const at = (p: Point) => ({ cx: p.x * z, cy: p.y * z });
  if (isLine(object)) {
    const ends = lineEnds(box);
    return (
      <g>
        <line
          className="sl-line-outline"
          x1={ends[0].x * z}
          y1={ends[0].y * z}
          x2={ends[1].x * z}
          y2={ends[1].y * z}
        />
        {ends.map((p, i) => (
          <circle
            key={i}
            className="sl-handle"
            r={5}
            {...at(p)}
            data-handle="end"
            data-object={object.id}
            data-index={i}
          />
        ))}
      </g>
    );
  }
  const adjust = rawAdjust.map((h) => ownToSlide(box, h));
  const c = toSlide(box, { x: 0, y: 0 });
  const top = toSlide(box, { x: 0, y: -box.height / 2 - ROTATE_GAP / z });
  return (
    <g>
      <rect
        className={editing ? 'sl-selection sl-editing' : 'sl-selection'}
        x={-(box.width * z) / 2}
        y={-(box.height * z) / 2}
        width={box.width * z}
        height={box.height * z}
        transform={`translate(${c.x * z} ${c.y * z}) rotate(${box.rotation})`}
      />
      {!gesture || gesture.kind !== 'move' ? (
        <>
          <circle
            className="sl-handle sl-rotate"
            r={6}
            {...at(top)}
            data-handle="rotate"
            data-object={object.id}
          />
          {HANDLES.map(([hx, hy]) => (
            <circle
              key={`${hx},${hy}`}
              className="sl-handle"
              r={5}
              {...at(toSlide(box, { x: (hx * box.width) / 2, y: (hy * box.height) / 2 }))}
              data-handle={`${hx},${hy}`}
              data-object={object.id}
              style={{ cursor: cursorFor(hx, hy, box.rotation) }}
            />
          ))}
          {adjust.map((p, i) => {
            const dragged =
              gesture?.kind === 'adjust' && gesture.id === object.id && gesture.handle === i;
            return (
              <circle
                key={'a' + i}
                className="sl-handle sl-adjust"
                r={5}
                {...at(dragged ? gesture.at : p)}
                data-handle="adjust"
                data-object={object.id}
                data-index={i}
              />
            );
          })}
        </>
      ) : null}
    </g>
  );
});

const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
function cursorFor(hx: number, hy: number, turned: number): string {
  const angle = (Math.atan2(hy, hx) * 180) / Math.PI + turned;
  const step = Math.round(((((angle + 90) % 180) + 180) % 180) / 45) % 4;
  return CURSORS[step] ?? 'move';
}

/** The extensions' items after the slide's own. */
function withExtensions(entries: MenuEntry[], editor: EditorInstance): MenuEntry[] {
  const added = extensionEntries(editor, 'slides.object');
  return added.length === 0 ? entries : [...entries, { type: 'divider' }, ...added];
}
