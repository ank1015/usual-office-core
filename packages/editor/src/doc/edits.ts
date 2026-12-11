import { listDefinition } from './lists.ts';
// What each thing done in a document changes (DOCS-EDIT, DOCS-FONT, DOCS-PARA, DOCS-STYLE): the
// operations (spec/docs/engine.md), made into one change, and where the caret is after. Pure:
// the document as it is in, operations out; the editor applies them (`DocEditor.tsx`).

import { removeTable } from './table/blocks.ts';
import { cellCaret, deleteBand, tableSelection, selectedTable } from './table/commands.ts';
import { deleteAcrossCells, leadingTableInRange } from './table/deleteRange.ts';
import { readingOrder } from './table/grid.ts';
import type {
  DocStyle,
  MarkChanges,
  Marks,
  NumberingFormat,
  Op,
  Paragraph,
  ParagraphAlign,
  ParagraphChanges,
  ParagraphList,
  TextScript,
} from '@usual-office/core/docs';

import { clampDocSize, stepDocSize } from './fontSize.ts';
import type { Indent } from './ruler.ts';
import {
  caretAt,
  collapsed,
  type DocIndex,
  type DocSelection,
  lengthOf,
  marksAt,
  newParagraphId,
  nextCharacter,
  nextWord,
  type Place,
  previousCharacter,
  previousWord,
  runsIn,
  type ShownMarks,
  shownMarks,
  shownParagraph,
  styleOf,
  type Styles,
  textOf,
} from './model.ts';

/** A change: its operations, and the selection after it. */
export type Edit = { ops: Op[]; selection: DocSelection };

/** The space Add Space Before (and After) Paragraph gives, in points. */
export const ADDED_SPACE = 12;
/** Increase Indent and Decrease Indent's step, outside a list: half an inch. */
export const INDENT_STEP = 36;
/** A list's deepest level. */
export const MAX_LEVEL = 8;

const SETTINGS = [
  'numbering',
  'tabStops',
  'bidi',
  'keepNext',
  'keepLines',
  'widowControl',
  'contextualSpacing',
  'lineRule',
  'shading',
  'borders',
  'align',
  'indentLeft',
  'indentRight',
  'indentFirst',
  'spaceBefore',
  'spaceAfter',
  'lineSpacing',
  'list',
  'mark',
] as const;

/** What a paragraph sets, each a value or `null`: to make another set the same. */
export function settingsOf(paragraph: Paragraph): ParagraphChanges {
  const changes: Record<string, unknown> = {};
  for (const key of SETTINGS) changes[key] = paragraph[key] ?? null;
  return changes as ParagraphChanges;
}

/**
 * Takes the text from `start` to `end` out: what is left of their paragraphs is joined. Where
 * the first paragraph is taken out whole, what is left is the last one's text and so has its
 * style and settings, as in Word (selecting everything and typing keeps the last paragraph's).
 */
export function deleteRange(index: DocIndex, start: Place, end: Place): Op[] {
  if (start.paragraph === end.paragraph) {
    return start.at < end.at
      ? [{ type: 'deleteText', paragraph: start.paragraph, from: start.at, to: end.at }]
      : [];
  }
  const across = deleteAcrossCells(index, start, end);
  if (across) return across;
  const first = index.paragraph(start.paragraph);
  if (first === undefined) return [];
  const ops: Op[] = [];
  if (end.at > 0) {
    ops.push({ type: 'deleteText', paragraph: end.paragraph, from: 0, to: end.at });
  }
  const length = lengthOf(first);
  if (start.at < length) {
    ops.push({ type: 'deleteText', paragraph: first.id, from: start.at, to: length });
  }
  const cell = index.cells.get(start.paragraph);
  const list =
    cell?.position.cell.paragraphs ??
    (index.container === undefined ? index.doc.blocks : index.paragraphs);
  const middle = list
    .slice(
      list.findIndex((p) => p.id === start.paragraph) + 1,
      list.findIndex((p) => p.id === end.paragraph),
    )
    .map((p) => p.id);
  if (middle.length > 0) ops.push({ type: 'removeParagraphs', paragraphs: middle });
  ops.push({ type: 'joinParagraphs', paragraph: first.id });
  const last = index.paragraph(end.paragraph);
  if (start.at === 0 && last !== undefined) {
    const settings = settingsOf(last);
    if (
      last.style !== first.style ||
      JSON.stringify(settingsOf(first)) !== JSON.stringify(settings)
    ) {
      ops.push({ type: 'setParagraph', paragraph: first.id, style: last.style, settings });
    }
  }
  return ops;
}

/** Replacing a rectangular cell selection starts in its upper left cell. */
export function replacementStart(index: DocIndex, start: Place, end: Place): Place {
  if (leadingTableInRange(index, start, end)) return { paragraph: end.paragraph, at: 0 };
  const paragraph = index.cellRange(start, end)?.[0]?.cell.paragraphs[0];
  return paragraph ? { paragraph: paragraph.id, at: 0 } : start;
}

/** Takes the selection out; nothing when there is none. */
export function deleteSelection(index: DocIndex, selection: DocSelection): Edit | undefined {
  if (collapsed(selection)) return undefined;
  const { start, end } = index.ordered(selection);
  return {
    ops: deleteRange(index, start, end),
    selection: caretAt(replacementStart(index, start, end)),
  };
}

/**
 * Typing (DOCS-EDIT-001): `text` at the caret, in place of the selection, with `marks` when
 * they are chosen for it (every mark the text has), else those of the text before it.
 */
export function typeText(
  index: DocIndex,
  selection: DocSelection,
  text: string,
  marks?: Marks | undefined,
): Edit | undefined {
  const clean = text.replace(/[\r\n]+/g, ' ');
  if (clean === '') return deleteSelection(index, selection);
  const { start, end } = index.ordered(selection);
  const ops = deleteRange(index, start, end);
  const into = replacementStart(index, start, end);
  const intoParagraph = index.paragraph(into.paragraph);
  const cellFormat = index.cells.get(into.paragraph)?.position.cell.textFormat;
  if (cellFormat && intoParagraph && !lengthOf(intoParagraph)) marks = { ...cellFormat, ...marks };
  ops.push({
    type: 'insertText',
    paragraph: into.paragraph,
    at: into.at,
    text: clean,
    ...(marks === undefined ? {} : { marks }),
  });
  return { ops, selection: caretAt({ paragraph: into.paragraph, at: into.at + clean.length }) };
}

/** What a list paragraph is after Enter, Backspace or Tab: its list taken out. */
const outOfList = (paragraph: string): Op => ({
  type: 'setParagraph',
  paragraph,
  settings: { list: null, numbering: null },
});

/**
 * Enter (DOCS-EDIT-003): the paragraph ends at the caret, its text after it in a new one; in
 * an empty list paragraph, it is taken out of the list (DOCS-PARA-001).
 */
export function enter(
  index: DocIndex,
  documentId: string,
  selection: DocSelection,
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (paragraph === undefined) return undefined;
  const firstBlock = index.doc.blocks[0];
  if (
    collapsed(selection) &&
    start.at === 0 &&
    firstBlock?.kind === 'table' &&
    firstBlock.rows[0]?.cells[0]?.paragraphs[0]?.id === paragraph.id
  ) {
    const id = newParagraphId(index);
    return {
      ops: [{ type: 'insertParagraphs', paragraphs: [{ id, style: 'Normal' }] }],
      selection: caretAt({ paragraph: id, at: 0 }),
    };
  }
  if (collapsed(selection) && paragraph.list !== undefined && lengthOf(paragraph) === 0) {
    return { ops: [outOfList(paragraph.id)], selection };
  }
  const id = newParagraphId(index);
  const ops = deleteRange(index, start, end);
  const into = replacementStart(index, start, end);
  ops.push(...splitParagraphOps(index.paragraph(into.paragraph) ?? paragraph, into.at, id));
  return { ops, selection: caretAt({ paragraph: id, at: 0 }) };
}

/** A text split keeps the existing break on its original paragraph. */
export function splitParagraphOps(
  paragraph: Paragraph,
  at: number,
  id: string,
  breakBefore?: 'page' | 'column',
): Op[] {
  const ops: Op[] = [{ type: 'splitParagraph', paragraph: paragraph.id, at, id }];
  if (breakBefore || paragraph.pageBreakBefore || paragraph.columnBreakBefore) {
    ops.push({
      type: 'setParagraph',
      paragraph: id,
      settings: {
        ...((breakBefore === 'page' || paragraph.pageBreakBefore) && {
          pageBreakBefore: breakBefore === 'page' ? true : null,
        }),
        ...((breakBefore === 'column' || paragraph.columnBreakBefore) && {
          columnBreakBefore: breakBefore === 'column' ? true : null,
        }),
      },
    });
  }
  return ops;
}

/**
 * Backspace (DOCS-EDIT-003): the character before the caret, or the word with `word`; at a
 * paragraph's start, out of its list if it is in one (DOCS-PARA-001), else joined onto the one
 * before.
 */
export function backspace(
  index: DocIndex,
  documentId: string,
  selection: DocSelection,
  word = false,
): Edit | undefined {
  const table = selectedTable(index, selection);
  if (table) return removeTable(index, table);
  const band = tableSelection(index, selection);
  if (band && (selection.cells || band.first !== band.last)) {
    if (band.bounds.left === 0 && band.bounds.right === band.grid.table.columns.length)
      return deleteBand('Rows')(index, selection, documentId);
    if (band.bounds.top === 0 && band.bounds.bottom === band.grid.table.rows.length)
      return deleteBand('Columns')(index, selection, documentId);
  }
  const removed = deleteSelection(index, selection);
  if (removed !== undefined) return removed;
  const { focus } = selection;
  const paragraph = index.paragraph(focus.paragraph);
  if (paragraph === undefined) return undefined;
  if (focus.at > 0) {
    const text = textOf(paragraph);
    const from = word ? previousWord(text, focus.at) : previousCharacter(text, focus.at);
    return {
      ops: [{ type: 'deleteText', paragraph: paragraph.id, from, to: focus.at }],
      selection: caretAt({ paragraph: paragraph.id, at: from }),
    };
  }
  if (paragraph.list !== undefined) return { ops: [outOfList(paragraph.id)], selection };
  const toc = adjacentObject(index, paragraph.id, -1);
  if (toc) return { ops: [{ type: 'removeParagraphs', paragraphs: [toc.id] }], selection };
  const before = index.paragraphs[index.indexOf(paragraph.id) - 1];
  if (
    before === undefined ||
    index.cells.get(before.id)?.position !== index.cells.get(paragraph.id)?.position
  )
    return undefined;
  return {
    ops: [{ type: 'joinParagraphs', paragraph: before.id }],
    selection: caretAt({ paragraph: before.id, at: lengthOf(before) }),
  };
}

/**
 * Delete (DOCS-EDIT-003): the character after the caret, or the word with `word`; at a
 * paragraph's end, the next one joined onto it.
 */
export function deleteForward(
  index: DocIndex,
  selection: DocSelection,
  word = false,
  trailingSpaces = true,
): Edit | undefined {
  const range = tableSelection(index, selection);
  if (
    range &&
    (selection.cells || range.first !== range.last) &&
    index.cells.get(selection.anchor.paragraph)?.grid === range.grid
  ) {
    const ids = new Set(range.cells.map((p) => p.cell.id));
    const table = range.grid.table;
    const rows = table.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => {
        const first = cell.paragraphs[0];
        if (!ids.has(cell.id) || !first) return cell;
        const { tablesBefore: _tables, ...rest } = cell;
        const { runs: _runs, ...p } = first;
        return { ...rest, paragraphs: [p] };
      }),
    }));
    return {
      ops: [{ type: 'restoreDocTable', table: { ...table, rows } }],
      selection: cellCaret(range.cells[0]?.cell),
    };
  }
  const removed = deleteSelection(index, selection);
  if (removed !== undefined) return removed;
  const { focus } = selection;
  const paragraph = index.paragraph(focus.paragraph);
  if (paragraph === undefined) return undefined;
  const text = textOf(paragraph);
  if (focus.at < text.length) {
    const to = word ? nextWord(text, focus.at, trailingSpaces) : nextCharacter(text, focus.at);
    return {
      ops: [{ type: 'deleteText', paragraph: paragraph.id, from: focus.at, to }],
      selection,
    };
  }
  const firstTable = index.doc.blocks[1];
  if (!text && index.doc.blocks[0]?.id === paragraph.id && firstTable?.kind === 'table')
    return {
      ops: [{ type: 'removeParagraphs', paragraphs: [paragraph.id] }],
      selection: cellCaret(firstTable.rows[0]?.cells[0]),
    };
  const toc = adjacentObject(index, paragraph.id, 1);
  if (toc) return { ops: [{ type: 'removeParagraphs', paragraphs: [toc.id] }], selection };
  const next = index.paragraphs[index.indexOf(paragraph.id) + 1];
  if (!next || index.cells.get(next.id)?.position !== index.cells.get(paragraph.id)?.position)
    return undefined;
  return { ops: [{ type: 'joinParagraphs', paragraph: paragraph.id }], selection };
}

function adjacentObject(index: DocIndex, paragraph: string, direction: number) {
  if (index.container !== undefined) return undefined;
  const blocks = index.doc.blocks;
  const at = blocks.findIndex((block) => block.id === paragraph);
  const next = at < 0 ? undefined : blocks[at + direction];
  return next?.kind === 'toc' ? next : undefined;
}

/**
 * List autoformat (DOCS-PARA-001): after a space typed at the caret, `*` or `-` and the space
 * at the start of a paragraph not in a list make it a bulleted list, `1.` a numbered one, the
 * characters taken out. A change of its own, after the typing: undone, the characters are back.
 */
export function autoList(index: DocIndex, caret: Place): Edit | undefined {
  const paragraph = index.paragraph(caret.paragraph);
  if (paragraph === undefined || paragraph.list !== undefined) return undefined;
  const typed = textOf(paragraph).slice(0, caret.at);
  const match = /^(\d{1,5}|[aAiI])([.)]) $/.exec(typed);
  const token = match?.[1] ?? '';
  const start = /^\d/.test(token) ? Number(token) : 1;
  if (start > 32767) return undefined;
  const format = match ? ((token.replace(/\d+/, '1') + match[2]) as NumberingFormat) : undefined;
  const list: ParagraphList | undefined =
    typed === '* ' || typed === '- '
      ? { kind: 'bullet', level: 0 }
      : format
        ? { kind: 'number', level: 0, ...(format !== '1.' && { format }) }
        : undefined;
  if (!list) return undefined;
  const numbering =
    start === 1 ? undefined : listDefinition(crypto.randomUUID(), 'alternating', list, start);
  return {
    ops: [
      { type: 'deleteText', paragraph: paragraph.id, from: 0, to: caret.at },
      {
        type: 'setParagraph',
        paragraph: paragraph.id,
        settings: { list, ...(numbering && { numbering }) },
      },
    ],
    selection: caretAt({ paragraph: paragraph.id, at: 0 }),
  };
}

/** A mark's change: `null` (the style's) where the style gives the value, else the value. */
function markChange<K extends keyof ShownMarks>(
  style: DocStyle,
  mark: K,
  value: ShownMarks[K],
  marks?: Marks,
): Exclude<MarkChanges[K], undefined> {
  const defaults = {
    ...(marks?.link && { link: marks.link }),
    ...(marks?.characterStyle && { characterStyle: marks.characterStyle }),
  };
  return (shownMarks(style, defaults)[mark] === value ? null : value) as Exclude<
    MarkChanges[K],
    undefined
  >;
}

/** Sets marks on each piece of the selected text, each paragraph's by its style. */
/** Paragraph marks are included when a selection crosses their break or explicitly selects it. */
export function includesParagraphMark(
  index: DocIndex,
  selection: DocSelection,
  paragraph: Paragraph,
): boolean {
  const { end } = index.ordered(selection);
  return (
    paragraph.id !== end.paragraph || selection.throughMark === true || selection.cells === true
  );
}

function paragraphMarkOp(paragraph: Paragraph, changes: MarkChanges): Op | undefined {
  const before = paragraph.mark ?? {};
  const after = withPending(before, changes);
  if (JSON.stringify(before) === JSON.stringify(after)) return undefined;
  return {
    type: 'setParagraph',
    paragraph: paragraph.id,
    settings: { mark: Object.keys(after).length ? after : null },
  };
}

function formatPieces(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  changes: (
    style: DocStyle,
    marks: Marks,
    paragraph: Paragraph,
    isMark: boolean,
  ) => MarkChanges | undefined,
): Op[] {
  const ops: Op[] = [];
  for (const { paragraph, from, to } of index.pieces(selection)) {
    const style = styleOf(styles, paragraph);
    for (const run of runsIn(paragraph, from, to)) {
      const marks = changes(style, run.marks, paragraph, false);
      if (
        marks !== undefined &&
        Object.entries(marks).some(
          ([key, value]) =>
            value !== undefined && (value ?? undefined) !== run.marks[key as keyof Marks],
        )
      ) {
        ops.push({
          type: 'formatText',
          paragraph: paragraph.id,
          from: run.from,
          to: run.to,
          marks,
        });
      }
    }
  }
  for (const { paragraph } of index.pieces(selection)) {
    if (!includesParagraphMark(index, selection, paragraph)) continue;
    const marks = changes(styleOf(styles, paragraph), paragraph.mark ?? {}, paragraph, true);
    const op = marks && paragraphMarkOp(paragraph, marks);
    if (op) ops.push(op);
  }
  // Runs side by side changed the same are one operation, as small a change as it can be.
  return joinFormats(ops);
}

function joinFormats(ops: Op[]): Op[] {
  const joined: Op[] = [];
  for (const op of ops) {
    const last = joined.at(-1);
    if (
      op.type === 'formatText' &&
      last?.type === 'formatText' &&
      last.paragraph === op.paragraph &&
      last.to === op.from &&
      JSON.stringify(last.marks) === JSON.stringify(op.marks)
    ) {
      joined[joined.length - 1] = { ...last, to: op.to };
    } else {
      joined.push(op);
    }
  }
  return joined;
}

/** The marks the selection shows: each one's value where all of it has the same, else mixed. */
export type SelectionMarks = { [K in keyof ShownMarks]: ShownMarks[K] | undefined };

/**
 * What the Font group shows (DOCS-FONT-001): the marks all of the selected text has, or at a
 * caret, those typed text would take (`pending`, chosen for it, over them).
 */
export function selectionMarks(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
): SelectionMarks {
  if (collapsed(selection)) {
    const paragraph = index.paragraph(selection.focus.paragraph);
    if (paragraph === undefined)
      return shownMarks(styleOf(styles, { id: '', style: 'Normal' }), {});
    return shownMarks(
      styleOf(styles, paragraph),
      withPending(marksAt(paragraph, selection.focus.at), pending),
    );
  }
  let shown: SelectionMarks | undefined;
  for (const { paragraph, from, to } of index.pieces(selection)) {
    const style = styleOf(styles, paragraph);
    const runs = runsIn(paragraph, from, to);
    // An empty paragraph selected shows what it would type.
    const all =
      runs.length === 0 && from === to && lengthOf(paragraph) === 0 ? [{ marks: {} }] : runs;
    for (const run of all) {
      const marks = shownMarks(style, run.marks);
      if (shown === undefined) {
        shown = { ...marks };
        continue;
      }
      for (const key of Object.keys(marks) as (keyof ShownMarks)[]) {
        if (shown[key] !== marks[key]) (shown as Record<string, unknown>)[key] = undefined;
      }
    }
  }
  return shown ?? shownMarks(styleOf(styles, { id: '', style: 'Normal' }), {});
}

/** Marks with changes made to them: `null` takes a mark out. */
export function withPending(marks: Marks, pending: MarkChanges | undefined): Marks {
  if (pending === undefined) return marks;
  const next: Record<string, unknown> = { ...marks };
  for (const [key, value] of Object.entries(pending)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return next as Marks;
}

/**
 * A mark set by the Font group (DOCS-FONT-002) on the selected text; at a caret, nothing is
 * changed: `pending` is what typed text is to have.
 */
export type MarkEdit = { edit: Edit | undefined } | { pending: MarkChanges };

export function setMarks(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  changes: (style: DocStyle, marks: Marks) => MarkChanges | undefined,
): MarkEdit {
  if (collapsed(selection) && !selection.throughMark) {
    const paragraph = index.paragraph(selection.focus.paragraph);
    if (paragraph === undefined) return { edit: undefined };
    const style = styleOf(styles, paragraph);
    const marks = withPending(marksAt(paragraph, selection.focus.at), pending);
    const next = changes(style, marks);
    if (lengthOf(paragraph) === 0 && paragraph.list && next) {
      const op = paragraphMarkOp(paragraph, next);
      if (op) return { edit: { ops: [op], selection } };
    }
    return { pending: { ...pending, ...next } };
  }
  const ops = formatPieces(index, styles, selection, changes);
  return { edit: ops.length === 0 ? undefined : { ops, selection } };
}

/** Bold, Italic, Underline, Strikethrough: on, or off where all of the selection has it. */
export function toggleMark(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  mark: 'bold' | 'italic' | 'underline' | 'strike',
): MarkEdit {
  const on = selectionMarks(index, styles, selection, pending)[mark] !== true;
  return setMarks(index, styles, selection, pending, (style, marks) => ({
    [mark]: markChange(style, mark, on, marks),
  }));
}

/** Subscript and Superscript: on, or off where all of the selection has it. */
export function toggleScript(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  script: TextScript,
): MarkEdit {
  const on = selectionMarks(index, styles, selection, pending).script !== script;
  return setMarks(index, styles, selection, pending, () => ({ script: on ? script : null }));
}

/** Font, Font Size, Font Color (`null`: Automatic) and Text Highlight Color (`null`: none). */
export function setMark(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  mark: 'font' | 'size' | 'color' | 'highlight',
  value: string | number | null,
): MarkEdit {
  return setMarks(index, styles, selection, pending, (style, marks) => ({
    [mark]: value === null ? null : markChange(style, mark, value as never, marks),
  }));
}

/** Increase Font Size (1) and Decrease Font Size (-1): each run to its next size of the list. */
export function stepSize(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  direction: 1 | -1,
  singlePoint = false,
): MarkEdit {
  return setMarks(index, styles, selection, pending, (style, marks) => {
    const size = shownMarks(style, marks).size;
    const next = singlePoint ? clampDocSize(size + direction) : stepDocSize(size, direction);
    return { size: markChange(style, 'size', next) };
  });
}

export function setCharacterStyle(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
  key: string,
) {
  return setMarks(index, styles, selection, pending, () => ({ characterStyle: key }));
}

const NO_MARKS: MarkChanges = {
  characterStyle: null,
  bold: null,
  italic: null,
  underline: null,
  caps: null,
  smallCaps: null,
  underlineStyle: null,
  underlineColor: null,
  strike: null,
  script: null,
  font: null,
  size: null,
  color: null,
  highlight: null,
  link: null,
};

/** Reset direct character formatting while retaining links and paragraph settings. */
export function clearCharacterFormatting(
  index: DocIndex,
  styles: Styles,
  at: DocSelection,
  pending: MarkChanges | undefined,
): MarkEdit {
  const { link: _link, ...format } = NO_MARKS;
  return setMarks(index, styles, at, pending, () => format);
}

export type CopiedFormatting = {
  look: ShownMarks;
  paragraph?: {
    style: string;
    settings: ParagraphChanges;
  };
};

export function copyFormatting(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  pending: MarkChanges | undefined,
): CopiedFormatting | undefined {
  const { start } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  if (!paragraph) return undefined;
  const style = styleOf(styles, paragraph);
  const selected = index.pieces(selection)[0];
  const marks =
    !collapsed(selection) && selected
      ? (runsIn(paragraph, selected.from, selected.to)[0]?.marks ?? paragraph.mark ?? {})
      : withPending(marksAt(paragraph, start.at), pending);
  const look = shownMarks(style, marks);
  if (start.at !== 0 || !includesParagraphMark(index, selection, paragraph)) return { look };
  return {
    look,
    paragraph: {
      style: paragraph.style,
      settings: settingsOf(paragraph),
    },
  };
}

function appearanceChanges(style: DocStyle, look: ShownMarks, marks: Marks): MarkChanges {
  return {
    font: markChange(style, 'font', look.font),
    size: markChange(style, 'size', look.size),
    color: markChange(style, 'color', look.color, marks),
    bold: markChange(style, 'bold', look.bold),
    italic: markChange(style, 'italic', look.italic),
    underline: markChange(style, 'underline', look.underline, marks),
    caps: look.caps || null,
    smallCaps: look.smallCaps || null,
    underlineStyle: look.underlineStyle,
    underlineColor: look.underlineColor,
    strike: look.strike || null,
    script: look.script,
    highlight: look.highlight,
  };
}

export function paintFormatting(
  index: DocIndex,
  styles: Styles,
  at: DocSelection,
  pending: MarkChanges | undefined,
  copied: CopiedFormatting,
): MarkEdit {
  const para = copied.paragraph;
  const ops: Op[] = [];
  const restyled = new Set<string>();
  if (para) {
    for (const { paragraph, from } of index.pieces(at)) {
      if (from !== 0 || !includesParagraphMark(index, at, paragraph)) continue;
      ops.push({
        type: 'setParagraph',
        paragraph: paragraph.id,
        style: para.style,
        settings: para.settings,
      });
      restyled.add(paragraph.id);
    }
  }
  if (collapsed(at) && !at.throughMark) {
    return setMarks(index, styles, at, pending, (style, marks) =>
      appearanceChanges(style, copied.look, marks),
    );
  }
  ops.push(
    ...formatPieces(index, styles, at, (style, marks, paragraph, isMark) => {
      const destination =
        para && restyled.has(paragraph.id) ? (styles.get(para.style) ?? style) : style;
      if (isMark && restyled.has(paragraph.id)) return undefined;
      return appearanceChanges(destination, copied.look, marks);
    }),
  );
  return { edit: ops.length ? { ops, selection: at } : undefined };
}

/** The paragraphs' settings, all taken out but their list. */
const NO_SETTINGS: ParagraphChanges = {
  tabStops: null,
  bidi: null,
  keepNext: null,
  keepLines: null,
  widowControl: null,
  contextualSpacing: null,
  lineRule: null,
  shading: null,
  borders: null,
  align: null,
  indentLeft: null,
  indentRight: null,
  indentFirst: null,
  spaceBefore: null,
  spaceAfter: null,
  lineSpacing: null,
  mark: null,
};

/**
 * Clear All Formatting (DOCS-FONT-002): every mark of the selected text out, and its
 * paragraphs Normal. At a caret, its paragraph, and what is typed there has no marks.
 */
export function clearFormatting(
  index: DocIndex,
  selection: DocSelection,
): { edit: Edit | undefined; pending: MarkChanges | undefined } {
  const ops: Op[] = [];
  for (const { paragraph, from, to } of index.pieces(selection)) {
    if (from < to) {
      ops.push({ type: 'formatText', paragraph: paragraph.id, from, to, marks: NO_MARKS });
    }
    ops.push({
      type: 'setParagraph',
      paragraph: paragraph.id,
      style: 'Normal',
      settings: NO_SETTINGS,
    });
  }
  return {
    edit: { ops, selection },
    pending: collapsed(selection) ? NO_MARKS : undefined,
  };
}

/** A setting changed on each of the selected paragraphs, by what it is now. */
function setParagraphs(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  change: (paragraph: Paragraph, style: DocStyle) => ParagraphChanges | undefined,
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const ops: Op[] = [];
  for (const paragraph of index.between(start, end)) {
    const settings = change(paragraph, styleOf(styles, paragraph));
    if (settings !== undefined) {
      ops.push({ type: 'setParagraph', paragraph: paragraph.id, settings });
    }
  }
  return ops.length === 0 ? undefined : { ops, selection };
}

/** The paragraphs' settings as they show them: each one's where all have the same, else mixed. */
export type SelectionParagraphs = {
  align: ParagraphAlign | undefined;
  lineSpacing: number | undefined;
  spaceBefore: number | undefined;
  spaceAfter: number | undefined;
  style: string | undefined;
  /** `null` where none is in a list, mixed where some are. */
  list: ParagraphList | null | undefined;
};

export function selectionParagraphs(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
): SelectionParagraphs {
  const { start, end } = index.ordered(selection);
  let shown: SelectionParagraphs | undefined;
  for (const paragraph of index.between(start, end)) {
    const settings = shownParagraph(styleOf(styles, paragraph), paragraph);
    const one: SelectionParagraphs = {
      align: settings.align,
      lineSpacing: settings.lineSpacing,
      spaceBefore: settings.spaceBefore,
      spaceAfter: settings.spaceAfter,
      style: paragraph.style,
      list: settings.list ?? null,
    };
    if (shown === undefined) {
      shown = one;
      continue;
    }
    if (shown.align !== one.align) shown.align = undefined;
    if (shown.lineSpacing !== one.lineSpacing) shown.lineSpacing = undefined;
    if (shown.spaceBefore !== one.spaceBefore) shown.spaceBefore = undefined;
    if (shown.spaceAfter !== one.spaceAfter) shown.spaceAfter = undefined;
    if (shown.style !== one.style) shown.style = undefined;
    if (!sameKind(shown.list, one.list)) shown.list = undefined;
  }
  return (
    shown ?? {
      align: undefined,
      lineSpacing: undefined,
      spaceBefore: undefined,
      spaceAfter: undefined,
      style: undefined,
      list: undefined,
    }
  );
}

/** Lists of one kind with the same bullet or format (their levels may differ). */
function sameKind(a: ParagraphList | null | undefined, b: ParagraphList | null | undefined) {
  if (a === undefined || b === undefined) return false;
  if (a === null || b === null) return a === b;
  if (a.kind === 'bullet' && b.kind === 'bullet') return a.bullet === b.bullet;
  if (a.kind === 'number' && b.kind === 'number') return a.format === b.format;
  return false;
}

export function setAlign(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  align: ParagraphAlign,
): Edit | undefined {
  return setParagraphs(index, styles, selection, (_, style) => ({
    align: (style.align ?? 'left') === align ? null : align,
  }));
}

export function setLineSpacing(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  lines: number,
): Edit | undefined {
  return setParagraphs(index, styles, selection, (_, style) => ({
    lineRule: null,
    lineSpacing: style.lineSpacing === lines ? null : lines,
  }));
}

/** Add Space Before (or After) Paragraph, `ADDED_SPACE`, or Remove it. */
export function setSpace(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  where: 'spaceBefore' | 'spaceAfter',
  add: boolean,
): Edit | undefined {
  return setParagraphs(index, styles, selection, (_, style) => {
    const value = add ? ADDED_SPACE : 0;
    return { [where]: style[where] === value ? null : value };
  });
}

/** Set one measured value on the selected paragraphs, in points. */
export function setParagraphMeasure(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  name: Indent | 'spaceBefore' | 'spaceAfter',
  value: number,
): Edit | undefined {
  return setParagraphs(index, styles, selection, (paragraph, style) =>
    shownParagraph(style, paragraph)[name] === value ? undefined : { [name]: value },
  );
}

/**
 * Increase Indent (1) and Decrease Indent (-1), and Tab and Shift+Tab in a list
 * (DOCS-PARA-001, 002): a list paragraph a level in or out, another by half an inch.
 */
export function indent(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  direction: 1 | -1,
): Edit | undefined {
  return setParagraphs(index, styles, selection, (paragraph, style) => {
    const { list } = paragraph;
    if (list !== undefined) {
      const level = Math.min(MAX_LEVEL, Math.max(0, list.level + direction));
      if (level === list.level) return undefined;
      const definition = paragraph.numbering?.levels.find((l) => l.list.level === level);
      return definition
        ? {
            list: definition.list,
            indentLeft: null,
            indentFirst: null,
          }
        : { list: { ...list, level } };
    }
    const left = shownParagraph(style, paragraph).indentLeft;
    const steps = left / INDENT_STEP;
    const next = Math.max(
      0,
      (direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) * INDENT_STEP,
    );
    if (next === left) return undefined;
    return { indentLeft: next === (style.indentLeft ?? 0) ? null : next };
  });
}

/**
 * Bullets and Numbering (DOCS-PARA-001): the paragraphs a list of that kind (each keeping its
 * level), or out of it when all are one already; from the library, `null` (None) out of any.
 */
export function setList(
  index: DocIndex,
  styles: Styles,
  selection: DocSelection,
  kind: 'bullet' | 'number',
  choice: { toggle: true } | { bullet: string | null } | { format: NumberingFormat | null },
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const paragraphs = index.between(start, end);
  const all = paragraphs.every((p) => p.list?.kind === kind);
  return setParagraphs(index, styles, selection, (paragraph) => {
    const level = paragraph.list?.level ?? 0;
    let list: ParagraphList | null;
    if ('toggle' in choice) {
      list = all ? null : kind === 'bullet' ? { kind: 'bullet', level } : { kind: 'number', level };
      // A paragraph already in such a list keeps its bullet or format.
      if (!all && paragraph.list?.kind === kind) return undefined;
    } else if ('bullet' in choice) {
      list = choice.bullet === null ? null : { kind: 'bullet', level, bullet: choice.bullet };
    } else {
      list = choice.format === null ? null : { kind: 'number', level, format: choice.format };
    }
    if (list === null && paragraph.list === undefined) return undefined;
    return { list, numbering: null };
  });
}

/** A style for the selected paragraphs (DOCS-STYLE-001). */
export function setStyle(
  index: DocIndex,
  selection: DocSelection,
  style: string,
): Edit | undefined {
  const { start, end } = index.ordered(selection);
  const ops: Op[] = index
    .between(start, end)
    .filter((p) => p.style !== style)
    .map((p) => ({ type: 'setParagraph', paragraph: p.id, style }));
  return ops.length === 0 ? undefined : { ops, selection };
}

/**
 * The selection after undo or redo (DOCS-EDIT-005): where the last of `ops` changed the
 * document, `before` it was changed and `after`; text formatted again is selected.
 */
export function selectionAfter(
  before: DocIndex,
  after: DocIndex,
  ops: readonly Op[],
  current: DocSelection,
): DocSelection | undefined {
  for (const op of ops.toReversed()) {
    const selection = selectionOf(before, after, op, current);
    if (selection !== undefined) {
      return { anchor: after.clamp(selection.anchor), focus: after.clamp(selection.focus) };
    }
  }
  if (!after.has(current.anchor.paragraph) || !after.has(current.focus.paragraph))
    return {
      anchor: after.clamp(current.anchor, before),
      focus: after.clamp(current.focus, before),
    };
  return undefined;
}

function selectionOf(
  before: DocIndex,
  after: DocIndex,
  op: Op,
  current: DocSelection,
): DocSelection | undefined {
  switch (op.type) {
    case 'insertText':
      return caretAt({ paragraph: op.paragraph, at: op.at + op.text.length });
    case 'deleteText':
      return caretAt({ paragraph: op.paragraph, at: op.from });
    case 'formatText':
      return {
        anchor: { paragraph: op.paragraph, at: op.from },
        focus: { paragraph: op.paragraph, at: op.to },
      };
    case 'splitParagraph':
      return caretAt({ paragraph: op.id, at: 0 });
    case 'joinParagraphs': {
      // Where the paragraph joined on starts in it.
      const joined = before.paragraph(op.paragraph);
      return caretAt({ paragraph: op.paragraph, at: joined === undefined ? 0 : lengthOf(joined) });
    }
    case 'setParagraph':
      if (
        (op.settings?.pageBreakBefore !== undefined ||
          op.settings?.columnBreakBefore !== undefined) &&
        !before.has(op.paragraph)
      ) {
        // The split immediately before this set the new page's caret.
        return undefined;
      }
      return after.has(current.focus.paragraph) && after.has(current.anchor.paragraph)
        ? current
        : caretAt({ paragraph: op.paragraph, at: 0 });
    case 'insertTable': {
      const p = op.table.rows[0]?.cells[0]?.paragraphs[0];
      return p && caretAt({ paragraph: p.id, at: 0 });
    }
    case 'insertParagraphs': {
      const paragraphs = readingOrder(op.paragraphs);
      const last = paragraphs.at(-1);
      return last === undefined ? undefined : caretAt({ paragraph: last.id, at: lengthOf(last) });
    }
    case 'setDoc': {
      const paragraphs = readingOrder('blocks' in op ? op.blocks : op.paragraphs);
      const last = paragraphs.at(-1);
      return last === undefined ? undefined : caretAt({ paragraph: last.id, at: lengthOf(last) });
    }
    default:
      return undefined;
  }
}
