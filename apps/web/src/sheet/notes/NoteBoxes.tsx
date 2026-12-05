// Notes shown beside their cells, as Excel's: a yellow box up and to the right of the cell, with
// a line from the cell's corner to it. A note shows while its cell is hovered, while Show/Hide
// Note or Show All Notes keeps it shown, and after Previous or Next Note selects it, until
// another cell is chosen. New Note and Edit Note open the box to type in; leaving it saves the
// note (`setNote`), and Escape leaves it. Drawn over the grid, placed by its cell as the comment
// card is, and hidden while the cell is out of the grid's view.

import { type CellRef, fromA1, toA1 } from '@usual-office/core/sheets';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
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

/** How far right of its cell, and how far above its top, the box is. */
const OFFSET_X = 12;
const OFFSET_Y = 8;

/** A cell of the grid under the pointer, read from the cell drawn there. */
function cellUnder(target: EventTarget | null): CellRef | undefined {
  if (!(target instanceof Element)) return;
  const label = target.closest('.grid [role="gridcell"]')?.getAttribute('aria-label');
  return label ? fromA1(label) : undefined;
}

export function NoteBoxes() {
  const editor = useEditor();
  const { shown, all, editing, peek } = useNotes();
  const notes = notesOf(editor);
  const { sheet } = editor;
  const { active } = editor.selection;
  const [hover, setHover] = useState<CellRef>();
  // For the handler below, which is set up once.
  const notesNow = useRef(notes);
  useLayoutEffect(() => {
    notesNow.current = notes;
  });

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const at = cellUnder(e.target);
      const over = at !== undefined && noteAt(notesNow.current, at.row, at.col) !== undefined;
      setHover((was) => (!over ? undefined : was?.row === at.row && was.col === at.col ? was : at));
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [notesNow]);

  // Previous or Next Note's note shows until another cell is chosen.
  const peeking =
    peek !== undefined &&
    peek.sheet === sheet &&
    (peek.from === editor.selection || (peek.row === active.row && peek.col === active.col));
  useEffect(() => {
    if (peek !== undefined && !peeking) clearPeek();
  }, [peek, peeking]);

  const boxes = notes
    .filter(
      (n) =>
        all ||
        shown.has(noteKey(sheet, n.row, n.col)) ||
        (hover?.row === n.row && hover.col === n.col) ||
        (peeking && peek.row === n.row && peek.col === n.col),
    )
    .filter((n) => !(editing?.sheet === sheet && editing.row === n.row && editing.col === n.col))
    .map((n) => (
      <NoteBox key={`${n.row}:${n.col}`} at={n}>
        {n.text}
      </NoteBox>
    ));
  const edited =
    editing?.sheet === sheet ? (
      <NoteBox key={`edit:${editing.row}:${editing.col}`} at={editing}>
        <NoteEditor
          key={editing.n}
          editor={editor}
          at={editing}
          initial={noteAt(notes, editing.row, editing.col)?.text ?? ''}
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
function place(box: HTMLElement, line: SVGSVGElement, at: CellRef) {
  const grid = document.querySelector<HTMLElement>('[role="grid"]');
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
  const left = rect.right + OFFSET_X;
  const top = Math.max(view.top, rect.top - OFFSET_Y);
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.visibility = '';
  // From the corner, where the cell's triangle is, to the box's left edge near its top.
  const [x1, y1, x2, y2] = [rect.right - 1, rect.top + 1, left, top + 4];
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

function NoteBox({ at, children }: { at: CellRef; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<SVGSVGElement>(null);
  const head = useId();

  useLayoutEffect(() => {
    if (box.current !== null && line.current !== null) place(box.current, line.current, at);
  });
  // The grid's scroll, and the window's size, move the cell.
  useEffect(() => {
    const replace = () => {
      if (box.current !== null && line.current !== null) place(box.current, line.current, at);
    };
    document.addEventListener('scroll', replace, true);
    window.addEventListener('resize', replace);
    return () => {
      document.removeEventListener('scroll', replace, true);
      window.removeEventListener('resize', replace);
    };
  }, [at]);

  return (
    <>
      <svg ref={line} className="note-arrow" aria-hidden="true">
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
        role="note"
        aria-label={`Note on ${toA1(at.row, at.col)}`}
      >
        {children}
      </div>
    </>
  );
}

/** The box's text, to type in: it has the keyboard; leaving it saves the note. */
function NoteEditor({ editor, at, initial }: { editor: Editor; at: NotePlace; initial: string }) {
  const [text, setText] = useState(initial);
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
        closeNoteEdit();
        saveNote(editor, at, text);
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
