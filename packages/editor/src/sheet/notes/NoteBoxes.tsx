// Notes shown beside their cells, as Excel's: a yellow box up and to the right of the cell, with
// a line from the cell's corner to it. A note shows while its cell is hovered, while Show/Hide
// Note or Show All Notes keeps it shown, and after Previous or Next Note selects it, until
// another cell is chosen. New Note and Edit Note open the box to type in; leaving it saves the
// note (`setNote`), and Escape leaves it. Drawn over the grid, placed by its cell as the comment
// card is, and hidden while the cell is out of the grid's view.

import { type CellRef, fromA1, toA1 } from '@usual-office/core/sheets';
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { currentAuthor } from '../../editor/comments/author.ts';
import { type Editor, useEditor, useEditorSelector } from '../editor.tsx';
import {
  clearPeek,
  closeNoteEdit,
  type NotePlace,
  noteAt,
  noteKey,
  notesOf,
  saveNote,
  useNotes,
} from './notes.ts';
import './notes.css';
import { surfaceOf } from '../scope.ts';
import { eventTarget, listenInShadow } from '../../shadow.ts';

/** How far right of its cell, and how far above its top, the box is. */
const OFFSET_X = 2;
const MARGIN = 8;
const MIN_WIDTH = 150;
const MIN_HEIGHT = 90;
type Geometry = { x: number; y: number; width: number; height: number };
const DEFAULT_BOX: Geometry = { x: 0, y: 0, width: 210, height: 150 };
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** A cell of the grid under the pointer, read from the cell drawn there. */
/** The cell under the pointer, if it is one of this editor's (in `surface`). */
function cellUnder(target: EventTarget | null, surface: Node): CellRef | undefined {
  if (!(target instanceof Element) || !surface.contains(target)) return;
  const label = target.closest('.grid [role="gridcell"]')?.getAttribute('aria-label');
  return label ? fromA1(label) : undefined;
}

export function NoteBoxes() {
  const { editing } = useNotes();
  const hasNotes = useEditorSelector((e) => notesOf(e).length > 0);
  if (!hasNotes && editing === undefined) return null;
  return <NoteBoxesActive />;
}

function NoteBoxesActive() {
  const editor = useEditor();
  const { scope } = editor;
  const { toggled, all, editing, peek } = useNotes();
  const notes = notesOf(editor);
  const { sheet } = editor;
  const { active } = editor.selection;
  const [hover, setHover] = useState<CellRef>();
  const [placements, setPlacements] = useState<ReadonlyMap<string, Geometry>>(() => new Map());

  function geometry(at: CellRef) {
    const key = noteKey(sheet, at.row, at.col);
    return placements.get(key) ?? DEFAULT_BOX;
  }

  function position(at: CellRef, next: Geometry) {
    const key = noteKey(sheet, at.row, at.col);
    setPlacements((old) => new Map(old).set(key, next));
  }
  // For the handler below, which is set up once.
  const notesNow = useRef(notes);
  useLayoutEffect(() => {
    notesNow.current = notes;
  });

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const at = cellUnder(eventTarget(e), surfaceOf(scope));
      const over = at !== undefined && noteAt(notesNow.current, at.row, at.col) !== undefined;
      setHover((was) => (!over ? undefined : was?.row === at.row && was.col === at.col ? was : at));
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [notesNow, scope]);

  // Previous or Next Note's note shows until another cell is chosen.
  const peeking =
    peek !== undefined &&
    peek.sheet === sheet &&
    (peek.from === editor.selection || (peek.row === active.row && peek.col === active.col));
  useEffect(() => {
    if (peek !== undefined && !peeking) clearPeek(editor.scope);
  }, [peek, peeking, editor.scope]);

  const boxes = notes
    .filter(
      (n) =>
        all !== toggled.has(noteKey(sheet, n.row, n.col)) ||
        (hover?.row === n.row && hover.col === n.col) ||
        (peeking && peek.row === n.row && peek.col === n.col),
    )
    .filter((n) => !(editing?.sheet === sheet && editing.row === n.row && editing.col === n.col))
    .map((n) => (
      <NoteBox key={`${n.row}:${n.col}`} at={n} geometry={geometry(n)}>
        {n.text}
      </NoteBox>
    ));
  const edited =
    editing?.sheet === sheet ? (
      <NoteBox
        key={`edit:${editing.row}:${editing.col}`}
        at={editing}
        geometry={geometry(editing)}
        position={(next) => position(editing, next)}
      >
        <NoteEditor
          key={editing.n}
          editor={editor}
          at={editing}
          initial={noteAt(notes, editing.row, editing.col)?.text}
        />
      </NoteBox>
    ) : null;
  return (
    <>
      {boxes}
      {edited}
    </>
  );
}

/** Places a note's box beside its cell, and the line from the cell's corner to it. */
function place(box: HTMLElement, line: SVGSVGElement, at: CellRef, geometry: Geometry) {
  // This editor's grid, not another's on the page.
  const grid = (box.closest('.uo-editor') ?? document).querySelector<HTMLElement>('[role="grid"]');
  const label = toA1(at.row, at.col);
  const cell = grid?.querySelector<HTMLElement>(`[role="gridcell"][aria-label="${label}"]`);
  const view = grid?.getBoundingClientRect();
  const rect = cell?.getBoundingClientRect();
  if (
    rect === undefined ||
    view === undefined ||
    rect.bottom <= view.top ||
    rect.top >= view.bottom ||
    rect.right <= view.left ||
    rect.left >= view.right
  ) {
    box.style.visibility = 'hidden';
    line.style.visibility = 'hidden';
    return;
  }
  const { width, height } = box.getBoundingClientRect();
  const base =
    rect.right + OFFSET_X + width <= innerWidth - MARGIN
      ? rect.right + OFFSET_X
      : rect.left - OFFSET_X - width;
  const left = clamp(base + geometry.x, MARGIN, Math.max(MARGIN, innerWidth - width - MARGIN));
  const top = clamp(
    Math.max(view.top, rect.top) + geometry.y,
    MARGIN,
    Math.max(MARGIN, innerHeight - height - MARGIN),
  );
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.visibility = '';
  const x1 = rect.right - 1;
  const y1 = rect.top + 1;
  const x2 = x1 > left + width / 2 ? left + width : left;
  const y2 = clamp(y1, top + 4, top + height - 4);
  const pad = 4;
  const x = Math.min(x1, x2) - pad;
  const y = Math.min(y1, y2) - pad;
  line.style.left = `${x}px`;
  line.style.top = `${y}px`;
  line.setAttribute('width', String(Math.abs(x2 - x1) + 2 * pad));
  line.setAttribute('height', String(Math.abs(y2 - y1) + 2 * pad));
  const path = line.querySelector('line');
  path?.setAttribute('x1', String(x1 - x));
  path?.setAttribute('y1', String(y1 - y));
  path?.setAttribute('x2', String(x2 - x));
  path?.setAttribute('y2', String(y2 - y));
  line.style.visibility = '';
}

function NoteBox({
  at,
  children,
  geometry,
  position,
}: {
  at: CellRef;
  children: ReactNode;
  geometry: Geometry;
  position?: (next: Geometry) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<SVGSVGElement>(null);
  const head = useId();
  const drag = useRef<{ x: number; y: number; start: Geometry }>(undefined);

  function adjust(mode: 'move' | 'resize', start: Geometry, dx: number, dy: number) {
    position?.(
      mode === 'move'
        ? { ...start, x: start.x + dx, y: start.y + dy }
        : {
            ...start,
            width: clamp(start.width + dx, MIN_WIDTH, Math.max(MIN_WIDTH, innerWidth - 2 * MARGIN)),
            height: clamp(
              start.height + dy,
              MIN_HEIGHT,
              Math.max(MIN_HEIGHT, innerHeight - 2 * MARGIN),
            ),
          },
    );
  }

  function startDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    // Keep focus in the textarea so dragging does not save and close the editor.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, start: geometry };
  }

  function handle(mode: 'move' | 'resize', label: string) {
    return (
      <button
        type="button"
        className={`note-${mode}`}
        aria-label={label}
        title={label}
        tabIndex={-1}
        onPointerDown={startDrag}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
        onPointerMove={(e) => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const { x, y, start } = drag.current;
          adjust(mode, start, e.clientX - x, e.clientY - y);
        }}
      />
    );
  }

  useLayoutEffect(() => {
    if (box.current !== null && line.current !== null)
      place(box.current, line.current, at, geometry);
  });
  // The grid's scroll, and the window's size, move the cell.
  useEffect(() => {
    const replace = () => {
      if (box.current !== null && line.current !== null)
        place(box.current, line.current, at, geometry);
    };
    document.addEventListener('scroll', replace, true);
    const unlisten = listenInShadow(box.current, 'scroll', replace, true);
    window.addEventListener('resize', replace);
    return () => {
      unlisten();
      document.removeEventListener('scroll', replace, true);
      window.removeEventListener('resize', replace);
    };
  }, [at, geometry]);

  return (
    <>
      <svg
        ref={line}
        className="note-arrow"
        aria-hidden="true"
        style={position && !geometry.x && !geometry.y ? { display: 'none' } : undefined}
      >
        <defs>
          <marker
            id={head}
            viewBox="0 0 8 8"
            refX="1"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M0 0L8 4L0 8z" fill="currentColor" />
          </marker>
        </defs>
        <line stroke="currentColor" strokeWidth="1" markerStart={`url(#${head})`} />
      </svg>
      <div
        ref={box}
        className="note-box"
        data-editing={position ? true : undefined}
        style={{ width: geometry.width, height: geometry.height }}
        onKeyDown={(e) => {
          if (!position || !e.altKey || e.ctrlKey || e.metaKey) return;
          const dx = e.key === 'ArrowLeft' ? -8 : e.key === 'ArrowRight' ? 8 : 0;
          const dy = e.key === 'ArrowUp' ? -8 : e.key === 'ArrowDown' ? 8 : 0;
          if (!dx && !dy) return;
          e.preventDefault();
          e.stopPropagation();
          adjust(e.shiftKey ? 'resize' : 'move', geometry, dx, dy);
        }}
        role="note"
        aria-label={`Note on ${toA1(at.row, at.col)}`}
      >
        {position ? handle('move', 'Move Note') : null}
        {children}
        {position ? handle('resize', 'Resize Note') : null}
      </div>
    </>
  );
}

/** The box's text, to type in: it has the keyboard; leaving it saves the note. */
function NoteEditor({
  editor,
  at,
  initial,
}: {
  editor: Editor;
  at: NotePlace;
  initial?: string | undefined;
}) {
  const [prefix] = useState(() => `${currentAuthor()}:\n`);
  const [text, setText] = useState(initial ?? prefix);
  const area = useRef<HTMLTextAreaElement>(null);
  // Once placed: a box out of sight cannot take the keyboard. Made again for each request.
  useEffect(() => {
    const el = area.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={area}
      className="note-text"
      aria-label="Note"
      value={text}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => {
        closeNoteEdit(editor);
        saveNote(editor, at, initial === undefined && text.trim() === prefix.trim() ? '' : text);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        editor.focusGrid();
      }}
    />
  );
}
