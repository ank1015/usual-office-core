// DOCS-PERF-BOUNDARY-001: the editor's patched view equals a fresh full view after every batch,
// across every story and every derived value (list labels, numbering values, caption numbers,
// TOC entries, note labels), through refusals, undo and redo. A worker replaying the last
// checkpoint and the operations since writes the same Word file.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  Document,
  docFromDocx,
  loadCoreNode,
  type CommentThread,
  type Doc,
  type DocBlock,
  type Op,
  type Paragraph,
} from '../src/node.ts';
import { longDocument } from './perf-fixture.ts';

loadCoreNode();

const fixture = (name: string) =>
  docFromDocx(
    readFileSync(new URL(`../../../crates/core/tests/fixtures/${name}`, import.meta.url)),
  );

/** The long workload, with captions, a cross-reference, an equation and a numbered style. */
function enrichedLong(): { doc: Doc; comments: CommentThread[] } {
  const { doc, comments } = longDocument();
  const blocks: DocBlock[] = [];
  for (const block of doc.blocks) {
    // Every heading level in the TOC, so typing often reaches a listed heading.
    blocks.push(block.kind === 'toc' ? { ...block, levels: 3 } : block);
    const n = block.id.startsWith('p') ? Number(block.id.slice(1)) : NaN;
    if (n % 10 === 0)
      blocks.push({
        kind: 'paragraph',
        id: 'cap' + n,
        style: 'Caption',
        runs: [
          { text: 'Figure ' },
          { text: '￼', object: { kind: 'sequence', label: 'Figure', value: '0' } },
          { text: ' Results' },
        ],
      });
    if (n === 30)
      blocks.push({
        kind: 'paragraph',
        id: 'refs',
        style: 'Normal',
        runs: [
          { text: 'See ' },
          { text: '￼', object: { kind: 'reference', anchor: 'bm', display: 'text', value: '' } },
          { text: ' and ' },
          {
            text: '\ufffc',
            object: {
              kind: 'link',
              link: { file: 'source', at: { anchor: 'a1' }, shown: 'Source' },
              cached: { type: 'value', value: 1 },
              checked: 0,
            },
          },
          { text: ' with ' },
          {
            text: '￼',
            object: {
              kind: 'equation',
              omml: '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>',
              namespaces: { m: 'http://schemas.openxmlformats.org/officeDocument/2006/math' },
            },
          },
        ],
      });
  }
  return {
    doc: {
      ...doc,
      blocks: [
        ...blocks,
        {
          kind: 'linked',
          id: 'linked',
          link: { file: 'source', at: { anchor: 'a2' }, shown: 'Source table' },
          cached: { type: 'text', paragraphs: [{ text: 'Linked' }] },
          checked: 0,
        },
      ],
      bookmarks: [
        {
          id: 'bm',
          name: 'Target',
          range: { from: { paragraph: 'p2', at: 0 }, to: { paragraph: 'p2', at: 8 } },
        },
      ],
    },
    comments,
  };
}

/** Every paragraph in every story, found by shape: body, cells, margins, notes, text boxes. */
function paragraphsOf(view: Doc): Paragraph[] {
  const found: Paragraph[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const v = value as Record<string, unknown>;
    if (
      typeof v['id'] === 'string' &&
      typeof v['style'] === 'string' &&
      !('rows' in v) &&
      (v['kind'] === undefined || v['kind'] === 'paragraph') &&
      !seen.has(v['id'])
    ) {
      seen.add(v['id']);
      found.push(v as unknown as Paragraph);
    }
    for (const [key, child] of Object.entries(v)) if (key !== 'styles') walk(child);
  };
  walk(view);
  return found;
}

function freeze(value: unknown) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freeze(child);
}

const length = (p: Paragraph) => (p.runs ?? []).reduce((n, r) => n + r.text.length, 0);

function links(view: Doc) {
  const targets: Op[] = [];
  for (const p of paragraphsOf(view)) {
    let at = 0;
    for (const r of p.runs ?? []) {
      if (r.object?.kind === 'link')
        targets.push({
          type: 'refreshLink',
          object: { paragraph: p.id, at },
          cached: { type: 'value', value: 'v' + at },
          checked: 1,
          shown: 'Source ' + at,
        });
      at += r.text.length;
    }
  }
  for (const b of view.blocks)
    if (b.kind === 'linked')
      targets.push({
        type: 'refreshLink',
        block: b.id,
        cached: { type: 'value', value: 'block' },
        checked: 1,
      });
  return targets;
}

const suggestion = (i: number) => ({ id: 's' + i, author: 'Reviewer', time: i });

function run(source: { doc: Doc; comments?: CommentThread[] }, seed: number, steps: number) {
  using start = Document.fromDoc(source.doc, source.comments);
  using book = Document.openEditor(start.toJson());
  let state = seed;
  const random = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return n ? state % n : 0;
  };
  const pick = <T>(xs: readonly T[]): T | undefined => xs[random(xs.length)];
  const choose = <T>(xs: readonly T[]): T => {
    const chosen = pick(xs);
    if (chosen === undefined) throw new Error('Nothing to choose from');
    return chosen;
  };
  const check = (where: string) => {
    const mirror = book.editorView();
    expect(mirror.doc, where).toStrictEqual(book.view());
    expect(mirror.comments, where).toStrictEqual(book.comments());
    // Later patches share these objects, and must never write to them.
    freeze(mirror);
  };
  const exported = () => {
    const transfer = book.workerSnapshot();
    using replica = Document.fromJson(transfer.content);
    if (transfer.pending.length) replica.apply(transfer.pending);
    expect(replica.toJson()).toBe(book.toJson());
  };
  const undos: Op[][] = [],
    redos: Op[][] = [];
  check('opened');
  for (let i = 0; i < steps; i++) {
    const view = book.editorView().doc;
    const all = paragraphsOf(view);
    const listed = new Set(
      view.blocks.flatMap((b) =>
        b.kind === 'toc' ? (b.entries ?? []).map((e) => e.paragraph) : [],
      ),
    );
    const p = pick(random(5) ? all : all.filter((q) => listed.has(q.id))) ?? pick(all);
    if (!p) throw new Error('No paragraphs');
    const len = length(p);
    const at = random(len + 1);
    const to = Math.min(len, at + 1 + random(4));
    const body = view.blocks.filter((b) => b.kind === 'paragraph');
    const tables = view.blocks.filter((b) => b.kind === 'table');
    const roll = random(100);
    let ops: Op[] | 'undo' | 'redo';
    if (roll < 22)
      ops = [{ type: 'insertText', paragraph: p.id, at, text: choose(['a', 'xy', 'Word ']) }];
    else if (roll < 26)
      ops = [
        {
          type: 'insertText',
          paragraph: p.id,
          at,
          text: 'sug',
          marks: { inserted: suggestion(i) },
        },
      ];
    else if (roll < 36) ops = [{ type: 'deleteText', paragraph: p.id, from: at, to }];
    else if (roll < 41) ops = [{ type: 'splitParagraph', paragraph: p.id, at, id: 'split' + i }];
    else if (roll < 44) ops = [{ type: 'joinParagraphs', paragraph: p.id }];
    else if (roll < 49)
      ops = [
        {
          type: 'setParagraph',
          paragraph: p.id,
          style: choose(['Heading 1', 'Heading 2', 'Heading 3', 'Normal', 'Caption', 'Title']),
        },
      ];
    else if (roll < 54)
      ops = [
        {
          type: 'setParagraph',
          paragraph: p.id,
          settings: {
            list: choose([
              { kind: 'number', level: random(3) },
              { kind: 'bullet', level: 0 },
              null,
            ] as const),
          },
        },
      ];
    else if (roll < 58)
      ops = [
        {
          type: 'formatText',
          paragraph: p.id,
          from: Math.min(at, to),
          to,
          marks: choose([
            { bold: true },
            { font: 'Roboto' },
            { deleted: suggestion(i) },
            {
              formatted: [
                { mark: suggestion(i), before: { bold: undefined }, after: { bold: true } },
              ],
              bold: true,
            },
          ] as const),
        },
      ];
    else if (roll < 61)
      ops = [
        {
          type: 'insertText',
          paragraph: p.id,
          at,
          text: '￼',
          marks: {
            object: choose([
              { kind: 'sequence', label: 'Figure', value: '' },
              { kind: 'sequence', label: 'Table', value: '' },
              {
                kind: 'equation',
                omml: '<m:oMath><m:r><m:t>y</m:t></m:r></m:oMath>',
                namespaces: { m: 'http://schemas.openxmlformats.org/officeDocument/2006/math' },
              },
            ] as const),
          },
        },
      ];
    else if (roll < 63)
      ops = [
        {
          type: 'insertNote',
          paragraph: p.id,
          at,
          note: {
            id: 'note' + i,
            kind: choose(['foot', 'end'] as const),
            paragraphs: [{ id: 'notep' + i, style: 'Normal', runs: [{ text: 'Note' }] }],
          },
        },
      ];
    else if (roll < 65)
      ops = [
        {
          type: 'addComment',
          id: 'comment' + i,
          author: 'Editor',
          at: i,
          text: 'Check',
          from: { paragraph: p.id, at: Math.min(at, to) },
          to: { paragraph: p.id, at: to },
        },
      ];
    else if (roll < 67) {
      const thread = pick(book.editorView().comments);
      ops = thread
        ? [
            choose([
              { type: 'resolveThread', thread: thread.id, resolved: !thread.resolved },
              { type: 'deleteComment', id: thread.id },
              {
                type: 'replyComment',
                thread: thread.id,
                id: 'reply' + i,
                author: 'R',
                text: 'ok',
                at: i,
              },
            ] as const),
          ]
        : [];
    } else if (roll < 70)
      ops = [
        {
          type: 'setStyle',
          key: choose(['Heading 2', 'Caption', 'Normal']),
          definition: choose([
            { name: 'Heading 2', basedOn: 'Normal', outlineLevel: 1 },
            {
              name: 'Caption',
              basedOn: 'Normal',
              paragraph: { list: { kind: 'number', level: 0 } },
            },
            { name: 'Normal', run: { bold: true } },
          ]),
        },
      ];
    else if (roll < 72)
      ops = [choose([{ type: 'acceptSuggestions' }, { type: 'rejectSuggestions' }] as const)];
    else if (roll < 74)
      ops = [
        {
          type: 'setBookmarks',
          bookmarks: [
            {
              id: 'bm',
              name: 'Target',
              range: { from: { paragraph: p.id, at: 0 }, to: { paragraph: p.id, at: len } },
            },
          ],
        },
      ];
    else if (roll < 77) {
      const after = pick(body);
      ops = after
        ? [
            {
              type: 'insertParagraphs',
              after: after.id,
              paragraphs: [
                {
                  kind: 'paragraph',
                  id: 'ins' + i,
                  style: 'Heading 1',
                  runs: [{ text: 'Inserted heading' }],
                },
                {
                  kind: 'paragraph',
                  id: 'insl' + i,
                  style: 'Normal',
                  list: { kind: 'number', level: 0 },
                  runs: [{ text: 'Item' }],
                },
              ],
            },
          ]
        : [];
    } else if (roll < 79) {
      const gone = pick(body);
      ops = gone ? [{ type: 'removeParagraphs', paragraphs: [gone.id] }] : [];
    } else if (roll < 81) {
      const table = pick(tables);
      const row = table?.kind === 'table' ? pick(table.rows) : undefined;
      const [a, b] = row ? [row.cells[0], row.cells[1]] : [];
      ops =
        table && a && b
          ? [
              choose([
                { type: 'mergeTableCells', table: table.id, from: a.id, to: b.id },
                {
                  type: 'insertTableRows',
                  table: table.id,
                  at: 0,
                  rows: [
                    {
                      id: 'row' + i,
                      cells: (table.kind === 'table' ? table.columns : []).map((_, c) => ({
                        id: `cell${i}-${c}`,
                        paragraphs: [
                          {
                            id: `cp${i}-${c}`,
                            style: 'Normal',
                            list: { kind: 'number', level: 0 },
                          },
                        ],
                      })),
                    },
                  ],
                },
              ] as const),
            ]
          : [];
    } else if (roll < 82)
      ops = [
        {
          type: 'setNoteOptions',
          kind: 'foot',
          options: { restart: 'eachSect', start: 1, format: 'lowerRoman', placement: 'pageBottom' },
        },
      ];
    else if (roll < 83) ops = [{ type: 'setDocPage', width: 600 + random(30) }];
    else if (roll < 84)
      ops = [
        {
          type: 'setDocPart',
          part: 'header',
          paragraphs: [{ id: 'hdr' + i, style: 'Header', list: { kind: 'number', level: 0 } }],
        },
      ];
    else if (roll < 86) {
      const refresh = pick(links(view));
      ops = refresh ? [refresh] : [];
    } else if (roll < 88) {
      // A typing burst, as one batch, then a paste-shaped batch.
      ops = [
        { type: 'insertText', paragraph: p.id, at, text: 'q' },
        { type: 'insertText', paragraph: p.id, at: at + 1, text: 'r' },
        { type: 'deleteText', paragraph: p.id, from: at, to: at + 1 },
      ];
    } else if (roll < 90)
      ops = [
        { type: 'splitParagraph', paragraph: p.id, at, id: 'paste' + i },
        { type: 'insertText', paragraph: p.id, at, text: 'Pasted. ' },
        {
          type: 'insertParagraphs',
          after: p.id,
          paragraphs: [
            {
              kind: 'paragraph',
              id: 'pastep' + i,
              style: 'Heading 2',
              runs: [{ text: 'Pasted heading' }],
            },
          ],
        },
      ];
    else if (roll < 96) ops = 'undo';
    else ops = 'redo';
    if (ops === 'undo' || ops === 'redo') {
      const from = ops === 'undo' ? undos : redos;
      const entry = from.pop();
      if (!entry) continue;
      const back = book.apply(entry);
      (ops === 'undo' ? redos : undos).push(back);
      check(`step ${i} ${ops}`);
      continue;
    }
    if (!ops.length) continue;
    const before = book.editorView();
    let reverse: Op[];
    try {
      reverse = book.apply(ops);
    } catch {
      expect(book.editorView(), `step ${i} refused`).toBe(before);
      continue;
    }
    if (reverse.length) {
      undos.push(reverse);
      redos.length = 0;
    }
    check(`step ${i} ${ops.map((o) => o.type).join(',')}`);
    if (random(15) === 0) book.toJson();
    if (random(25) === 0) exported();
  }
  exported();
  for (let undo = undos.pop(); undo; undo = undos.pop()) {
    book.apply(undo);
    check('undo all');
  }
}

/** A TOC as Word saved it, binding its rows to headings by their text. */
function authoredToc() {
  const { doc, comments } = enrichedLong();
  const rows = ['Chapter 2', 'Chapter 3', 'Chapter 4'].map((text) => ({
    paragraph: '',
    level: 1,
    text,
  }));
  return {
    doc: {
      ...doc,
      blocks: doc.blocks
        .slice(0, 40)
        .map((b) => (b.kind === 'toc' ? { ...b, manualRows: rows } : b)),
    },
    comments: comments.filter((c) =>
      doc.blocks.slice(0, 40).some((b) => b.id === c.from?.paragraph),
    ),
  };
}

const sources = {
  long: enrichedLong,
  authoredToc,
  numbered: () => fixture('ComplexNumberedLists.docx'),
  textBox: () => fixture('picture-text-box.docx'),
  word: () => fixture('word.docx'),
  newsletter: () => fixture('5-newsletter.docx'),
  invoice: () => fixture('4-invoice.docx'),
  link: () => fixture('unresolved-link.docx'),
};

test.each(Object.keys(sources))(
  'the mirror equals a fresh view through random edits on %s',
  (name) => {
    const source = sources[name as keyof typeof sources]();
    for (const seed of name === 'long' ? [11, 4099] : [7, 1013, 52711])
      run(source, seed, name === 'long' ? 90 : 140);
  },
  120_000,
);
