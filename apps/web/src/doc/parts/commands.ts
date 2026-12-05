import type { Doc, DocPart, NoteKind, Op, Paragraph, Run } from '@usual-office/core';
import { docView, type DocFinder, setDocView } from '../docState.ts';
import {
  caretAt,
  collapsed,
  lengthOf,
  type DocIndex,
  type DocSelection,
  type Place,
  textOf,
} from '../model.ts';
import { blockInsertion } from '../table/blocks.ts';
import { moveSelection } from '../places.ts';
import { partsOf, surfaceAt } from './indexes.ts';

const field = (kind: 'page' | 'pages'): Run => ({ text: '\uFFFC', object: { kind } });
const newId = () => crypto.randomUUID();
const marginParagraph = (part: DocPart): Paragraph => ({
  id: newId(),
  style: part === 'header' ? 'Header' : 'Footer',
});

/** Match the generated caption against model offsets so formatting or extra text on
 * either side of a field survives removal. */
function numberingRanges(p: Paragraph) {
  const fields = new Map<number, 'page' | 'pages'>();
  let at = 0;
  for (const run of p.runs ?? []) {
    const kind = run.object?.kind;
    if (kind === 'page' || kind === 'pages') fields.set(at, kind);
    at += run.text.length;
  }
  const text = textOf(p);
  const ranges: { from: number; to: number }[] = [];
  for (const [offset, kind] of fields) {
    if (offset < (ranges.at(-1)?.to ?? 0)) continue;
    const caption =
      kind === 'page' &&
      text.slice(Math.max(0, offset - 5), offset) === 'Page ' &&
      text.slice(offset + 1, offset + 5) === ' of ' &&
      fields.get(offset + 5) === 'pages';
    ranges.push(caption ? { from: offset - 5, to: offset + 6 } : { from: offset, to: offset + 1 });
  }
  return ranges;
}

function clearNumbering(
  sheet: string,
  part: DocPart,
  paragraphs: Paragraph[],
  keepMargin = false,
): Op[] {
  const ops: Op[] = [];
  const empty: string[] = [];
  for (const paragraph of paragraphs) {
    const ranges = numberingRanges(paragraph);
    if (!ranges.length) continue;
    if (ranges.reduce((n, r) => n + r.to - r.from, 0) === textOf(paragraph).length) {
      empty.push(paragraph.id);
    } else {
      for (const range of ranges.toReversed())
        ops.push({ type: 'deleteText', sheet, paragraph: paragraph.id, ...range });
    }
  }
  if (empty.length)
    ops.push(
      empty.length === paragraphs.length && !keepMargin
        ? { type: 'setDocPart', sheet, part, paragraphs: [] }
        : { type: 'removeParagraphs', sheet, paragraphs: empty },
    );
  return ops;
}

export function removeNumbers(doc: Doc, sheet: string): Op[] {
  return (['header', 'footer'] as const).flatMap((part) =>
    clearNumbering(sheet, part, doc[part] ?? []),
  );
}

export class PartCommands {
  #returnTo: DocSelection | undefined;
  readonly body: () => DocIndex | undefined;
  readonly #finder: DocFinder;
  readonly #focus: () => void;
  constructor(body: () => DocIndex | undefined, finder: DocFinder, focus: () => void) {
    this.body = body;
    this.#finder = finder;
    this.#focus = focus;
  }

  go(place: Place) {
    this.#finder.select(caretAt(place));
    this.#focus();
  }

  openMargin(part: DocPart, page = docView().page, point?: Place) {
    const body = this.body();
    const sheet = docView().sheet;
    if (!body || !sheet) return;
    const at = this.#finder.selection();
    if (at && body.has(at.focus.paragraph)) this.#returnTo = at;
    setDocView({ marginPage: page });
    const paragraph = body.doc[part]?.[0];
    if (paragraph) this.go(point ?? { paragraph: paragraph.id, at: 0 });
    else {
      const empty = marginParagraph(part);
      this.#finder.perform({
        ops: [{ type: 'setDocPart', sheet, part, paragraphs: [empty] }],
        selection: caretAt({ paragraph: empty.id, at: 0 }),
      });
      this.#focus();
    }
  }

  close() {
    const body = this.body();
    if (!body) return;
    const part = surfaceAt(body, this.#finder.selection()?.focus.paragraph)?.part;
    if (part && 'note' in part) {
      this.toReference(part.note.id);
      return;
    }
    const at = this.#returnTo;
    this.#finder.select(
      at ? { anchor: body.clamp(at.anchor), focus: body.clamp(at.focus) } : caretAt(body.start()),
    );
    this.#focus();
  }

  number(part: DocPart, align: 'left' | 'center' | 'right', total = false) {
    const body = this.body();
    const sheet = docView().sheet;
    const selection = this.#finder.selection();
    if (!body || !sheet || !selection) return;
    const p = marginParagraph(part);
    p.align = align;
    p.runs = total
      ? [{ text: 'Page ' }, field('page'), { text: ' of ' }, field('pages')]
      : [field('page')];
    const old = body.doc[part] ?? [];
    const last = old.at(-1);
    const empty = old.length === 1 && last && !textOf(last);
    // Insert first so removing an old numbering line always leaves an occupied margin.
    const ops: Op[] =
      last && !empty
        ? [
            { type: 'insertParagraphs', sheet, after: last.id, paragraphs: [p] },
            ...clearNumbering(sheet, part, old, true),
          ]
        : [{ type: 'setDocPart', sheet, part, paragraphs: [p] }];
    this.#finder.perform({
      ops,
      selection: old.some((line) => line.id === selection.focus.paragraph)
        ? caretAt({ paragraph: p.id, at: 0 })
        : selection,
    });
    this.#focus();
  }

  removeNumbers() {
    const body = this.body();
    const sheet = docView().sheet;
    const selection = this.#finder.selection();
    if (!body || !sheet || !selection) return;
    const ops = removeNumbers(body.doc, sheet);
    const index = surfaceAt(body, selection.focus.paragraph)?.index ?? body;
    const moved = moveSelection(index, sheet, selection, ops);
    this.#finder.perform({ ops, selection: moved.focus.paragraph ? moved : caretAt(body.start()) });
    this.#focus();
  }

  adjacentContents(direction: number) {
    const body = this.body();
    const at = this.#finder.selection();
    if (!body || !at || !collapsed(at)) return;
    const blocks = body.doc.blocks;
    const pos = blocks.findIndex((block) => block.id === at.focus.paragraph);
    const paragraph = blocks[pos];
    if (
      paragraph?.kind !== 'paragraph' ||
      at.focus.at !== (direction < 0 ? 0 : lengthOf(paragraph))
    )
      return;
    const next = blocks[pos + direction];
    return next?.kind === 'toc' ? next.id : undefined;
  }

  #contentsEdge(id: string, backwards = false) {
    const body = this.body();
    if (!body) return;
    const blocks = body.doc.blocks;
    const pos = blocks.findIndex((block) => block.id === id);
    const after = blocks.slice(pos + 1).find((block) => block.kind === 'paragraph');
    const before = blocks.slice(0, pos).findLast((block) => block.kind === 'paragraph');
    if (backwards && before) return { paragraph: before.id, at: lengthOf(before) };
    return after
      ? { paragraph: after.id, at: 0 }
      : before
        ? { paragraph: before.id, at: lengthOf(before) }
        : body.start();
  }

  leaveContents(id: string, backwards: boolean) {
    const place = this.#contentsEdge(id, backwards);
    if (place) this.go(place);
  }

  selectContents(id: string) {
    const place = this.#contentsEdge(id);
    if (!place) return;
    this.#finder.select(caretAt(place), false);
    setDocView({ selectedToc: id });
  }

  contents(remove: boolean) {
    const body = this.body();
    const sheet = docView().sheet;
    const selection = this.#finder.selection();
    if (!body || !sheet || !selection || !body.has(selection.focus.paragraph)) return;
    const blocks = body.doc.blocks;
    const pos = blocks.findIndex((b) => b.id === selection.focus.paragraph);
    const selected = docView().selectedToc;
    if (pos < 0 && !(remove && selected)) return;
    if (remove) {
      const toc = selected
        ? blocks.find((b) => b.kind === 'toc' && b.id === selected)
        : (blocks.slice(0, pos + 1).findLast((b) => b.kind === 'toc') ??
          blocks.find((b) => b.kind === 'toc'));
      if (toc)
        this.#finder.perform({
          ops: [{ type: 'removeParagraphs', sheet, paragraphs: [toc.id] }],
          selection,
        });
    } else {
      const edit = blockInsertion(
        body,
        selection,
        sheet,
        [{ kind: 'toc', id: newId(), levels: 3 }],
        'after',
      );
      if (edit) this.#finder.perform(edit);
    }
    this.#focus();
  }

  insertNote(kind: NoteKind) {
    const body = this.body();
    const sheet = docView().sheet;
    const at = this.#finder.selection()?.focus;
    if (!body || !sheet || !at || !body.has(at.paragraph)) return;
    const paragraph: Paragraph = { id: newId(), style: 'Normal' };
    this.#finder.perform({
      ops: [
        {
          type: 'insertNote',
          sheet,
          paragraph: at.paragraph,
          at: at.at,
          note: { id: newId(), kind, paragraphs: [paragraph] },
        },
      ],
      selection: caretAt({ paragraph: paragraph.id, at: 0 }),
    });
    this.#focus();
  }

  showNote(kind: NoteKind) {
    const body = this.body();
    if (!body) return;
    const parts = partsOf(body);
    const at = this.#finder.selection()?.focus;
    const current = surfaceAt(body, at?.paragraph)?.part;
    const ids = [...parts.references.keys()].filter((id) => parts.notes.get(id)?.kind === kind);
    const next = ids.find((id) => {
      const ref = parts.references.get(id);
      return ref && at && body.has(at.paragraph) && body.compare(ref, at) >= 0;
    });
    const id =
      current && 'note' in current && current.note.kind === kind
        ? current.note.id
        : (next ?? ids[0]);
    if (id) this.toNote(id);
  }

  toNote(id: string) {
    const body = this.body();
    const first = body && partsOf(body).notes.get(id)?.paragraphs[0];
    if (first) this.go({ paragraph: first.id, at: 0 });
  }

  toReference(id: string) {
    const body = this.body();
    const at = body && partsOf(body).references.get(id);
    if (at) this.go(at);
  }
}
