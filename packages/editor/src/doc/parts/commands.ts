import type {
  Doc,
  DocPart,
  MarginVariant,
  SectionOptions,
  NoteKind,
  Op,
  Paragraph,
  Run,
} from '@usual-office/core/docs';
import type { DocFinder, DocState } from '../docState.ts';
import type { EditorInstance } from '../../host.tsx';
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
import {
  sectionsOf,
  sectionEdit,
  variantOf,
  marginOf,
  pageNumber,
  sectionOf,
  bodySection,
} from '../sections.ts';
import { setRibbonTab } from '../../editor/ribbon/commands.ts';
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

function clearNumbering(part: DocPart, paragraphs: Paragraph[], keepMargin = false): Op[] {
  const ops: Op[] = [];
  const empty: string[] = [];
  for (const paragraph of paragraphs) {
    const ranges = numberingRanges(paragraph);
    if (!ranges.length) continue;
    if (ranges.reduce((n, r) => n + r.to - r.from, 0) === textOf(paragraph).length) {
      empty.push(paragraph.id);
    } else {
      for (const range of ranges.toReversed())
        ops.push({ type: 'deleteText', paragraph: paragraph.id, ...range });
    }
  }
  if (empty.length)
    ops.push(
      empty.length === paragraphs.length && !keepMargin
        ? { type: 'setDocPart', part, paragraphs: [] }
        : { type: 'removeParagraphs', paragraphs: empty },
    );
  return ops;
}

export function removeNumbers(doc: Doc): Op[] {
  return (['header', 'footer'] as const).flatMap((part) => clearNumbering(part, doc[part] ?? []));
}

export class PartCommands {
  #returnTo: DocSelection | undefined;
  readonly body: () => DocIndex | undefined;
  readonly #finder: DocFinder;
  readonly #focus: () => void;
  readonly #editor: () => { docState: DocState; editor: EditorInstance };
  constructor(
    body: () => DocIndex | undefined,
    finder: DocFinder,
    focus: () => void,
    /** The editor the document is in, and its view of it. */
    editor: () => { docState: DocState; editor: EditorInstance },
  ) {
    this.body = body;
    this.#finder = finder;
    this.#focus = focus;
    this.#editor = editor;
  }

  get #docState(): DocState {
    return this.#editor().docState;
  }

  go(place: Place) {
    this.#finder.select(caretAt(place));
    this.#focus();
  }

  /** `drawn` lets a render use the body it was given: reading the engine again while an edit
   * is applied but not yet drawn costs a whole view of the document, and the drawing after it
   * renders again with the new body anyway. */
  context(page = this.#docState.view().page, override?: number, drawn?: DocIndex) {
    const body = drawn ?? this.body();
    if (!body) return;
    const sections = sectionsOf(body.doc),
      layout = this.#docState.view().sectionLayout;
    const view = this.#docState.view();
    const at = view.selection?.focus.paragraph;
    const part = surfaceAt(body, at)?.part;
    const active = part && 'margin' in part ? view.marginSection : bodySection(body.doc, at);
    const i = override ?? active ?? layout?.sheets[page - 1]?.section ?? 0;
    const section = sections[i];
    if (!section) return;
    const number = pageNumber(sections, layout?.starts ?? [0], i, page - 1);
    const variant = variantOf(section.page, page - 1 === (layout?.starts[i] ?? 0), number);
    return { body, sections, section, i, variant, page };
  }

  private marginEdit(
    part: DocPart,
    variant: MarginVariant,
    owner: number,
    paragraphs: Paragraph[] | undefined,
  ): Op {
    const body = this.body();
    const section = body && sectionsOf(body.doc)[owner];
    if (!section) throw new Error('The section is no longer open.');
    const options = section.page.section ?? {};
    const old = options.stories?.find((s) => s.part === part && s.variant === variant);
    if (!old && owner === 0 && variant === 'default')
      return { type: 'setDocPart', part, paragraphs: paragraphs ?? [] };
    const stories = (options.stories ?? []).filter((s) => s !== old);
    if (paragraphs) stories.push({ id: old?.id ?? newId(), part, variant, paragraphs });
    return sectionEdit(section, { ...section.page, section: { ...options, stories } });
  }

  setOptions(
    settings: Omit<Partial<SectionOptions>, 'numberStart'> & { numberStart?: number | undefined },
  ) {
    const ctx = this.context(),
      at = this.#finder.selection();
    if (!ctx || !at) return false;
    const part = surfaceAt(ctx.body, at.focus.paragraph)?.part;
    const section =
      part && 'margin' in part
        ? ctx.section
        : (ctx.sections[sectionOf(ctx.body.doc, at.focus.paragraph)] ?? ctx.section);
    const { numberStart, ...rest } = settings;
    const options: SectionOptions = {
      ...section.page.section,
      ...rest,
      ...(numberStart !== undefined && { numberStart }),
    };
    if (settings.numberStart === undefined && 'numberStart' in settings) delete options.numberStart;
    let updated = { ...section.page, section: options };
    const ops: Op[] = [];
    let selection = at;
    if (part && 'margin' in part) {
      const starts = this.#docState.view().sectionLayout?.starts ?? [0];
      const sections = ctx.sections.map((s, i) => (i === ctx.i ? { ...s, page: updated } : s));
      const number = pageNumber(sections, starts, ctx.i, ctx.page - 1);
      const variant = variantOf(updated, ctx.page - 1 === (starts[ctx.i] ?? 0), number);
      const target = marginOf(ctx.body.doc, sections, ctx.i, part.margin, variant);
      let paragraph = target.paragraphs[0];
      if (!paragraph) {
        paragraph = marginParagraph(part.margin);
        if (target.owner === ctx.i && !(ctx.i === 0 && variant === 'default')) {
          updated = {
            ...updated,
            section: {
              ...options,
              stories: [
                ...(options.stories ?? []).filter((s) => s !== target.story),
                {
                  id: target.story?.id ?? newId(),
                  part: part.margin,
                  variant,
                  paragraphs: [paragraph],
                },
              ],
            },
          };
        } else ops.push(this.marginEdit(part.margin, variant, target.owner, [paragraph]));
      }
      if (!target.paragraphs.some((p) => p.id === at.focus.paragraph))
        selection = caretAt({ paragraph: paragraph.id, at: 0 });
    }
    ops.push(sectionEdit(section, updated));
    const changed = this.#finder.perform({ ops, selection });
    this.#focus();
    return changed;
  }

  link(part: DocPart) {
    const ctx = this.context();
    if (!ctx || !ctx.i) return;
    const current = marginOf(ctx.body.doc, ctx.sections, ctx.i, part, ctx.variant);
    const own = current.owner === ctx.i;
    const ps = own
      ? undefined
      : current.paragraphs.length
        ? current.paragraphs.map((p) => ({ ...p, id: newId() }))
        : [marginParagraph(part)];
    const at = this.#finder.selection();
    if (!at) return;
    if (
      this.#finder.perform({ ops: [this.marginEdit(part, ctx.variant, ctx.i, ps)], selection: at })
    )
      this.openMargin(part, ctx.page, undefined, ctx.i);
  }

  removeMargin(part: DocPart) {
    const ctx = this.context(),
      at = this.#finder.selection();
    if (!ctx || !at) return;
    const empty = marginParagraph(part);
    const ps =
      ctx.i === 0 &&
      ctx.variant === 'default' &&
      !marginOf(ctx.body.doc, ctx.sections, ctx.i, part, ctx.variant).story
        ? []
        : [empty];
    this.#finder.perform({
      ops: [this.marginEdit(part, ctx.variant, ctx.i, ps)],
      selection: this.#returnTo ?? caretAt(ctx.body.start()),
    });
    this.#focus();
  }

  openMargin(
    part: DocPart,
    page = this.#docState.view().page,
    point?: Place,
    sectionIndex?: number,
  ) {
    const body = this.body();
    const documentId = this.#docState.view().documentId;
    if (!body || !documentId) return;
    const at = this.#finder.selection();
    if (at && body.has(at.focus.paragraph)) this.#returnTo = at;
    const ctx = this.context(page, sectionIndex);
    if (!ctx) return;
    this.#docState.set({ marginPage: page, marginSection: ctx.i });
    const current = marginOf(body.doc, ctx.sections, ctx.i, part, ctx.variant);
    const paragraph = current.paragraphs[0];
    setRibbonTab({ tab: 'Header & Footer', collapsed: false }, this.#editor().editor);
    if (paragraph) this.go(point ?? { paragraph: paragraph.id, at: 0 });
    else {
      const empty = marginParagraph(part);
      this.#finder.perform({
        ops: [this.marginEdit(part, ctx.variant, current.owner, [empty])],
        selection: caretAt({ paragraph: empty.id, at: 0 }),
      });
      this.#focus();
    }
  }

  close() {
    const body = this.body();
    if (!body) return;
    const part = surfaceAt(body, this.#finder.selection()?.focus.paragraph)?.part;
    if (part && 'box' in part) {
      this.go(part.host);
      return;
    }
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
    const documentId = this.#docState.view().documentId;
    const selection = this.#finder.selection();
    if (!body || !documentId || !selection) return;
    const p = marginParagraph(part);
    p.align = align;
    p.runs = total
      ? [{ text: 'Page ' }, field('page'), { text: ' of ' }, field('pages')]
      : [field('page')];
    const ctx = this.context();
    if (!ctx) return;
    const current = marginOf(body.doc, ctx.sections, ctx.i, part, ctx.variant);
    const old = current.paragraphs;
    const last = old.at(-1);
    const empty = old.length === 1 && last && !textOf(last);
    // Insert first so removing an old numbering line always leaves an occupied margin.
    const ops: Op[] =
      last && !empty
        ? [
            { type: 'insertParagraphs', after: last.id, paragraphs: [p] },
            ...clearNumbering(part, old, true),
          ]
        : [this.marginEdit(part, ctx.variant, current.owner, [p])];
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
    const documentId = this.#docState.view().documentId;
    const selection = this.#finder.selection();
    if (!body || !documentId || !selection) return;
    const ctx = this.context();
    if (!ctx) return;
    const ops = (['header', 'footer'] as const).flatMap((part) => {
      const current = marginOf(body.doc, ctx.sections, ctx.i, part, ctx.variant);
      return clearNumbering(part, current.paragraphs).flatMap((op): Op[] => {
        if (op.type !== 'setDocPart' || !current.story) return [op];
        const [first, ...others] = current.paragraphs;
        if (!first) return [];
        return [
          ...(others.length
            ? [{ type: 'removeParagraphs' as const, paragraphs: others.map((p) => p.id) }]
            : []),
          { type: 'deleteText', paragraph: first.id, from: 0, to: lengthOf(first) },
        ];
      });
    });
    const index = surfaceAt(body, selection.focus.paragraph)?.index ?? body;
    const moved = moveSelection(index, selection, ops);
    this.#finder.perform({ ops, selection: moved.focus.paragraph ? moved : caretAt(body.start()) });
    this.#focus();
  }

  deleteBreak(paragraph: string, kind: 'sectionEnd' | 'pageBreakAfter') {
    const p = this.body()?.paragraph(paragraph);
    if (!p) return;
    this.#finder.perform({
      ops: [
        {
          type: 'setParagraph',
          paragraph,
          settings: { [kind]: null, ...(kind === 'sectionEnd' && { sectionBreakAfter: null }) },
        },
      ],
      selection: caretAt({ paragraph, at: lengthOf(p) }),
    });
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
    this.#docState.set({ selectedToc: id });
  }

  updateContents() {
    const body = this.body();
    const selection = this.#finder.selection();
    if (!body || !selection) return;
    const pos = body.doc.blocks.findIndex((b) => b.id === selection.focus.paragraph);
    const toc =
      body.doc.blocks.find((b) => b.kind === 'toc' && b.id === this.#docState.view().selectedToc) ??
      body.doc.blocks.slice(0, pos + 1).findLast((b) => b.kind === 'toc') ??
      body.doc.blocks.find((b) => b.kind === 'toc');
    if (toc?.kind === 'toc')
      this.#finder.perform({
        ops: [{ type: 'setToc', toc: toc.id, levels: toc.levels ?? 3 }],
        selection,
      });
    this.#focus();
  }

  contents(
    remove: boolean,
    settings?: Pick<import('@usual-office/core/docs').Toc, 'levels' | 'options'>,
  ) {
    const body = this.body();
    const documentId = this.#docState.view().documentId;
    const selection = this.#finder.selection();
    if (!body || !documentId || !selection || !body.has(selection.focus.paragraph)) return;
    const blocks = body.doc.blocks;
    const pos = blocks.findIndex((b) => b.id === selection.focus.paragraph);
    const selected = this.#docState.view().selectedToc;
    if (pos < 0 && !(remove && selected)) return;
    if (remove) {
      const toc = selected
        ? blocks.find((b) => b.kind === 'toc' && b.id === selected)
        : (blocks.slice(0, pos + 1).findLast((b) => b.kind === 'toc') ??
          blocks.find((b) => b.kind === 'toc'));
      if (toc)
        this.#finder.perform({
          ops: [{ type: 'removeParagraphs', paragraphs: [toc.id] }],
          selection,
        });
    } else {
      const edit = blockInsertion(
        body,
        selection,
        [{ kind: 'toc', id: newId(), levels: 3, ...settings }],
        'after',
      );
      if (edit) this.#finder.perform(edit, () => this.contents(false));
    }
    this.#focus();
  }

  insertNote(kind: NoteKind) {
    const body = this.body();
    const documentId = this.#docState.view().documentId;
    const at = this.#finder.selection()?.focus;
    if (!body || !documentId || !at || !body.has(at.paragraph)) return;
    const paragraph: Paragraph = {
      id: newId(),
      style: kind === 'foot' ? 'Footnote Text' : 'Endnote Text',
    };
    this.#finder.perform(
      {
        ops: [
          {
            type: 'insertNote',
            paragraph: at.paragraph,
            at: at.at,
            note: { id: newId(), kind, paragraphs: [paragraph] },
          },
        ],
        selection: caretAt({ paragraph: paragraph.id, at: 0 }),
      },
      () => this.insertNote(kind),
    );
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
