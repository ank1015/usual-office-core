import {
  CoreError,
  type Doc,
  type DocNote,
  type DocObject,
  type DocPart,
  type MarkChanges,
  type Op,
  type Paragraph,
  type Run,
  type Workbook,
} from '@usual-office/core';

import { MARKS, marksOf, textEdits, textOf } from './docs.ts';

import {
  docMarkdown,
  tableMarkdown,
  escaped,
  inlineOf,
  markdownBlocks,
  markdownDefinitions,
  OBJECT,
  paragraphInline,
  type BodyBlock,
  type ObjectMarkdown,
} from './markdown.ts';

function paragraphsOf(block: BodyBlock): Paragraph[] {
  if (block.kind === 'toc' || block.kind === 'sheetTable') return [];
  if (block.kind === 'table')
    return block.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs));
  return [block];
}

function noteLabel(note: DocNote): string | undefined {
  return note.label === undefined ? undefined : (note.kind === 'end' ? 'end-' : '') + note.label;
}

/** The workbook supplies cell displays. Only explicit breaks are available outside layout. */
export function documentMarkdown(book: Workbook, sheet: string, doc: Doc, part?: DocPart) {
  const numbers = new Map<string, number>();
  let pages = 1;
  let column = 0;
  const cells = new Map<string, string>();
  const pictures = new Map<string, DocObject>();
  const sources = new Map<DocObject, string>();
  const notes = new Map((doc.notes ?? []).map((note) => [note.id, note]));
  const shownNotes = new Map<string, { note: DocNote; lines: string[] }>();
  for (const block of doc.blocks) {
    if (block.kind === 'paragraph') {
      if (block.pageBreakBefore) {
        pages++;
        column = 0;
      } else if (block.columnBreakBefore) {
        column = (column + 1) % (doc.page.columns?.count ?? 1);
        if (column === 0) pages++;
      }
    }
    for (const p of paragraphsOf(block)) numbers.set(p.id, pages);
  }
  function cellValue(ref: string): string {
    const cached = cells.get(ref);
    if (cached !== undefined) return cached;
    let text: string;
    try {
      text = book.docText(sheet, ref).replace(/[\t\r\n]/g, ' ');
    } catch (error) {
      if (!(error instanceof CoreError)) throw error;
      // The referenced sheet might have been removed.
      text = '';
    }
    cells.set(ref, text);
    return text;
  }
  function pictureSource(object: DocObject, p: Paragraph, index: number): string {
    const source = sources.get(object) ?? `picture:${encodeURIComponent(p.id)}:${index}`;
    sources.set(object, source);
    pictures.set(source, object);
    return source;
  }
  function project(object: DocObject, paragraph: Paragraph, index: number, label?: string): string {
    switch (object.kind) {
      case 'page':
        return part === undefined ? String(numbers.get(paragraph.id) ?? 1) : '{page}';
      case 'pages':
        return part === undefined ? String(pages) : '{pages}';
      case 'cell':
        return escaped(cellValue(object.ref));
      case 'picture':
        return `![${escaped((object.alt ?? '').replace(/[\t\r\n]/g, ' '), true)}](${pictureSource(object, paragraph, index)})`;
      case 'note':
        return label === undefined ? '' : `[^${label}]`;
    }
  }
  // Match notes by identity even if two versions of a note use the same Markdown label.
  const key: ObjectMarkdown = (object, p, i) =>
    project(object, p, i, object.kind === 'note' ? object.note : undefined);

  function inline(object: DocObject, p: Paragraph, i: number, referenced?: Set<DocNote>): string {
    const note = object.kind === 'note' ? notes.get(object.note) : undefined;
    if (note !== undefined) referenced?.add(note);
    return project(object, p, i, note === undefined ? undefined : noteLabel(note));
  }

  const linked = new Map<string, string>();
  function sheetTable(id: string): string {
    const cached = linked.get(id);
    if (cached !== undefined) return cached;
    const table = book.docSheetTable(sheet, id);
    // Markdown describes the shown values. Source font marks and alignment belong to the sheet.
    for (const row of table.rows)
      for (const cell of row.cells)
        for (const p of cell.paragraphs) {
          delete p.align;
          p.runs = [{ text: textOf(p) }];
        }
    const markdown = tableMarkdown(table);
    linked.set(id, markdown);
    return markdown;
  }

  function render(blocks: readonly BodyBlock[]): string {
    const referenced = new Set<DocNote>();
    const includeNotes: ObjectMarkdown = (object, p, i) => inline(object, p, i, referenced);
    const body = docMarkdown(blocks, includeNotes, sheetTable);
    const definitions: string[] = [];
    for (const note of referenced) {
      const label = noteLabel(note);
      if (label === undefined) continue;
      const lines = note.paragraphs.map((p) => paragraphInline(p, includeNotes));
      shownNotes.set(label, { note, lines });
      definitions.push(`[^${label}]: ${lines.join('\n    ')}`);
    }
    return [body, ...definitions].filter((text) => text !== '').join('\n\n');
  }

  return { render, sheetTable, key, pictures, inline, shownNotes };
}

const hasObject = (line: Run[]) => line.some((run) => run.object !== undefined);

type MarkdownView = ReturnType<typeof documentMarkdown>;

/** Editing the definition alone leaves its reference, and the block containing it, unchanged. */
function editNote(sheet: string, note: DocNote, runs: Run[][], newId: () => string): Op[] {
  const ops: Op[] = [];
  for (const [i, p] of note.paragraphs.slice(0, runs.length).entries()) {
    const line = runs[i] ?? [];
    ops.push(...textEdits(sheet, p, textOf({ runs: line }), line));
  }
  if (runs.length > note.paragraphs.length) {
    ops.push({
      type: 'insertParagraphs',
      sheet,
      after: note.paragraphs.at(-1)?.id,
      paragraphs: runs
        .slice(note.paragraphs.length)
        .map((r) => ({ id: newId(), style: 'Normal', runs: r })),
    });
  }
  if (note.paragraphs.length > runs.length) {
    ops.push({
      type: 'removeParagraphs',
      sheet,
      paragraphs: note.paragraphs.slice(runs.length).map((p) => p.id),
    });
  }
  return ops;
}

export function readMarkdown(
  sheet: string,
  markdown: string,
  newId: () => string,
  previous?: MarkdownView,
  part?: DocPart,
) {
  const { content, definitions } = markdownDefinitions(markdown);
  const resolved = new Map<string, DocNote>();
  const added: DocNote[] = [];
  const updated: Op[] = [];
  const options = {
    pageFields: part !== undefined,
    paragraphsOnly: part !== undefined,
    picture: (source: string) => previous?.pictures.get(source),
    note: (label: string): DocObject | undefined => {
      const note = resolved.get(label);
      if (note !== undefined) return { kind: 'note', note: note.id };
      const definition = definitions.get(label);
      if (definition === undefined) return undefined;
      const existing = previous?.shownNotes.get(label);
      const old = existing?.note;
      if (
        existing !== undefined &&
        existing.lines.length === definition.length &&
        existing.lines.every((line, i) => line.trim() === definition[i]?.trim())
      ) {
        resolved.set(label, existing.note);
        return { kind: 'note', note: existing.note.id };
      }
      const runs = definition.map((line) => inlineOf(line, { picture: options.picture }));
      if (
        old !== undefined &&
        !old.paragraphs.some((p) => hasObject(p.runs ?? [])) &&
        !runs.some(hasObject)
      ) {
        updated.push(...editNote(sheet, old, runs, newId));
        resolved.set(label, old);
        return { kind: 'note', note: old.id };
      }
      const fresh: DocNote = {
        id: newId(),
        kind: label.startsWith('end-') ? 'end' : 'foot',
        paragraphs: runs.map((r) => ({ id: newId(), style: 'Normal', runs: r })),
      };
      added.push(fresh);
      resolved.set(label, fresh);
      return { kind: 'note', note: fresh.id };
    },
  };
  return { blocks: markdownBlocks(content, options), added, updated };
}

/** New references become insertNote edits at their destination so they can move with its text. */
export function noteWriter(sheet: string, added: DocNote[]) {
  const notes = new Map(added.map((note) => [note.id, note]));
  const inserted = new Set<string>();
  const ops: Op[] = [];
  function stripParagraph<P extends Paragraph>(p: P): P {
    let at = 0;
    const runs = (p.runs ?? []).filter((run) => {
      const object = run.object;
      const note = object?.kind === 'note' ? notes.get(object.note) : undefined;
      if (note === undefined) {
        at += run.text.length;
        return true;
      }
      if (inserted.has(note.id)) {
        ops.push({
          type: 'insertText',
          sheet,
          paragraph: p.id,
          at,
          text: OBJECT,
          marks: { ...marksOf(run), object: { kind: 'note', note: note.id } },
        });
      } else {
        inserted.add(note.id);
        ops.push({ type: 'insertNote', sheet, paragraph: p.id, at, note });
        // The engine's Enter-style insertion inherits the surrounding marks.
        const marks = Object.fromEntries(
          MARKS.map((key) => [key, run[key] ?? null]),
        ) as MarkChanges;
        ops.push({ type: 'formatText', sheet, paragraph: p.id, from: at, to: at + 1, marks });
      }
      at++;
      return false;
    });
    return { ...p, runs };
  }

  function body(blocks: BodyBlock[]): BodyBlock[] {
    if (notes.size === 0) return blocks;
    return blocks.map((block) => {
      if (block.kind === 'toc' || block.kind === 'sheetTable') return block;
      if (block.kind !== 'table') return stripParagraph(block);
      return {
        ...block,
        rows: block.rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell) => ({
            ...cell,
            paragraphs: cell.paragraphs.map(stripParagraph),
          })),
        })),
      };
    });
  }
  return { body, paragraph: stripParagraph, ops };
}
