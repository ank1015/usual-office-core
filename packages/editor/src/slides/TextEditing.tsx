// The caret, the selection and the hidden text field of text edited in place (SLIDES-EDIT-007).
// The field takes the keyboard, IME, dictation and the clipboard; the engine's lines place the
// caret and selection, drawn over the slide.
import { slideKeyBlocked } from './shortcuts.ts';
import type { GlyphRun, Op, RunSet, TextField, TextItem } from '@usual-office/core/slides';
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { formatParagraphs, formatText, run, travel } from './commands.ts';
import { useDeckVersion } from './hooks.ts';
import { cssFont, measure as measureForFit } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';
import {
  deleteText,
  endEditing,
  type Motion,
  moved,
  ordered,
  plainText,
  selectedText,
  stepSize,
  typeText,
} from './textEdit.ts';
import { newComment } from './comments/Comments.tsx';
import { linksAreBuiltIn, openLink } from './insert/dialogs.tsx';
import { pasteIntoText } from './paste.ts';
import { cellKey } from './tables/tables.ts';
import { apply, caretAt, lineOf, selectionRects } from './textGeometry.ts';
import { type SlidesView, useView } from './view.ts';
import { deepActiveElement } from '../shadow.ts';

/** This app's own clipboard type for text with its formatting. */
const CLIP_TYPE = 'application/x-usual-slides-text';

/** A field, copied as itself (SLIDES-TEXT-009): its kind and a link field's reference. */
type ClipField = { field: string; link?: TextField['link']; shown: string };
type ClipRun = { text: string; set: RunSet; field?: ClipField };

const FIELD = '\ufffc';
/** The fields `insertField` puts in again; others are copied as the text they show. */
const PASTED_FIELDS = /^(slidenum|datetime\d*|link)$/;

function fieldsOf(book: SlidesBook, id: string): TextField[] {
  try {
    return book.deck.fields(id);
  } catch {
    return [];
  }
}

/** The runs with each field on its own: the field itself, or the text it shows. */
function withFields(runs: ClipRun[], from: number, fields: TextField[]): ClipRun[] {
  const out: ClipRun[] = [];
  let at = from;
  for (const r of runs) {
    const parts = r.text.split(FIELD);
    parts.forEach((part, i) => {
      if (i > 0) {
        const f = fields.find((x) => x.at === at);
        if (f && PASTED_FIELDS.test(f.field))
          out.push({
            text: FIELD,
            set: r.set,
            field: { field: f.field, ...(f.link && { link: f.link }), shown: f.text },
          });
        else if (f?.text) out.push({ text: f.text, set: r.set });
        at += 1;
      }
      if (part) out.push({ text: part, set: r.set });
      at += part.length;
    });
  }
  return out;
}

/** Text for other apps: each field as the text it shows. */
function shownText(text: string, from: number, fields: TextField[]): string {
  let at = from;
  let out = '';
  for (const c of text) {
    out += c === FIELD ? (fields.find((f) => f.at === at)?.text ?? '') : c;
    at += c.length;
  }
  return out;
}

function runSet(g: GlyphRun): RunSet {
  const set: RunSet = {
    font: g.font.family,
    size: Math.round(g.font.size * 0.75 * 2) / 2,
    bold: g.font.bold,
    italic: g.font.italic,
  };
  if (g.underline && g.underline !== 'none') set.underline = g.underline;
  if (g.fill?.type === 'solid') set.color = g.fill.color.slice(0, 7);
  return set;
}

/** The selection's runs, with their formatting as drawn. */
function clipRuns(item: TextItem | undefined, text: string, from: number, to: number): ClipRun[] {
  if (!item) return [{ text: text.slice(from, to), set: {} }];
  const out: ClipRun[] = [];
  let at = from;
  for (const line of item.lines) {
    for (const r of line.runs) {
      const a = Math.max(from, r.from);
      const b = Math.min(to, r.to);
      if (b <= a) continue;
      // What lies between runs (spaces at a line's end, paragraph marks) goes in plain.
      if (a > at) out.push({ text: text.slice(at, a), set: out.at(-1)?.set ?? {} });
      out.push({ text: text.slice(a, b), set: runSet(r) });
      at = b;
    }
  }
  if (at < to) out.push({ text: text.slice(at, to), set: out.at(-1)?.set ?? {} });
  return out;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

function clipHtml(runs: ClipRun[]): string {
  const paragraphs: string[] = [''];
  for (const r of runs) {
    const style = [
      r.set.font ? `font-family:'${String(r.set.font)}'` : '',
      r.set.size ? `font-size:${String(r.set.size)}pt` : '',
      r.set.bold ? 'font-weight:bold' : '',
      r.set.italic ? 'font-style:italic' : '',
      r.set.underline ? 'text-decoration:underline' : '',
      typeof r.set.color === 'string' ? `color:${r.set.color}` : '',
    ]
      .filter(Boolean)
      .join(';');
    r.text.split('\n').forEach((part, i) => {
      if (i > 0) paragraphs.push('');
      const html = escapeHtml(part).replaceAll('\u000b', '<br>');
      if (html) paragraphs[paragraphs.length - 1] += `<span style="${style}">${html}</span>`;
    });
  }
  return paragraphs.map((p) => `<p>${p || '<br>'}</p>`).join('');
}

export function TextEditing({
  book,
  view,
  item,
  z,
  notes = false,
}: {
  book: SlidesBook;
  view: SlidesView;
  item: TextItem | undefined;
  z: number;
  /** The notes pane's (SLIDES-EDIT-001): it edits the slide's notes, the slide's the rest. */
  notes?: boolean;
}) {
  const version = useDeckVersion(book);
  const edited = useView(view, (s) => s.editing);
  const editing = edited && edited.id.endsWith(':notes') === notes ? edited : undefined;
  const field = useRef<HTMLTextAreaElement>(null);
  const goal = useRef<number | undefined>(undefined);
  const [composing, setComposing] = useState(false);

  // The field has the keyboard while editing, unless the Find dialog has it to show a match.
  useLayoutEffect(() => {
    const active = deepActiveElement();
    if (editing && active !== field.current && !active?.closest('.sl-find'))
      field.current?.focus({ preventScroll: true });
  }, [editing]);

  // Undo, redo or another page may shorten the text under the caret.
  const length = editing ? plainText(book, editing.id).length : 0;
  useEffect(() => {
    if (!editing) return;
    if (editing.anchor > length || editing.focus > length)
      view.set({
        editing: {
          id: editing.id,
          anchor: Math.min(editing.anchor, length),
          focus: Math.min(editing.focus, length),
        },
      });
  }, [editing, length, view]);

  // Typing and IME through the field's input events.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const before = (e: InputEvent) => {
      const type = e.inputType;
      if (type === 'insertCompositionText') return;
      e.preventDefault();
      if (type === 'insertText' || type === 'insertReplacementText') {
        const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
        if (text) typeText(book, view, text);
      } else if (type === 'deleteContentBackward') deleteText(book, view, false);
      else if (type === 'deleteContentForward') deleteText(book, view, true);
      else if (type === 'deleteWordBackward') deleteText(book, view, false, 'word');
      else if (type === 'deleteWordForward') deleteText(book, view, true, 'word');
      else if (type === 'historyUndo') travel(book, view, true);
      else if (type === 'historyRedo') travel(book, view, false);
    };
    const start = () => setComposing(true);
    const end = (e: CompositionEvent) => {
      setComposing(false);
      el.value = '';
      if (e.data) typeText(book, view, e.data);
    };
    // Text that reached the field without a cancelable beforeinput (some input methods).
    const input = (e: Event) => {
      if ((e as InputEvent).isComposing || !el.value) return;
      const text = el.value;
      el.value = '';
      typeText(book, view, text);
    };
    el.addEventListener('beforeinput', before);
    el.addEventListener('input', input);
    el.addEventListener('compositionstart', start);
    el.addEventListener('compositionend', end);
    return () => {
      el.removeEventListener('beforeinput', before);
      el.removeEventListener('input', input);
      el.removeEventListener('compositionstart', start);
      el.removeEventListener('compositionend', end);
    };
  }, [book, view]);

  // The field stays in the page, hidden, so its listeners are there when editing starts.
  // (The same place in the tree as below, so it is the same element.)
  if (!editing)
    return (
      <>
        {null}
        <textarea ref={field} className="sl-text-field" hidden tabIndex={-1} />
      </>
    );
  const caret = item ? caretAt(item, editing.focus) : undefined;
  const m = item?.transform ?? [1, 0, 0, 1, 0, 0];
  const caretTop = caret ? apply(m, { x: caret.x, y: caret.top }) : { x: 0, y: 0 };
  const caretRun = item && caret ? runNear(item, caret.line, editing.focus) : undefined;

  const go = (motion: Motion, extend: boolean) => {
    const text = plainText(book, editing.id);
    const [from, to] = ordered(editing);
    let at: number;
    if (!extend && from !== to && (motion === 'left' || motion === 'right'))
      at = motion === 'left' ? from : to;
    else {
      const next = moved(text, item, editing.focus, motion, goal.current);
      at = next.at;
      goal.current = next.goal;
    }
    if (motion !== 'up' && motion !== 'down') goal.current = undefined;
    book.seal();
    view.set({
      editing: { id: editing.id, anchor: extend ? editing.anchor : at, focus: at },
    });
  };

  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!editing) return;
    if (e.nativeEvent.isComposing || composing) {
      e.stopPropagation();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const mac = navigator.platform.startsWith('Mac');
    const k = e.key;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // Undo and redo are the editor's, above.
    if (mod && (k.toLowerCase() === 'z' || k.toLowerCase() === 'y')) return;
    e.stopPropagation();
    if (cellKey(book, view, e, item)) {
      handled();
      return;
    }
    // Insert Link ⌘K and New Comment ⌘⇧M, as the right-click menu shows them.
    if (
      mod &&
      !e.shiftKey &&
      k.toLowerCase() === 'k' &&
      linksAreBuiltIn(book) &&
      !slideKeyBlocked(e, 'insert.link')
    ) {
      openLink(book, view);
      handled();
      return;
    }
    if (mod && e.shiftKey && e.code === 'KeyM' && !slideKeyBlocked(e, 'insert.new-comment')) {
      newComment(book, view);
      handled();
      return;
    }
    const word = mac ? e.altKey : e.ctrlKey;
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const left = k === 'ArrowLeft';
      if (mac && e.metaKey) go(left ? 'lineStart' : 'lineEnd', e.shiftKey);
      else if (word) go(left ? 'wordLeft' : 'wordRight', e.shiftKey);
      else go(left ? 'left' : 'right', e.shiftKey);
      handled();
    } else if (k === 'ArrowUp' || k === 'ArrowDown') {
      const up = k === 'ArrowUp';
      if (mod) go(up ? 'start' : 'end', e.shiftKey);
      else go(up ? 'up' : 'down', e.shiftKey);
      handled();
    } else if (k === 'Home' || k === 'End') {
      if (mod) go(k === 'Home' ? 'start' : 'end', e.shiftKey);
      else go(k === 'Home' ? 'lineStart' : 'lineEnd', e.shiftKey);
      handled();
    } else if (k === 'Backspace' || k === 'Delete') {
      const forward = k === 'Delete';
      deleteText(book, view, forward, word ? 'word' : mac && e.metaKey ? 'line' : 'cluster', item);
      handled();
    } else if (k === 'Enter') {
      typeText(book, view, e.shiftKey ? '\u000b' : '\n');
      handled();
    } else if (k === 'Tab') {
      const text = plainText(book, editing.id);
      const [from] = ordered(editing);
      const atStart = from === 0 || text[from - 1] === '\n';
      let level = 1;
      try {
        level = book.deck.textFormat(editing.id, from, from).paragraph.level ?? 1;
      } catch {
        // No text yet: level 1.
      }
      if (atStart || from !== editing.focus || e.shiftKey) {
        const next = Math.min(9, Math.max(1, level + (e.shiftKey ? -1 : 1)));
        if (next !== level) formatParagraphs(book, view, { level: next });
      } else typeText(book, view, '\t');
      handled();
    } else if (k === 'Escape') {
      // The keyboard goes back to the slide, with the object selected.
      // (From the notes, to the slide's.)
      (
        field.current?.closest<HTMLElement>('.sl-overlay') ??
        field.current?.closest('.sl-main')?.querySelector<HTMLElement>('.sl-overlay')
      )?.focus({ preventScroll: true });
      endEditing(book, view);
      handled();
    } else if (mod && !e.altKey && !slideKeyBlocked(e, textCommand(e))) {
      const lower = k.toLowerCase();
      const [from, to] = ordered(editing);
      let fmt;
      try {
        fmt = book.deck.textFormat(editing.id, from, to);
      } catch {
        fmt = undefined;
      }
      const pending = view.state.pending;
      const is = (name: 'bold' | 'italic') => pending?.[name] ?? fmt?.run[name] ?? false;
      if (lower === 'a') {
        view.set({ editing: { id: editing.id, anchor: 0, focus: length } });
        handled();
      } else if (lower === 'b') {
        formatText(book, view, { bold: !is('bold') });
        handled();
      } else if (lower === 'i') {
        formatText(book, view, { italic: !is('italic') });
        handled();
      } else if (lower === 'u') {
        const on = (pending?.underline ?? fmt?.run.underline ?? 'none') !== 'none';
        formatText(book, view, { underline: on ? 'none' : 'sng' });
        handled();
      } else if (['e', 'l', 'r', 'j'].includes(lower) && !e.shiftKey) {
        const align = { e: 'ctr', l: 'l', r: 'r', j: 'just' }[lower as 'e' | 'l' | 'r' | 'j'];
        formatParagraphs(book, view, { align });
        handled();
      } else if (e.shiftKey && (e.code === 'Minus' || e.code === 'Equal')) {
        // Subscript ⌘⇧-, Superscript ⌘⇧+: on, or off again.
        const now = pending?.baseline ?? fmt?.run.baseline ?? 0;
        const sub = e.code === 'Minus';
        const on = sub ? now < 0 : now > 0;
        formatText(book, view, { baseline: on ? 0 : sub ? -0.25 : 0.3 });
        handled();
      } else if (e.shiftKey && (e.code === 'Period' || e.code === 'Comma') && !notes) {
        const size = fmt?.run.size ?? 18;
        formatText(book, view, { size: stepSize(size, e.code === 'Period' ? 1 : -1) });
        handled();
      }
    }
  }

  function copy(e: ClipboardEvent<HTMLTextAreaElement>, cut: boolean) {
    if (!editing) return;
    const [from, to] = ordered(editing);
    if (from === to) return;
    e.preventDefault();
    const text = plainText(book, editing.id);
    const fields = fieldsOf(book, editing.id);
    const runs = withFields(clipRuns(item, text, from, to), from, fields);
    e.clipboardData.setData('text/plain', shownText(selectedText(book, editing), from, fields));
    e.clipboardData.setData(
      'text/html',
      clipHtml(runs.map((r) => (r.field ? { text: r.field.shown, set: r.set } : r))),
    );
    e.clipboardData.setData(CLIP_TYPE, JSON.stringify(runs));
    if (cut) deleteText(book, view, false);
  }

  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!editing) return;
    e.preventDefault();
    const own = e.clipboardData.getData(CLIP_TYPE);
    if (own) {
      let runs: ClipRun[] = [];
      try {
        runs = JSON.parse(own) as ClipRun[];
      } catch {
        runs = [];
      }
      const [from, to] = ordered(editing);
      const ops: Op[] = from === to ? [] : [{ type: 'deleteText', target: editing.id, from, to }];
      let at = from;
      for (const r of runs) {
        if (r.field) {
          // A copied field goes in as the same field (SLIDES-TEXT-009).
          const { field: kind, link } = r.field;
          ops.push({
            type: 'insertField',
            target: editing.id,
            at,
            field: kind,
            ...(link && { link }),
            properties: r.set,
          });
          at += 1;
          continue;
        }
        const text = r.text.replaceAll(FIELD, '');
        if (!text) continue;
        ops.push({ type: 'insertText', target: editing.id, at, text, properties: r.set });
        at += text.length;
      }
      book.seal();
      if (run(book, ops)) {
        try {
          const fit = book.deck.fitText(editing.id, measureForFit);
          if (fit.length) book.apply(fit);
        } catch {
          // No AutoFit.
        }
        view.set({ editing: { id: editing.id, anchor: at, focus: at } });
      }
      return;
    }
    // From another app: in the text's formatting, with Paste Options for HTML.
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (html) pasteIntoText(book, view, html, text);
    else if (text) {
      book.seal();
      typeText(book, view, text, { key: undefined });
    }
  }

  const [from, to] = ordered(editing);
  const rects = item ? selectionRects(item, from, to) : [];
  const size = caretRun ? caretRun.font.size * z : 16;
  return (
    <>
      <svg className="sl-text-layer" aria-hidden="true">
        <g transform={`scale(${z}) matrix(${m.join(' ')})`}>
          {rects.map((r, i) => (
            <rect
              key={i}
              className="sl-text-selection"
              x={r.x}
              y={r.y}
              width={r.width}
              height={r.height}
            />
          ))}
          {caret && from === to && !composing && (
            <line
              // A new caret shows steadily for a moment, then blinks.
              key={`${editing.focus}:${version}`}
              className="sl-caret"
              x1={caret.x}
              y1={caret.top}
              x2={caret.x}
              y2={caret.bottom}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
      </svg>
      <textarea
        ref={field}
        className="sl-text-field"
        data-composing={composing || undefined}
        aria-label="Text"
        autoCapitalize="off"
        spellCheck
        style={{
          left: caretTop.x * z,
          top: caretTop.y * z,
          font: caretRun ? cssFont({ ...caretRun.font, size }) : undefined,
          color: caretRun?.fill?.type === 'solid' ? caretRun.fill.color : undefined,
        }}
        onKeyDown={key}
        onCopy={(e) => copy(e, false)}
        onCut={(e) => copy(e, true)}
        onPaste={paste}
        onBlur={() => book.seal()}
      />
    </>
  );
}

/** The run at or before an offset on a line: the font the caret and composition take. */
function runNear(item: TextItem, line: number, at: number): GlyphRun | undefined {
  const runs = item.lines[line]?.runs ?? [];
  return (
    runs.find((r) => r.from < at && at <= r.to) ??
    runs.find((r) => r.from >= at) ??
    runs.at(-1) ??
    item.lines[lineOf(item, at) - 1]?.runs.at(-1)
  );
}

/** The command a ⌘ key does in a slide's text, by its key (`shortcuts.ts`). */
function textCommand(e: { key: string; code: string; shiftKey: boolean }): string {
  const lower = e.key.toLowerCase();
  if (e.shiftKey) {
    const shifted: Record<string, string> = {
      Minus: 'home.subscript',
      Equal: 'home.superscript',
      Period: 'home.grow-font-size',
      Comma: 'home.shrink-font-size',
    };
    return shifted[e.code] ?? '';
  }
  const plain: Record<string, string> = {
    a: 'home.select-all',
    b: 'home.bold',
    i: 'home.italic',
    u: 'home.underline',
    e: 'home.center',
    l: 'home.align-left',
    r: 'home.align-right',
    j: 'home.justify',
  };
  return plain[lower] ?? '';
}
