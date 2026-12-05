// The scripts' review view and the ordinary text edits the engine can suggest.

import {
  type CommentThread,
  type Doc,
  type DocBlock,
  type Op,
  type Paragraph,
  type ParagraphChanges,
  type Suggestion,
  Workbook,
} from '@usual-office/core';

import { marksOf, SETTINGS, textEdits, textOf } from './docs.ts';
import { fail } from './fail.ts';

function* paragraphLists(doc: Doc): Generator<Paragraph[]> {
  const blocks = doc.blocks;
  for (const block of blocks) {
    if (block.kind === 'paragraph') yield [block];
    if (block.kind === 'table')
      for (const row of block.rows) for (const cell of row.cells) yield cell.paragraphs;
  }
  yield doc.header ?? [];
  yield doc.footer ?? [];
  for (const note of doc.notes ?? []) yield note.paragraphs;
}

export function acceptedDoc(sheet: string, doc: Doc): Doc {
  for (const paragraphs of paragraphLists(doc)) {
    if (
      paragraphs.some(
        (p) =>
          p.inserted !== undefined ||
          p.joined !== undefined ||
          p.runs?.some((r) => r.inserted !== undefined || r.deleted !== undefined),
      )
    ) {
      const { blocks, page, header, footer, notes } = doc;
      using preview = Workbook.fromDoc(sheet, 'Review', {
        blocks,
        page,
        ...(header === undefined ? {} : { header }),
        ...(footer === undefined ? {} : { footer }),
        ...(notes === undefined ? {} : { notes }),
      });
      preview.apply({ type: 'acceptSuggestions', sheet });
      return preview.doc(sheet);
    }
  }
  return doc;
}

export function suggestionsOf(doc: Doc) {
  const spans: {
    id: string;
    kind: 'insert' | 'delete';
    text: string;
    author: string;
    paragraph: string;
    from: number;
    to: number;
  }[] = [];
  for (const paragraphs of paragraphLists(doc)) {
    for (const p of paragraphs) {
      const add = (
        mark: Suggestion | undefined,
        kind: 'insert' | 'delete',
        text: string,
        from: number,
        to: number,
      ) => {
        if (mark === undefined) return;
        spans.push({ id: mark.id, kind, text, author: mark.author, paragraph: p.id, from, to });
      };
      let at = 0;
      add(p.inserted, 'insert', '\n', at, at);
      for (const run of p.runs ?? []) {
        const end = at + run.text.length;
        add(run.inserted, 'insert', run.text, at, end);
        add(run.deleted, 'delete', run.text, at, end);
        at = end;
      }
      add(p.joined, 'delete', '\n', at, at);
    }
  }
  return spans;
}

export function commentAt(doc: Doc, thread: CommentThread) {
  const { from, to } = thread;
  if (from === undefined || to === undefined) fail('The comment has no text range.');
  const deleted = thread.deleted ?? false;
  const quoted: string[] = [];
  if (!deleted) {
    let quoting = false;
    quote: for (const paragraphs of paragraphLists(doc)) {
      for (const p of paragraphs) {
        if (p.id === from.paragraph) quoting = true;
        if (!quoting) continue;
        quoted.push(
          textOf(p).slice(
            p.id === from.paragraph ? from.at : 0,
            p.id === to.paragraph ? to.at : undefined,
          ),
        );
        if (p.id === to.paragraph) break quote;
      }
    }
  }
  return { from, to, text: quoted.join('\n'), deleted };
}

function visibleParagraph(p: Paragraph): Paragraph {
  return { ...p, runs: (p.runs ?? []).filter((r) => r.deleted === undefined) };
}

/** Lift a diff of the visible text over the deleted runs that stay in the engine. */
export function visibleTextEdits(
  sheet: string,
  p: Paragraph,
  text: string,
  runs?: Paragraph['runs'],
): Op[] {
  const ops = textEdits(sheet, visibleParagraph(p), text, runs);
  if (!p.runs?.some((r) => r.deleted)) return ops;

  let physical = 0;
  const positions: number[] = [];
  for (const run of p.runs) {
    const end = physical + run.text.length;
    if (run.deleted === undefined) {
      for (let at = physical; at < end; at++) positions.push(at);
    }
    physical = end;
  }
  const position = (i: number) => positions[i] ?? fail('A document edit moved outside its text.');
  const lifted: Op[] = [];
  for (const op of ops) {
    if (op.type === 'insertText') {
      const at = positions[op.at] ?? (positions.at(-1) ?? -1) + 1;
      lifted.push({ ...op, at });
      for (let i = op.at; i < positions.length; i++) positions[i] = position(i) + op.text.length;
      // Shift first, so successive insertions can still use the indices of the visible text.
      const oldLength = positions.length;
      positions.length += op.text.length;
      positions.copyWithin(op.at + op.text.length, op.at, oldLength);
      for (let i = 0; i < op.text.length; i++) positions[op.at + i] = at + i;
    } else if (op.type === 'deleteText' || op.type === 'formatText') {
      let end = op.to;
      while (end > op.from) {
        let start = end - 1;
        while (start > op.from && position(start - 1) + 1 === position(start)) start--;
        const from = position(start);
        const to = position(end - 1) + 1;
        lifted.push({ ...op, from, to });
        if (op.type === 'deleteText') {
          positions.splice(start, end - start);
          for (let i = start; i < positions.length; i++) positions[i] = position(i) - (to - from);
        }
        end = start;
      }
    }
  }
  return lifted;
}

function reviewStructure(): never {
  return fail(
    'Suggesting supports text and paragraph breaks. This write changes a document structure that cannot be suggested.',
  );
}

/** Splitting inherits paragraph settings. A Markdown paragraph or explicit style sets its own. */
function paragraphSettings(p: Paragraph): ParagraphChanges {
  const settings: ParagraphChanges = {
    pageBreakBefore: p.pageBreakBefore ?? null,
    columnBreakBefore: p.columnBreakBefore ?? null,
  };
  for (const key of SETTINGS) Object.assign(settings, { [key]: p[key] ?? null });
  return settings;
}

export function typeParagraph(sheet: string, id: string, p: Paragraph): Op[] {
  const ops: Op[] = [
    { type: 'setParagraph', sheet, paragraph: id, style: p.style, settings: paragraphSettings(p) },
  ];
  let at = 0;
  for (const run of p.runs ?? []) {
    if (run.object?.kind === 'note') reviewStructure();
    const marks = { ...marksOf(run), ...(run.object === undefined ? {} : { object: run.object }) };
    ops.push({ type: 'insertText', sheet, paragraph: id, at, text: run.text, marks });
    at += run.text.length;
  }
  return ops;
}

function isParagraph(p: Paragraph | DocBlock | undefined): p is Paragraph {
  return p !== undefined && (!('kind' in p) || p.kind === 'paragraph');
}

function canSuggestTogether(op: Op): boolean {
  switch (op.type) {
    case 'insertText':
    case 'deleteText':
    case 'formatText':
    case 'splitParagraph':
    case 'joinParagraphs':
    case 'setParagraph':
      return true;
    default:
      return false;
  }
}

/** Lower paragraph insertion and removal to typing, splitting and joining. */
export function suggestDocumentEdits(
  book: Workbook,
  sheet: string,
  ops: Op[],
  mark: Suggestion,
  newId: () => string,
): { ops: Op[]; ids?: Map<string, string> } {
  if (ops.every(canSuggestTogether)) return { ops: book.suggestEdits(sheet, ops, mark) };

  // A later insertion or removal needs the paragraph positions after the earlier edits.
  using draft = Workbook.fromJson(book.toJson());
  const edits: Op[] = [];
  const ids = new Map<string, string>();
  const pending: Op[] = [];
  const emit = (ordinary: Op[]) => {
    if (ordinary.length === 0) return;
    const suggested = draft.suggestEdits(sheet, ordinary, mark);
    for (const edit of suggested) draft.apply(edit);
    edits.push(...suggested);
  };
  for (const op of ops) {
    if (canSuggestTogether(op)) {
      pending.push(
        'paragraph' in op ? { ...op, paragraph: ids.get(op.paragraph) ?? op.paragraph } : op,
      );
      continue;
    }
    emit(pending.splice(0));
    const doc = draft.doc(sheet);
    if (op.type === 'insertParagraphs') {
      const paragraphs = op.paragraphs.filter(isParagraph);
      if (paragraphs.length !== op.paragraphs.length) reviewStructure();
      const container =
        op.in ?? (op.after && typeof op.after === 'object' ? op.after.in : undefined);
      if (container !== undefined && container !== 'header' && container !== 'footer')
        reviewStructure();
      const anchor = typeof op.after === 'string' ? (ids.get(op.after) ?? op.after) : undefined;
      const nested =
        anchor === undefined || doc.blocks.some((p) => p.id === anchor)
          ? undefined
          : [...paragraphLists(doc)].find((list) => list.some((p) => p.id === anchor));
      const blocks = container === undefined ? (nested ?? doc.blocks) : (doc[container] ?? []);
      const found = anchor === undefined ? -1 : blocks.findIndex((p) => p.id === anchor);
      if (anchor !== undefined && found === -1) reviewStructure();
      const left = blocks[found];
      const right = blocks[found + 1];
      const ordinary: Op[] = [];
      let previous = isParagraph(left) ? left : undefined;
      for (const [i, p] of paragraphs.entries()) {
        if (previous !== undefined) {
          ordinary.push({
            type: 'splitParagraph',
            sheet,
            paragraph: previous.id,
            at: textOf(previous).length,
            id: p.id,
          });
          ordinary.push(...typeParagraph(sheet, p.id, p));
          previous = p;
        } else {
          // A break before the first paragraph is represented by splitting it at the start.
          if (i !== 0 || !isParagraph(right)) reviewStructure();
          const suffix = newId();
          ordinary.push(
            { type: 'splitParagraph', sheet, paragraph: right.id, at: 0, id: suffix },
            {
              type: 'setParagraph',
              sheet,
              paragraph: suffix,
              style: right.style,
              settings: paragraphSettings(right),
            },
            ...typeParagraph(sheet, right.id, p),
          );
          ids.set(right.id, suffix);
          ids.set(p.id, right.id);
          previous = { ...p, id: right.id };
        }
      }
      emit(ordinary);
    } else if (op.type === 'removeParagraphs') {
      const remove = new Set(op.paragraphs.map((id) => ids.get(id) ?? id));
      const ordinary: Op[] = [];
      const groups: (Paragraph | undefined)[][] = [
        doc.blocks.map((b) => (b.kind === 'paragraph' ? b : undefined)),
        ...paragraphLists({ ...doc, blocks: doc.blocks.filter((b) => b.kind !== 'paragraph') }),
      ];
      for (const group of groups) {
        for (let i = group.length - 1; i >= 0; i--) {
          const p = group[i];
          if (p === undefined || !remove.delete(p.id)) continue;
          const length = textOf(p).length;
          if (length > 0)
            ordinary.push({ type: 'deleteText', sheet, paragraph: p.id, from: 0, to: length });
          const left = group[i - 1];
          if (left?.joined !== undefined || p.joined !== undefined) continue;
          if (left !== undefined) {
            ordinary.push({ type: 'joinParagraphs', sheet, paragraph: left.id });
            group.splice(i, 1);
          } else if (group[i + 1] !== undefined) {
            ordinary.push({ type: 'joinParagraphs', sheet, paragraph: p.id });
            group.splice(i + 1, 1);
          } else {
            reviewStructure();
          }
        }
      }
      if (remove.size !== 0) reviewStructure();
      emit(ordinary);
    } else {
      reviewStructure();
    }
  }
  emit(pending);
  return { ops: edits, ids };
}

// These operations address a document without editing its text or paragraph breaks.
const DIRECT = new Set<Op['type']>([
  'addComment',
  'setCommentRange',
  'acceptSuggestions',
  'rejectSuggestions',
  'setDocPage',
  'restoreDocPage',
  'renameSheet',
  'removeSheet',
  'duplicateSheet',
  'moveSheet',
  'hideSheet',
  'showSheet',
  'setSheetColor',
]);

/** Keep mixed workbook.ops batches atomic while suggesting their document edits. */
export function suggestWorkbookEdits(
  book: Workbook,
  ops: Op[],
  suggesting: ReadonlySet<string>,
  newMark: () => Suggestion,
  newId: () => string,
): Op[] {
  if (suggesting.size === 0) return ops;
  const target = (op: Op) =>
    'sheet' in op && suggesting.has(op.sheet) && !DIRECT.has(op.type) ? op.sheet : undefined;
  const sheet = ops.map(target).find((tab) => tab !== undefined);
  if (sheet === undefined) return ops;
  const mark = newMark();
  if (ops.every((op) => target(op) === sheet))
    return suggestDocumentEdits(book, sheet, ops, mark, newId).ops;

  using draft = Workbook.fromJson(book.toJson());
  const edits: Op[] = [];
  let tab: string | undefined;
  let batch: Op[] = [];
  const flush = () => {
    if (batch.length === 0) return;
    const made =
      tab === undefined ? batch : suggestDocumentEdits(draft, tab, batch, mark, newId).ops;
    for (const op of made) draft.apply(op);
    edits.push(...made);
    batch = [];
  };
  for (const op of ops) {
    const next = target(op);
    if (next !== tab) flush();
    tab = next;
    batch.push(op);
  }
  flush();
  return edits;
}
