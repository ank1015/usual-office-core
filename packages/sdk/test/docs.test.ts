import { bodyParagraphs, engineVersion, Workbook } from '@usual-office/core';
// Documents in scripts (spec/agents/docs.md): each test is titled by the requirement it proves.

import type { Marks, Op, Paragraph } from '@usual-office/core';
import { describe, expect, test, vi } from 'vitest';

import { writeBlocks } from '../src/docs.ts';

import { guide, help } from '../src/index.ts';
import { bookOf, metaOf, NOW, pageWorld, scriptWorld } from './harness.ts';

const MEMO: Paragraph[] = [
  { id: 'title', style: 'Title', runs: [{ text: 'Launch plan' }] },
  {
    id: 'intro',
    style: 'Normal',
    runs: [{ text: 'We ship in ' }, { text: 'March', bold: true }, { text: '.' }],
  },
  { id: 'goals', style: 'Heading 1', runs: [{ text: 'Goals' }] },
  { id: 'g1', style: 'Normal', runs: [{ text: 'Fast' }], list: { kind: 'number', level: 0 } },
  { id: 'g2', style: 'Normal', runs: [{ text: 'Cheap' }], list: { kind: 'number', level: 0 } },
  {
    id: 'g2a',
    style: 'Normal',
    runs: [{ text: 'Under budget' }],
    list: { kind: 'bullet', level: 1 },
  },
  { id: 'end', style: 'Normal', runs: [{ text: 'Ask Ada about March.' }], align: 'center' },
];

function world(paragraphs: Paragraph[] = MEMO) {
  const book = bookOf({ Data: [['Region'], ['EU']] });
  book.apply({ type: 'addTab', id: 'doc-1', name: 'Memo', kind: 'doc' });
  book.apply({ type: 'setDoc', sheet: 'doc-1', paragraphs });
  return { book, ...scriptWorld([{ meta: metaOf('book-1', 'Plans'), book }]) };
}

const open = `const wb = await workbooks.open('book-1'); const doc = wb.doc('Memo');`;
const texts = (book: ReturnType<typeof world>['book']) =>
  bodyParagraphs(book.doc('doc-1').blocks).map((p) => (p.runs ?? []).map((r) => r.text).join(''));

describe('[AGENTS-DOCS-001] documents in a workbook', () => {
  test('found by name or ID, among the tabs as a Doc; of another kind, refused saying which', async () => {
    const { run } = world();
    expect(
      await run(`${open}
        return {
          docs: wb.docs.map((d) => d.name),
          tab: wb.tab('memo').kind,
          byId: wb.doc('doc-1').name,
          kinds: wb.tabs.map((t) => t.kind),
          isDoc: typeof wb.tab('Memo').setMarkdown,
        };`),
    ).toEqual({
      docs: ['Memo'],
      tab: 'doc',
      byId: 'Memo',
      kinds: ['sheet', 'doc'],
      isDoc: 'function',
    });
    await expect(run(`${open} wb.sheet('Memo');`)).rejects.toThrow(
      '"Memo" is a document, not a sheet: it has no cells. workbook.doc("Memo") gives it.',
    );
    await expect(run(`${open} wb.page('Memo');`)).rejects.toThrow(
      '"Memo" is a document, not a page.',
    );
    await expect(run(`${open} wb.doc('Data');`)).rejects.toThrow(
      '"Data" is a sheet, not a document. workbook.sheet("Data") gives it.',
    );
  });

  test('addDoc makes one from Markdown, placed where asked; without, one empty paragraph', async () => {
    const { run, book, ops } = world();
    const result = await run(`${open}
      const notes = wb.addDoc('Notes', { markdown: '# Notes\\n\\nFirst *point*.', at: 0 });
      const blank = wb.addDoc('Blank');
      return { name: notes.name, index: notes.index, kind: notes.kind, md: notes.markdown, blank: blank.paragraphs.length };`);
    expect(result).toEqual({
      name: 'Notes',
      index: 0,
      kind: 'doc',
      md: '# Notes\n\nFirst *point*.',
      blank: 1,
    });
    expect(book.sheets().map((t) => t.name)).toEqual(['Notes', 'Data', 'Memo', 'Blank']);
    expect(ops('book-1').map((op) => op.type)).toEqual(['addTab', 'setDoc', 'moveSheet', 'addTab']);
  });
});

describe('[AGENTS-DOCS-002] reading a document', () => {
  test('its paragraphs, each with its ID, text, style, list, label, runs and Markdown', async () => {
    const { host, run } = world();
    const result = await run(`${open}
      const [title, intro] = doc.paragraphs;
      const g2 = doc.paragraph('g2');
      return {
        count: doc.paragraphs.length,
        title: [title.id, title.index, title.style, title.text, title.list, title.label],
        intro: { runs: intro.runs, markdown: intro.markdown },
        g2: [g2.index, g2.list, g2.label, g2.markdown],
        sub: [doc.paragraph(5).label, doc.paragraph(5).markdown],
        text: doc.text,
      };`);
    expect(host.call('doc.paragraphs', [{ wb: 'book-1', tab: 'doc-1' }])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'title',
          index: 0,
          text: 'Launch plan',
          style: 'Title',
          markdown: 'Launch plan',
        }),
      ]),
    );
    expect(result).toEqual({
      count: 7,
      title: ['title', 0, 'Title', 'Launch plan', null, null],
      intro: {
        runs: [{ text: 'We ship in ' }, { text: 'March', bold: true }, { text: '.' }],
        markdown: 'We ship in **March**.',
      },
      g2: [4, { kind: 'number', level: 0 }, '2.', '2. Cheap'],
      sub: ['○', '- Under budget'],
      text: 'Launch plan\nWe ship in March.\nGoals\nFast\nCheap\nUnder budget\nAsk Ada about March.',
    });
  });

  test("a paragraph's settings as it shows them: its own, its list's, else its style's", async () => {
    const { run } = world();
    const result = await run(`${open}
      const read = (p) => [p.align, p.indentLeft, p.indentRight, p.indentFirst, p.spaceBefore, p.spaceAfter, p.lineSpacing];
      return { end: read(doc.paragraph('end')), sub: read(doc.paragraph('g2a')), goals: read(doc.paragraph('goals')) };`);
    expect(result).toEqual({
      end: ['center', 0, 0, 0, 0, 8, 1.08],
      // A list at level 1: 36 × 2 points, its first line hanging 18.
      sub: ['left', 72, 0, -18, 0, 8, 1.08],
      goals: ['left', 0, 0, 0, 12, 0, 1.08],
    });
  });

  test('the whole of it as Markdown; its styles with their looks', async () => {
    const { run } = world();
    const result = await run(
      `${open} return { md: doc.markdown, styles: doc.styles.map((s) => s.name), h1: doc.styles.find((s) => s.name === 'Heading 1') };`,
    );
    expect(result).toEqual({
      md: 'Launch plan\n\nWe ship in **March**.\n\n# Goals\n\n1. Fast\n2. Cheap\n   - Under budget\n\nAsk Ada about March.',
      styles: expect.arrayContaining([
        'Normal',
        'Title',
        'Subtitle',
        'Heading 1',
        'Quote',
        'No Spacing',
      ]),
      h1: expect.objectContaining({
        font: 'Calibri Light',
        size: 16,
        color: '#2F5496',
        next: 'Normal',
      }),
    });
  });

  test('a paragraph not there, or gone, says so', async () => {
    const { run } = world();
    await expect(run(`${open} doc.paragraph(9);`)).rejects.toThrow(
      'There is no paragraph 9: the document has 7 paragraphs (indexes from 0).',
    );
    await expect(
      run(`${open} const p = doc.paragraph('g1'); p.delete(); return p.text;`),
    ).rejects.toThrow('The paragraph is not in the document any more');
  });
});

describe('[AGENTS-DOCS-004] writing it whole as Markdown', () => {
  test('paragraphs written as they were keep their IDs and all they set; the change is the paragraphs that differ', async () => {
    const { run, book, ops } = world();
    await run(`${open}
      doc.setMarkdown(doc.markdown.replace('1. Fast', '1. Fast, **really**').replace('# Goals', '# Goals\\n\\nThree of them.'));`);
    const after = bodyParagraphs(book.doc('doc-1').blocks);
    expect(after.map((p) => p.id)).toEqual([
      'title',
      'intro',
      'goals',
      'n1',
      'g1',
      'g2',
      'g2a',
      'end',
    ]);
    // What Markdown cannot say stays: the Title, the centred paragraph.
    expect(after[0]?.style).toBe('Title');
    expect(after[7]?.align).toBe('center');
    expect(ops('book-1')).toEqual([
      { type: 'insertText', sheet: 'doc-1', paragraph: 'g1', at: 4, text: ', really', marks: {} },
      {
        type: 'formatText',
        sheet: 'doc-1',
        paragraph: 'g1',
        from: 6,
        to: 12,
        marks: { bold: true },
      },
      {
        type: 'insertParagraphs',
        sheet: 'doc-1',
        after: 'goals',
        paragraphs: [{ id: 'n1', style: 'Normal', runs: [{ text: 'Three of them.' }] }],
      },
    ] satisfies Op[]);
  });

  test('paragraphs taken out are removed, one changed in its place keeps its ID; the same Markdown changes nothing', async () => {
    const { run, book, ops } = world();
    await run(`${open} doc.setMarkdown(doc.markdown);`);
    expect(ops('book-1')).toEqual([]);
    await run(`${open}
      doc.setMarkdown('Launch plan\\n\\nWe ship in **April**.\\n\\n## Goals\\n\\n- Fast');`);
    const after = bodyParagraphs(book.doc('doc-1').blocks);
    expect(after.map((p) => [p.id, p.style, p.list?.kind])).toEqual([
      ['title', 'Title', undefined],
      ['intro', 'Normal', undefined],
      ['goals', 'Heading 2', undefined],
      ['g1', 'Normal', 'bullet'],
    ]);
    expect(texts(book)).toEqual(['Launch plan', 'We ship in April.', 'Goals', 'Fast']);
    expect(after[1]?.runs).toEqual([
      { text: 'We ship in ' },
      { text: 'April', bold: true },
      { text: '.' },
    ]);
  });

  test('a paragraph with three of four words in common keeps its handle and alignment', async () => {
    const { run } = world([
      { id: 'keep', style: 'Normal', align: 'center', runs: [{ text: 'a b c short' }] },
    ]);
    expect(
      await run(`${open}
        const p = doc.paragraph(0);
        doc.setMarkdown('a b c uncharacteristicallylong');
        return [p.id, p.text, p.align];`),
    ).toEqual(['keep', 'a b c uncharacteristicallylong', 'center']);
  });

  test('a changed paragraph takes the first old paragraph sharing half its words', async () => {
    const { run } = world([
      { id: 'too-few', style: 'Normal', runs: [{ text: 'one a b c' }] },
      { id: 'half', style: 'Normal', runs: [{ text: 'two two three four five six seven eight' }] },
      { id: 'later', style: 'Normal', runs: [{ text: 'two one two one' }] },
    ]);
    expect(
      await run(`${open}
        doc.setMarkdown('one one two two');
        return doc.paragraphs.map((p) => [p.id, p.text]);`),
    ).toEqual([['half', 'one one two two']]);
  });

  test('a rewrite with no words in common reads the old paragraphs a linear number of times', () => {
    const count = 2_000;
    let reads = 0;
    const before = Array.from({ length: count }, (_, i) => ({
      id: `old-${i}`,
      style: 'Normal',
      runs: [
        {
          get text() {
            reads++;
            return `old${i}`;
          },
        },
      ],
    }));
    const blocks = Array.from({ length: count }, (_, i) => ({
      style: 'Normal',
      runs: [{ text: `new${i}` }],
    }));
    let id = 0;
    const { ops, whole } = writeBlocks('doc-1', before, blocks, () => `new-${id++}`);
    expect(whole).toEqual(blocks.map((block, i) => ({ id: `new-${i}`, ...block })));
    expect(ops.map((op) => op.type)).toEqual(['insertParagraphs', 'removeParagraphs']);
    expect(reads).toBeLessThanOrEqual(count * 10);
  });

  test('writing the same Markdown preserves paragraphs the export omits', async () => {
    const { run, ops, book } = world([
      { id: 'hello', style: 'Normal', runs: [{ text: 'hello' }] },
      { id: 'empty', style: 'Quote', runs: [], align: 'right' },
      { id: 'world', style: 'Normal', runs: [{ text: 'world' }] },
    ]);
    const before = bodyParagraphs(book.doc('doc-1').blocks);
    await run(`${open} doc.setMarkdown(doc.markdown);`);
    expect(ops('book-1')).toEqual([]);
    expect(bodyParagraphs(book.doc('doc-1').blocks)).toEqual(before);
  });

  test('editing Markdown elsewhere preserves empty paragraphs between unchanged paragraphs', async () => {
    const { run, book, ops } = world([
      { id: 'hello', style: 'Normal', runs: [{ text: 'hello' }] },
      { id: 'empty', style: 'Quote', runs: [], align: 'right' },
      { id: 'spacer', style: 'No Spacing', runs: [] },
      { id: 'world', style: 'Normal', runs: [{ text: 'world' }] },
      { id: 'end', style: 'Normal', runs: [{ text: 'The end.' }] },
    ]);
    const before = bodyParagraphs(book.doc('doc-1').blocks);
    await run(`${open} doc.setMarkdown(doc.markdown.replace('The end.', 'The end is near.'));`);
    expect(bodyParagraphs(book.doc('doc-1').blocks).slice(0, 4)).toEqual(before.slice(0, 4));
    expect(texts(book).at(-1)).toBe('The end is near.');
    expect(ops('book-1').map((op) => op.type)).toEqual(['insertText']);
  });

  test('a document written with nothing is one empty paragraph', async () => {
    const { run, book } = world();
    await run(`${open} doc.setMarkdown('');`);
    expect(bodyParagraphs(book.doc('doc-1').blocks)).toEqual([
      { id: expect.any(String), style: 'Normal', runs: [] },
    ]);
  });
});

describe('[AGENTS-DOCS-005] adding paragraphs', () => {
  test('insertMarkdown after or before a paragraph, or at the end, gives the new paragraphs', async () => {
    const { run, book } = world();
    const result = await run(`${open}
      const made = doc.insertMarkdown('## Risks\\n\\n- Late', { after: doc.paragraph('g2a') });
      doc.insertMarkdown('Draft', { before: 0 });
      doc.insertMarkdown('> Signed', {});
      return made.map((p) => [p.style, p.text, p.index]);`);
    expect(result).toEqual([
      // Read after a paragraph was put before them all.
      ['Heading 2', 'Risks', 7],
      ['Normal', 'Late', 8],
    ]);
    expect(texts(book)).toEqual([
      'Draft',
      'Launch plan',
      'We ship in March.',
      'Goals',
      'Fast',
      'Cheap',
      'Under budget',
      'Risks',
      'Late',
      'Ask Ada about March.',
      'Signed',
    ]);
    expect(bodyParagraphs(book.doc('doc-1').blocks).at(-1)?.style).toBe('Quote');
  });

  test('appendParagraph adds one at the end; in a document as made, it is its first', async () => {
    const { run } = world();
    const result = await run(`${open}
      const fresh = wb.addDoc('Fresh');
      const t = fresh.appendParagraph('Report', { style: 'title' });
      fresh.appendParagraph('Body text.');
      doc.appendParagraph('PS.');
      return { fresh: fresh.paragraphs.map((p) => [p.style, p.text]), t: t.style, last: doc.paragraph(7).text };`);
    expect(result).toEqual({
      fresh: [
        ['Title', 'Report'],
        ['Normal', 'Body text.'],
      ],
      t: 'Title',
      last: 'PS.',
    });
  });

  test("insertParagraphAfter is Enter at a paragraph's end: a heading's next is Normal, a list item's is one too", async () => {
    const { run } = world();
    const result = await run(`${open}
      const a = doc.paragraph('goals').insertParagraphAfter('Below the heading');
      const b = doc.paragraph('g2').insertParagraphAfter('Good');
      const c = doc.paragraph('end').insertParagraphAfter('Aside', { style: 'Quote' });
      return [a, b, c].map((p) => [p.style, p.list, p.label, p.text, p.index]);`);
    expect(result).toEqual([
      ['Normal', null, null, 'Below the heading', 3],
      ['Normal', { kind: 'number', level: 0 }, '3.', 'Good', 6],
      ['Quote', null, null, 'Aside', 9],
    ]);
  });
});

describe('[AGENTS-DOCS-006] editing a paragraph', () => {
  test('setText is the smallest edit, word by word: what is kept keeps its marks', async () => {
    const { run, ops, book } = world();
    await run(`${open} doc.paragraph('intro').setText('We ship in early March!');`);
    expect(ops('book-1')).toEqual([
      { type: 'deleteText', sheet: 'doc-1', paragraph: 'intro', from: 16, to: 17 },
      // Typed over the full stop, with its marks.
      { type: 'insertText', sheet: 'doc-1', paragraph: 'intro', at: 16, text: '!', marks: {} },
      { type: 'insertText', sheet: 'doc-1', paragraph: 'intro', at: 11, text: 'early ' },
    ] satisfies Op[]);
    expect(bodyParagraphs(book.doc('doc-1').blocks)[1]?.runs).toEqual([
      { text: 'We ship in early ' },
      { text: 'March', bold: true },
      { text: '!' },
    ]);
  });

  test('setText can replace a marked word with 200,000 characters', async () => {
    const { run, book } = world();
    await run(`${open} doc.paragraph('intro').setText('We ship in ' + 'x'.repeat(200_000) + '.');`);
    expect(bodyParagraphs(book.doc('doc-1').blocks)[1]?.runs).toEqual([
      { text: 'We ship in ' },
      { text: 'x'.repeat(200_000), bold: true },
      { text: '.' },
    ]);
  });

  test('text typed in and appended, with marks or those before it; text formatted; style and format set', async () => {
    const { run, book } = world();
    await run(`${open}
      const p = doc.paragraph('intro');
      p.insertText(0, 'Note: ', { bold: true });
      p.appendText(' (draft)', { italic: true, color: '#C00000' });
      p.formatText(0, 4, { bold: null, underline: true });
      p.setStyle('Subtitle');
      p.setFormat({ align: 'right', spaceAfter: 12, list: null });
      doc.paragraph('goals').style = 'heading 2';
      doc.paragraph('g1').setFormat({ list: { kind: 'bullet' } });
    `);
    const [, intro, goals, g1] = bodyParagraphs(book.doc('doc-1').blocks);
    expect(intro).toEqual({
      id: 'intro',
      style: 'Subtitle',
      align: 'right',
      spaceAfter: 12,
      runs: [
        { text: 'Note', underline: true },
        { text: ': ', bold: true },
        { text: 'We ship in ' },
        { text: 'March', bold: true },
        { text: '.' },
        { text: ' (draft)', italic: true, color: '#C00000' },
      ],
    });
    expect(goals?.style).toBe('Heading 2');
    expect(g1?.list).toEqual({ kind: 'bullet', level: 0 });
  });

  test('a text range of a paragraph, formatted, replaced and deleted', async () => {
    const { run, book } = world();
    const result = await run(`${open}
      const p = doc.paragraph('end');
      const ada = p.range(4, 7);
      const read = [ada.text, ada.from, ada.to, ada.paragraph.id, p.range().text];
      ada.setFormat({ bold: true });
      p.range(0, 3).replace('Tell');
      p.range(p.text.length - 1).delete();
      return read;`);
    expect(result).toEqual(['Ada', 4, 7, 'end', 'Ask Ada about March.']);
    expect(bodyParagraphs(book.doc('doc-1').blocks)[6]?.runs).toEqual([
      { text: 'Tell ' },
      { text: 'Ada', bold: true },
      { text: ' about March' },
    ]);
  });

  test('deleting paragraphs; the last one left is emptied', async () => {
    const { run, book } = world([
      { id: 'a', style: 'Heading 1', runs: [{ text: 'One' }] },
      { id: 'b', style: 'Normal', runs: [{ text: 'Two' }], list: { kind: 'bullet', level: 0 } },
    ]);
    await run(`${open} for (const p of doc.paragraphs) p.delete();`);
    expect(bodyParagraphs(book.doc('doc-1').blocks)).toEqual([
      { id: 'b', style: 'Normal', runs: [] },
    ]);
  });

  test('refused: line breaks in text, offsets past the end, styles and marks not there', async () => {
    const { run } = world();
    await expect(run(`${open} doc.paragraph(0).setText('a\\nb');`)).rejects.toThrow(
      "The paragraph's text has no line breaks or tabs",
    );
    await expect(run(`${open} doc.paragraph(0).insertText(50, 'x');`)).rejects.toThrow(
      "at (50) is past the paragraph's end: its text is 11 long.",
    );
    await expect(run(`${open} doc.paragraph(0).setStyle('Heading 9');`)).rejects.toThrow(
      'There is no style "Heading 9". The styles are: "Normal"',
    );
    await expect(
      run(`${open} doc.paragraph(0).formatText(0, 1, { strikethrough: true });`),
    ).rejects.toThrow('There is no mark "strikethrough" (strike, here).');
    await expect(run(`${open} doc.paragraph(0).getText();`)).rejects.toThrow(
      'Paragraph has no getText. Did you mean text (a property)?',
    );
    await expect(run(`${open} doc.insertParagraph('x');`)).rejects.toThrow(
      'Doc has no insertParagraph. Did you mean appendParagraph(…)?',
    );
  });
});

describe('[AGENTS-DOCS-007] finding and replacing', () => {
  test('find gives text ranges, in any case unless asked; whole words if asked', async () => {
    const { run } = world();
    const result = await run(`${open}
      return {
        any: doc.find('march').map((r) => [r.paragraph.id, r.from, r.to, r.text]),
        cased: doc.find('march', { matchCase: true }).length,
        whole: doc.find('Fast', { wholeWord: true }).length,
        part: doc.find('Fas', { wholeWord: true }).length,
        json: doc.find('Ada')[0],
      };`);
    expect(result).toEqual({
      any: [
        ['intro', 11, 16, 'March'],
        ['end', 14, 19, 'March'],
      ],
      cased: 0,
      whole: 1,
      part: 0,
      json: { paragraph: 'end', from: 4, to: 7, text: 'Ada' },
    });
  });

  test('whole-word find and replace use Unicode letters with UTF-16 offsets', async () => {
    const { run } = world([
      { id: 'letters', style: 'Normal', runs: [{ text: '𐐀cat cat𐐀 cat 𐐀' }] },
    ]);
    expect(
      await run(`${open}
        const ranges = (text, options) => doc.find(text, options).map((r) => [r.from, r.to, r.text]);
        const words = ranges('cat', { wholeWord: true });
        const folded = ranges('𐐨', { wholeWord: true });
        const cased = ranges('𐐨', { matchCase: true });
        const replaced = doc.replace('cat', 'dog', { all: true, wholeWord: true });
        return { words, folded, cased, replaced, text: doc.text };`),
    ).toEqual({
      words: [[12, 15, 'cat']],
      folded: [[16, 18, '𐐀']],
      cased: [],
      replaced: 1,
      text: '𐐀cat cat𐐀 dog 𐐀',
    });
  });

  test('replace all resolves a marked run once for thousands of matches', async () => {
    const count = 4_000;
    const sheet = 'doc-1';
    const { run, book, host } = world([
      {
        id: 'first',
        style: 'Normal',
        runs: [
          { text: 'x '.repeat(count), bold: true },
          { text: 'x', italic: true },
        ],
      },
      { id: 'second', style: 'Normal', runs: [{ text: 'x', underline: true }] },
    ]);
    const doc = book.doc(sheet);
    const firstRun = bodyParagraphs(doc.blocks)[0]?.runs?.[0];
    if (firstRun === undefined) throw new Error('Missing marked run');
    let markReads = 0;
    Object.defineProperty(firstRun, 'bold', {
      get() {
        markReads++;
        return true;
      },
    });
    vi.spyOn(book, 'doc').mockReturnValue(doc);
    // Measure the SDK's operation generation separately from applying the ops in the engine.
    const change = vi.spyOn(host, 'change').mockReturnValue([]);
    expect(await run(`${open} return doc.replace('x', 'ab', { all: true });`)).toBe(count + 2);
    const ops = change.mock.calls[0]?.[1] ?? [];
    const pair = (paragraph: string, at: number, marks: Marks): Op[] => [
      { type: 'deleteText', sheet, paragraph, from: at, to: at + 1 },
      { type: 'insertText', sheet, paragraph, at, text: 'ab', marks },
    ];
    expect(ops).toHaveLength(2 * (count + 2));
    expect(ops.slice(0, 6)).toEqual([
      ...pair('second', 0, { underline: true }),
      ...pair('first', count * 2, { italic: true }),
      ...pair('first', (count - 1) * 2, { bold: true }),
    ]);
    expect(ops.slice(-2)).toEqual(pair('first', 0, { bold: true }));
    expect(markReads).toBe(1);
  });

  test('replace takes the marks of what it replaces; more than one is refused without all', async () => {
    const { run, book } = world();
    await expect(run(`${open} doc.replace('March', 'April');`)).rejects.toThrow(
      '"March" is in the document 2 times: give more of it, so that it is there once, or { all: true } to replace each.',
    );
    const result = await run(`${open}
      return [doc.replace('March', 'April', { all: true }), doc.replace('Ada', 'Grace'), doc.replace('nothing', 'x')];`);
    expect(result).toEqual([2, 1, 0]);
    expect(bodyParagraphs(book.doc('doc-1').blocks)[1]?.runs).toEqual([
      { text: 'We ship in ' },
      { text: 'April', bold: true },
      { text: '.' },
    ]);
    expect(texts(book)[6]).toBe('Ask Grace about April.');
  });

  test('a found range changed after the text before it moved is refused, saying what to do', async () => {
    const { run } = world();
    await expect(
      run(`${open}
        const [a, b] = doc.find('a', { matchCase: true });
        a.replace('aaa');
        b.replace('x');`),
    ).rejects.toThrow('is not where it was found any more');
  });
});

describe('[AGENTS-DOCS-008] describing a document', () => {
  test("its words, paragraphs, headings and first paragraphs; the workbook's describe has it", async () => {
    const { run } = world();
    const result = (await run(
      `${open} return [doc.describe(), wb.describe().tabs[1]];`,
    )) as unknown[];
    expect(result[0]).toEqual({
      name: 'Memo',
      kind: 'doc',
      hidden: false,
      paragraphs: 7,
      words: 15,
      outline: [
        { index: 0, style: 'Title', text: 'Launch plan' },
        { index: 2, style: 'Heading 1', text: 'Goals' },
      ],
      first: ['Launch plan', 'We ship in **March**.', '# Goals', '1. Fast', '2. Cheap'],
    });
    expect(result[1]).toEqual(result[0]);
  });
});

describe('[AGENTS-DOCS-012] help for documents', () => {
  test("help('docs') is the guide; the interfaces and run's description name documents", async () => {
    const { run } = world();
    expect(await run(`return help('docs');`)).toBe(guide('docs'));
    expect(guide('docs')).toMatch(/^# Writing a document\n/);
    expect(help()).toContain('docs');
    expect(help('Doc')).toMatch(/^\/\*\*[\s\S]*interface Doc extends Tab \{/);
    expect(help('Paragraph.insertParagraphAfter')).toContain('insertParagraphAfter(text: string');
    expect(guide('run')).toContain("help('docs')");
    expect(guide('run')).toContain('addDoc(name, {markdown?})');
  });
});

describe('[AGENTS-DOCS-009] a page reads a document', () => {
  test('its text, Markdown and paragraphs, each read awaited; it changes none', async () => {
    const book = bookOf({ Data: [] });
    book.apply({ type: 'addTab', id: 'doc-1', name: 'Memo', kind: 'doc' });
    book.apply({ type: 'setDoc', sheet: 'doc-1', paragraphs: MEMO.slice(0, 4) });
    const { run } = pageWorld(book);
    const result = await run(`
      const memo = workbook.doc('Memo');
      const paragraphs = await memo.paragraphs;
      return {
        name: memo.name,
        text: await memo.text,
        markdown: await memo.markdown,
        last: paragraphs.slice(2).map((p) => [p.id, p.index, p.style, p.text, p.label, p.markdown]),
        runs: paragraphs[1].runs,
        list: paragraphs[3].list,
      };
    `);
    expect(result).toEqual({
      name: 'Memo',
      text: 'Launch plan\nWe ship in March.\nGoals\nFast',
      markdown: 'Launch plan\n\nWe ship in **March**.\n\n# Goals\n\n1. Fast',
      last: [
        ['goals', 2, 'Heading 1', 'Goals', null, '# Goals'],
        ['g1', 3, 'Normal', 'Fast', '1.', '1. Fast'],
      ],
      runs: [{ text: 'We ship in ' }, { text: 'March', bold: true }, { text: '.' }],
      list: { kind: 'number', level: 0 },
    });
    await expect(run(`workbook.doc('Memo').setMarkdown('x');`)).rejects.toThrow(
      "PageDoc has no setMarkdown: a page reads a document's text, markdown and paragraphs, and changes no document.",
    );
    await expect(run(`await workbook.doc('Data').text;`)).rejects.toThrow(
      '"Data" is a sheet, not a document.',
    );
  });
});

describe('Phase 3 documents', () => {
  test('inserting Markdown puts tables and contents at body boundaries and returns only paragraphs', async () => {
    const { run, book } = world();
    const md = '| A | B |\n| --- | --- |\n| One | Two |\n\n[TOC]\n\n\\pagebreak\n\n## Extra';
    expect(
      await run(`${open}
        const inserted = doc.insertMarkdown(${JSON.stringify(md)}, { before: doc.paragraph(1) });
        doc.insertTable([['Between']], { before: inserted[0] });
        doc.insertMarkdown('[TOC]');
        doc.appendParagraph('Last');
        return inserted.map(p => p.text);`),
    ).toEqual(['Extra']);
    const blocks = book.doc('doc-1').blocks;
    expect(blocks.slice(0, 6).map((b) => b.kind)).toEqual([
      'paragraph',
      'table',
      'toc',
      'table',
      'paragraph',
      'paragraph',
    ]);
    expect(blocks[4]).toMatchObject({ style: 'Heading 2', pageBreakBefore: true });
    expect(blocks.at(-2)?.kind).toBe('toc');
    expect(blocks.at(-1)).toMatchObject({ runs: [{ text: 'Last' }] });
  });

  test('the page, header and footer survive a body edit; fields and literal braces round trip', async () => {
    const { run, book } = world();
    const footer = 'Page **{page}** of {pages}. Literally \\{page}.';
    expect(
      await run(`${open}
        doc.setPage({ size: { width: 500, height: 700 }, orientation: 'landscape' });
        doc.setPage({ margins: { bottom: 50 }, color: '#EDEDED' });
        doc.setHeader('**Internal**');
        doc.setFooter(${JSON.stringify(footer)});
        doc.setMarkdown('Revised body');
        return [doc.page, doc.header, doc.footer];`),
    ).toEqual([
      {
        size: { width: 500, height: 700 },
        orientation: 'landscape',
        color: '#EDEDED',
        columns: { count: 1, spacing: 36 },
        margins: { top: 72, right: 72, bottom: 50, left: 72 },
      },
      '**Internal**',
      footer,
    ]);
    const doc = book.doc('doc-1');
    expect(doc.header?.[0]?.style).toBe('Header');
    expect(doc.footer?.[0]?.style).toBe('Footer');
    expect(doc.footer?.[0]?.runs).toEqual([
      { text: 'Page ' },
      { text: '\uFFFC', bold: true, object: { kind: 'page' } },
      { text: ' of ' },
      { text: '\uFFFC', object: { kind: 'pages' } },
      { text: '. Literally {page}.' },
    ]);
    await run(`${open}
      doc.setHeader('');
      doc.setFooter('');
      doc.setPage({ orientation: 'portrait', color: null });`);
    expect(book.doc('doc-1')).toMatchObject({
      header: [],
      footer: [],
      page: { width: 500, height: 700 },
    });
    expect(book.doc('doc-1').page.color).toBeUndefined();
  });

  test('[AGENTS-DOCS-015] column setup and Markdown breaks survive a body rewrite', async () => {
    const { run } = world();
    const markdown = 'First\n\n\\columnbreak\n\nSecond';
    const columns = { count: 2, spacing: 24, widths: [180, 264], line: true };
    expect(
      await run(`${open}
      doc.setPage({columns: ${JSON.stringify(columns)}});
      doc.setMarkdown(${JSON.stringify(markdown)});
      doc.setMarkdown(doc.markdown);
      return [doc.page.columns, doc.markdown];`),
    ).toEqual([columns, markdown]);
    expect(
      await run(`${open}
      doc.paragraph(1).insertParagraphAfter('Continued');
      return doc.markdown;`),
    ).toBe(markdown + '\n\nContinued');
  });

  test('the Markdown list follows the engine numbering across blocks and a page break', async () => {
    const { run, book } = world();
    const markdown =
      '1. First\n\n[TOC]\n\n   1. Nested\n\n\\pagebreak\n\n2. Second\n\n| Table |\n| --- |\n\n3. Third';
    expect(
      await run(`${open}
      doc.setMarkdown(${JSON.stringify(markdown)});
      return doc.markdown;`),
    ).toBe(markdown);
    expect(bodyParagraphs(book.doc('doc-1').blocks).map((p) => p.label)).toEqual([
      '1.',
      'a.',
      '2.',
      '3.',
    ]);
  });

  test('deleting the last body paragraph still empties it beside a table', async () => {
    const { run } = world([{ id: 'title', style: 'Title', runs: [{ text: 'Review' }] }]);
    expect(
      await run(`${open}
      const p = doc.paragraph(0);
      doc.insertTable([['Data']]);
      p.delete();
      return [p.id, p.text, p.style, doc.tables.length];`),
    ).toEqual(['title', '', 'Normal', 1]);
  });

  test('the table grid respects merged cells, then removing the last row removes the handle', async () => {
    const { run, book } = world([{ id: 'blank', style: 'Normal' }]);
    const id = (await run(`${open}
      return doc.insertTable([['North', ''], ['', ''], ['South', '']], { widths: [110, 90] }).id;`)) as string;
    const block = book.doc('doc-1').blocks[0];
    if (block?.kind !== 'table') throw new Error('Expected only a table');
    const from = block.rows[0]?.cells[0]?.id;
    const to = block.rows[1]?.cells[1]?.id;
    if (from === undefined || to === undefined) throw new Error('Missing cells to merge');
    book.apply({ type: 'mergeTableCells', sheet: 'doc-1', table: id, from, to });
    expect(
      await run(`${open}
      const table = doc.tables[0];
      table.insertRows(1);
      table.insertColumns(1);
      table.setCellText(2, 2, 'Combined\\nSecond line');
      table.setCellText(3, 1, 'New');
      table.removeColumns(2);
      table.removeRows(1);
      return [table.rows, table.widths, table.style];`),
    ).toEqual([
      [
        ['Combined\nSecond line', ''],
        ['', ''],
        ['South', 'New'],
      ],
      [110, 110],
      'Table Grid',
    ]);
    expect(
      await run(`${open}
      const table = doc.tables[0]; table.removeRows(0, 3); return doc.paragraph(0).text;`),
    ).toBe('');
    await expect(
      run(`${open}
      const table = doc.insertTable([['Last']]); table.removeColumns(0); return table.rows;`),
    ).rejects.toThrow('The table is not in the document any more');
  });

  test('[AGENTS-DOCS-021] sheet tables read as current Markdown and survive a surrounding edit', async () => {
    const { run, book } = world([{ id: 'title', style: 'Normal', runs: [{ text: 'Summary' }] }]);
    const result = await run(`${open}
      doc.insertSheetTable('Data!A1:A2', {after:doc.paragraph(0), formatting:false});
      wb.range('Data!A1').setValues('Region');
      doc.setMarkdown(doc.markdown.replace('Summary','Report'));
      wb.range('Data!A2').setValues('West');
      return doc.markdown;`);
    expect(result).toBe('Report\n\n| Region |\n| --- |\n| West |');
    expect(book.doc('doc-1').blocks[1]).toMatchObject({ kind: 'sheetTable', formatting: false });
  });

  test('live values keep their fields in an unchanged paragraph and a link can be cleared', async () => {
    const { run, book } = world([{ id: 'title', style: 'Normal', runs: [{ text: 'Region: ' }] }]);
    expect(
      await run(`${open}
      const p = doc.paragraph(0);
      p.insertCellValue(p.text.length, 'data!$A$2');
      p.setLink(0, 6, 'https://example.com/a(b)');
      doc.appendParagraph('Tail');
      doc.setMarkdown(doc.markdown.replace('Tail', 'Edited tail'));
      const linked = doc.markdown;
      p.setLink(0, 6, null);
      wb.range('Data!A2').setValues('US');
      return [linked, doc.markdown, p.text, p.runs.at(-1).object];`),
    ).toEqual([
      '[Region](https://example.com/a\\(b\\)): EU\n\nEdited tail',
      'Region: US\n\nEdited tail',
      'Region: \uFFFC',
      { kind: 'cell', ref: 'Data!A2' },
    ]);
    await expect(run(`${open} doc.paragraph(0).insertCellValue(0, 'Data!A1:A2');`)).rejects.toThrow(
      'Give one cell with its sheet',
    );
    expect(book.doc('doc-1').blocks[0]?.id).toBe('title');
  });

  test('pictures read with a local reference and body page fields follow explicit breaks', async () => {
    const { run, book } = world([
      { id: 'picture', style: 'Normal', runs: [{ text: 'Figure: ' }] },
      {
        id: 'numbers',
        style: 'Normal',
        pageBreakBefore: true,
        runs: [
          { text: '\uFFFC', object: { kind: 'page' } },
          { text: ' of ' },
          { text: '\uFFFC', object: { kind: 'pages' } },
        ],
      },
    ]);
    const picture = {
      kind: 'picture',
      format: 'gif',
      bytes: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
      width: 12,
      height: 8,
      alt: 'A pixel [detail]',
    } as const;
    book.apply({
      type: 'insertText',
      sheet: 'doc-1',
      paragraph: 'picture',
      at: 8,
      text: '\uFFFC',
      marks: { object: picture },
    });
    expect(
      await run(`${open}
      const before = doc.markdown;
      doc.setMarkdown(before.replace('Figure:', 'Figure updated:') + '\\n\\n![External](https://example.com/a.png)');
      return [before, doc.markdown];`),
    ).toEqual([
      'Figure: ![A pixel \\[detail\\]](picture:picture:1)\n\n\\pagebreak\n\n2 of 2',
      'Figure updated: ![A pixel \\[detail\\]](picture:picture:1)\n\n\\pagebreak\n\n2 of 2',
    ]);
    expect(bodyParagraphs(book.doc('doc-1').blocks)[0]?.runs?.[1]?.object).toEqual(picture);
  });

  test('changing a note definition leaves the referencing table and its settings in place', async () => {
    const { run, book } = world();
    const md = '| Result |\n| --- |\n| Current[^source] |\n\n[^source]: First';
    await run(`${open} doc.setMarkdown(${JSON.stringify(md)});`);
    const block = book.doc('doc-1').blocks[0];
    if (block?.kind !== 'table') throw new Error('Expected the table');
    book.apply({
      type: 'setTable',
      sheet: 'doc-1',
      table: block.id,
      settings: { columns: [100], style: 'Grid Table 1 Light' },
    });
    const styled = book.doc('doc-1').blocks[0];
    expect(
      await run(`${open}
      doc.setMarkdown(doc.markdown.replace('First', 'Revised'));
      return doc.markdown;`),
    ).toBe('| Result |\n| --- |\n| Current[^1] |\n\n[^1]: Revised');
    expect(book.doc('doc-1').blocks[0]).toEqual(styled);
  });

  test('editing a note definition keeps its reference and can be undone', async () => {
    const { run, book, ops } = world();
    const first = 'See this[^a].\n\n[^a]: First\n    Second';
    await run(`${open} doc.setMarkdown(${JSON.stringify(first)});`);
    const before = book.doc('doc-1');
    using copy = Workbook.fromJson(book.toJson());
    expect(
      await run(`${open}
      doc.setMarkdown(doc.markdown.replace('Second', '**Revised**'));
      return doc.markdown;`),
    ).toBe('See this[^1].\n\n[^1]: First\n    **Revised**');
    expect(book.doc('doc-1').notes).toHaveLength(1);
    const applied = copy.applyEnvelope({
      id: 'notes',
      device: 'test',
      count: 1,
      time: { unixMs: NOW, utcOffsetMinutes: 0 },
      author: { id: 'test', name: 'Test' },
      engine: engineVersion(),
      ops: ops('book-1'),
    });
    for (const reverse of applied.reverse) copy.apply(reverse);
    expect(copy.doc('doc-1')).toEqual(before);
  });
});

function reviewParagraph(id: string, text: string): Paragraph {
  return { id, style: 'Normal', runs: text === '' ? [] : [{ text }] };
}

describe('document review in scripts', () => {
  test('suggests successive Markdown and paragraph edits without changing earlier marks', async () => {
    const { run, book } = world([reviewParagraph('p', 'Send a draft on Monday.')]);
    expect(
      await run(`${open}
      const p = doc.paragraph(0);
      doc.suggesting = true;
      doc.setMarkdown('Send a **report** on Monday.');
      const first = doc.suggestions.map(s => s.id);
      doc.setMarkdown(doc.markdown);
      doc.setMarkdown(doc.markdown.replace('Monday', 'Tuesday'));
      p.setText(p.text.replace('draft', '').replace('Monday', '').replace('Tuesday', 'Friday'));
      return [doc.text, doc.markdown, first.every(id => doc.suggestions.some(s => s.id === id))];
    `),
    ).toEqual(['Send a report on Friday.', 'Send a **report** on Friday.', true]);
    expect(book.doc('doc-1').blocks).toMatchObject([
      {
        id: 'p',
        runs: expect.arrayContaining([
          expect.objectContaining({
            text: 'draft',
            deleted: expect.objectContaining({ author: 'Agent', time: NOW }),
          }),
          expect.objectContaining({
            text: 'Friday',
            inserted: expect.objectContaining({ author: 'Agent', time: NOW }),
          }),
        ]),
      },
    ]);
  });

  test('ordinary edits resume when suggesting is off, and find skips text already marked deleted', async () => {
    const { run } = world([reviewParagraph('p', '🚀 old old')]);
    expect(
      await run(`${open}
      doc.suggesting = true;
      doc.replace('old', 'new', { all: true });
      const spans = doc.suggestions;
      const count = doc.find('old').length;
      doc.suggesting = false;
      doc.paragraph(0).insertText(0, 'Go ', {});
      doc.acceptSuggestions([]);
      const afterEmpty = doc.suggestions.length;
      doc.rejectSuggestions();
      return [spans.map(s => [s.kind, s.text, s.from, s.to]), count, afterEmpty, doc.text];
    `),
    ).toEqual([
      [
        ['insert', 'new', 3, 6],
        ['delete', 'old', 6, 9],
        ['insert', 'new', 10, 13],
        ['delete', 'old', 13, 16],
      ],
      0,
      4,
      'Go 🚀 old old',
    ]);
  });

  test('suggests paragraph insertion and deletion, including breaks in the accepted view', async () => {
    const { run } = world([
      reviewParagraph('a', 'Alpha'),
      reviewParagraph('b', 'Beta'),
      reviewParagraph('c', 'Gamma'),
    ]);
    expect(
      await run(`${open}
      doc.suggesting = true;
      const [prefix] = doc.insertMarkdown('**Start**', { before: 0 });
      const tail = doc.appendParagraph('End');
      const inner = doc.paragraph(1).insertParagraphAfter('Between', { style: 'Quote' });
      const first = [prefix.text, tail.text, inner.style, doc.text];
      doc.rejectSuggestions();
      const restored = doc.text;
      doc.paragraph(1).delete();
      doc.paragraph(2).delete();
      const removed = [doc.text, doc.suggestions.filter(s => s.text === '\\n').length];
      doc.acceptSuggestions();
      return [first, restored, removed, doc.text];
    `),
    ).toEqual([
      ['Start', 'End', 'Quote', 'Start\nAlpha\nBetween\nBeta\nGamma\nEnd'],
      'Alpha\nBeta\nGamma',
      ['Alpha', 2],
      'Alpha',
    ]);
  });

  test('suggests multi-paragraph Markdown on a blank document and can reject it whole', async () => {
    const { run } = world([reviewParagraph('p', '')]);
    expect(
      await run(`${open}
      doc.suggesting = true;
      doc.setMarkdown('First\\n\\n## Second');
      const preview = [doc.text, doc.markdown, new Set(doc.suggestions.map(s => s.id)).size];
      doc.rejectSuggestions();
      return [preview, doc.text, doc.paragraphs.length];
    `),
    ).toEqual([['First\nSecond', 'First\n\n## Second', 1], '', 1]);
  });

  test('a structural Markdown write is refused without retaining preceding edits', async () => {
    const { run, ops } = world([reviewParagraph('p', 'Before')]);
    await expect(
      run(`${open}
      doc.suggesting = true;
      doc.setMarkdown('After\\n\\n[TOC]');
    `),
    ).rejects.toThrow('cannot be suggested');
    expect(ops('book-1')).toEqual([]);
    expect(await run(`${open} return doc.text;`)).toBe('Before');
  });

  test('comment anchors follow editing and report a deleted range after review', async () => {
    const { run, ops } = world([reviewParagraph('p', '🚀 Draft')]);
    expect(
      await run(`${open}
      const p = doc.paragraph(0);
      doc.suggesting = true;
      const thread = p.comment(3, 8, 'Check this wording');
      p.range(3, 8).delete();
      const pending = thread.at;
      doc.acceptSuggestions();
      thread.reply('Removed it');
      thread.resolve();
      return [pending, doc.comments[0]];
    `),
    ).toMatchObject([
      {
        from: { paragraph: 'p', at: 3 },
        to: { paragraph: 'p', at: 8 },
        text: 'Draft',
        deleted: false,
      },
      {
        at: {
          from: { paragraph: 'p', at: 3 },
          to: { paragraph: 'p', at: 3 },
          text: '',
          deleted: true,
        },
        resolved: true,
        messages: [
          { author: 'Agent', text: 'Check this wording', time: new Date(NOW).toISOString() },
          { author: 'Agent', text: 'Removed it', time: new Date(NOW).toISOString() },
        ],
      },
    ]);
    expect(ops('book-1').map((op) => op.type)).toEqual([
      'addComment',
      'formatText',
      'acceptSuggestions',
      'replyComment',
      'resolveThread',
    ]);
  });

  test('quotes an existing cross-paragraph comment and checks new offsets in UTF-16', async () => {
    const { book, run } = world([reviewParagraph('a', '🚀 Alpha'), reviewParagraph('b', 'Beta')]);
    book.apply({
      type: 'addComment',
      sheet: 'doc-1',
      id: 'existing',
      author: 'Ada',
      text: 'Check',
      at: NOW,
      from: { paragraph: 'a', at: 3 },
      to: { paragraph: 'b', at: 2 },
    });
    expect(await run(`${open} return doc.comments[0].at.text;`)).toBe('Alpha\nBe');
    await expect(run(`${open} doc.paragraph(0).comment(1, 3, 'Split');`)).rejects.toThrow(/UTF-16/);
    await expect(run(`${open} doc.paragraph(0).comment(5, 3, 'Backward');`)).rejects.toThrow(
      'before from',
    );
  });
});

test('workbook.ops suggests document edits in a batch with sheet edits', async () => {
  const { run, ops } = world([{ id: 'p', style: 'Normal', runs: [{ text: 'old' }] }]);
  expect(
    await run(`${open}
    doc.suggesting = true;
    wb.ops([
      { type: 'setCell', sheet: 'Data', row: 1, col: 0, input: 'US' },
      { type: 'deleteText', sheet: 'Memo', paragraph: 'p', from: 0, to: 3 },
      { type: 'insertText', sheet: 'Memo', paragraph: 'p', at: 0, text: 'new' },
    ]);
    const preview = doc.text;
    doc.rejectSuggestions();
    return [preview, doc.text, wb.range('Data!A2').values];
  `),
  ).toEqual(['new', 'old', [['US']]]);
  expect(ops('book-1').map((op) => op.type)).toEqual([
    'setCell',
    'formatText',
    'insertText',
    'rejectSuggestions',
  ]);
});

test('suggests text in an existing header and table cell', async () => {
  const { run } = world();
  expect(
    await run(`${open}
    doc.setHeader('Header');
    const table = doc.insertTable([['Draft']]);
    doc.suggesting = true;
    doc.setHeader('Revised header');
    table.setCellText(0, 0, 'Final');
    const tracked = doc.suggestions.map(s => [s.kind, s.text]);
    const preview = doc.markdown;
    doc.rejectSuggestions();
    return [preview.includes('Final'), preview.includes('Draft'), tracked, doc.header, table.rows];
  `),
  ).toEqual([
    true,
    false,
    [
      ['insert', 'Final'],
      ['delete', 'Draft'],
      ['insert', 'Revised header'],
      ['delete', 'Header'],
    ],
    'Header',
    [['Draft']],
  ]);
});

test('the accepted preview still resolves live cells and applies formatting immediately', async () => {
  const { run } = world([reviewParagraph('p', 'draft ')]);
  expect(
    await run(`${open}
    const p = doc.paragraph(0);
    p.insertCellValue(p.text.length, 'Data!A2');
    doc.suggesting = true;
    p.formatText(0, 5, { bold: true });
    const before = doc.suggestions.length;
    doc.replace('draft', 'final', { wholeWord: true });
    p.appendText(' now');
    const preview = doc.markdown;
    doc.suggesting = false;
    p.appendText('!');
    const direct = doc.markdown;
    doc.rejectSuggestions();
    return [before, preview, direct, doc.markdown];
  `),
  ).toEqual([0, '**final** EU now', '**final** EU now!', '**draft** EU!']);
});
