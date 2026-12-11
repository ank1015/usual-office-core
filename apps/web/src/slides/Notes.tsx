// The notes pane (SLIDES-EDIT-001): the shown slide's notes under the slide, resizable, as rich
// text: the engine lays them out at the pane's width and the painter draws them; they are
// edited in place as a slide's text is (the caret, the selection, the keyboard and the ribbon's
// formatting, through the text operations on `<slide>:notes`), with text's right-click menu.
import type { DisplayList, TextItem } from '@usual-office/core/slides';
import {
  memo,
  type MouseEvent,
  type PointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Dropdown, MenuEntries, type MenuEntry, useDropdown } from '../editor/ribbon/menu.tsx';
import { useNotesVersion, useRepaint } from './hooks.ts';
import { textMenu } from './insert/extras.tsx';
import { measure } from './measure.ts';
import { bulletMenu, numberingMenu } from './menus.tsx';
import { paintSlide } from './paint.ts';
import { openParagraph } from './ParagraphDialog.tsx';
import { pasteTextFromClipboard } from './paste.ts';
import type { SlidesBook } from './slidesBook.ts';
import { TextEditing } from './TextEditing.tsx';
import { plainText } from './textEdit.ts';
import { hitText, paragraphAt, toItem, wordAt } from './textGeometry.ts';
import { type SlidesView, useView } from './view.ts';

/** The page's margins around the notes, in px. */
const PAD_X = 8;
const PAD_Y = 4;

/** Where the caret goes while the slide has no notes yet: a 12 pt line at the body's insets. */
function emptyNotes(id: string): TextItem {
  return {
    id,
    transform: [1, 0, 0, 1, 0, 0],
    lines: [{ from: 0, to: 0, x: 9.6, y: 4.8, width: 0, height: 19.2, baseline: 15, runs: [] }],
    overflow: false,
    prompt: false,
  };
}

/** The notes laid out at a width; `version`, the deck's, says when they changed. */
function notesItem(book: SlidesBook, slide: string, width: number, version: number): TextItem {
  if (version < 0) return emptyNotes(`${slide}:notes`);
  try {
    return (
      book.deck.notesText(slide, width, measure, { now: Date.now() }) ??
      emptyNotes(`${slide}:notes`)
    );
  } catch {
    return emptyNotes(`${slide}:notes`);
  }
}

export const Notes = memo(function Notes({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const slide = useView(view, (s) => s.slide);
  const id = slide ? `${slide}:notes` : '';
  const notesVersion = useNotesVersion(book, slide);
  const repaint = useRepaint();
  const editing = useView(view, (s) => (s.editing?.id === id ? s.editing : undefined));
  const [height, setHeight] = useState(96);
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<number>();
  const menu = useDropdown();
  const active = !!slide && editing?.id === id;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const fit = () => setWidth(Math.max(0, el.clientWidth - PAD_X * 2));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const item = useMemo(
    () => (slide && width > 0 ? notesItem(book, slide, width, notesVersion) : undefined),
    [book, slide, width, notesVersion],
  );
  const empty = !slide || !plainText(book, id);
  const bottom = item
    ? Math.max(...item.lines.map((l) => l.y + l.height)) + item.transform[5] + 4.8
    : 0;
  const pageHeight = Math.ceil(Math.max(bottom, height - PAD_Y * 2 - 2));

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !item || width <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(pageHeight * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    const list: DisplayList = { slide: slide ?? '', width, height: pageHeight, items: [] };
    if (item.lines.some((l) => l.runs.length || l.bullet))
      list.items.push({ type: 'text', ...item });
    paintSlide(ctx, list, { scale: dpr });
    el.dataset['drawn'] = String(repaint);
  }, [item, width, pageHeight, slide, repaint]);

  /** The offset under a pointer, in the notes' text. */
  function offsetAt(e: { clientX: number; clientY: number }): number {
    const box = page.current?.getBoundingClientRect();
    if (!item || !box) return 0;
    return hitText(item, toItem(item, { x: e.clientX - box.left, y: e.clientY - box.top }));
  }

  function down(e: PointerEvent<HTMLDivElement>) {
    if (!slide || e.button !== 0) return;
    e.preventDefault();
    const at = offsetAt(e);
    const text = plainText(book, id);
    let [anchor, focus] = [at, at];
    if (e.detail === 2) [anchor, focus] = wordAt(text, at);
    else if (e.detail >= 3) [anchor, focus] = paragraphAt(text, at);
    else if (e.shiftKey && active) anchor = editing.anchor;
    book.seal();
    view.set({ objects: [], focus: 'notes', editing: { id, anchor, focus } });
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(anchor);
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (dragging === undefined || !active) return;
    view.set({ editing: { id, anchor: dragging, focus: offsetAt(e) } });
  }

  function context(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!slide) return;
    if (!active) {
      const at = offsetAt(e);
      view.set({ objects: [], focus: 'notes', editing: { id, anchor: at, focus: at } });
    }
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    menu.show({ getBoundingClientRect: () => at });
  }

  const command = (name: 'cut' | 'copy') => {
    scroller.current
      ?.querySelector<HTMLTextAreaElement>('.sl-text-field')
      ?.focus({ preventScroll: true });
    document.execCommand(name);
  };

  function entries(): MenuEntry[] {
    const e = view.state.editing;
    const none = !e || e.anchor === e.focus;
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

  function resize(e: PointerEvent<HTMLDivElement>) {
    const startY = e.clientY;
    const start = height;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const resized = (m: globalThis.PointerEvent) =>
      setHeight(Math.max(40, Math.min(480, start - (m.clientY - startY))));
    const up = () => {
      el.removeEventListener('pointermove', resized);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', resized);
    el.addEventListener('pointerup', up);
  }

  return (
    <div className="sl-notes" style={{ height }}>
      <div
        className="sl-notes-grip"
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={resize}
      />
      <div
        ref={scroller}
        className="sl-notes-text"
        role="textbox"
        aria-multiline="true"
        aria-label="Notes"
        tabIndex={active ? -1 : 0}
        data-empty={empty || undefined}
        onFocus={(e) => {
          // The keyboard coming here (Tab, or back from a dialog) edits the notes at their end.
          if (e.target !== e.currentTarget || !slide) return;
          if (active) {
            e.currentTarget
              .querySelector<HTMLTextAreaElement>('.sl-text-field')
              ?.focus({ preventScroll: true });
            return;
          }
          const end = plainText(book, id).length;
          view.set({ objects: [], focus: 'notes', editing: { id, anchor: end, focus: end } });
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => setDragging(undefined)}
        onPointerCancel={() => setDragging(undefined)}
        onContextMenu={context}
      >
        <div
          ref={page}
          className="sl-notes-page"
          style={{ left: PAD_X, top: PAD_Y, width, height: pageHeight }}
        >
          <canvas ref={canvas} style={{ width, height: pageHeight }} aria-hidden="true" />
          {empty && !active && <span className="sl-notes-prompt">Click to add notes</span>}
          <TextEditing book={book} view={view} item={active ? item : undefined} z={1} notes />
        </div>
      </div>
      <Dropdown state={menu} label="Notes">
        {() => <MenuEntries entries={entries()} />}
      </Dropdown>
    </div>
  );
});
