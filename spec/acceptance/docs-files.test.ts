// The acceptance tests of spec/docs/files.md that the engine answers: a document written as a
// Word file (.docx), and a .docx read into one.

import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import {
  CoreError,
  type Doc,
  docFromDocx,
  type Paragraph,
  Workbook,
} from '../../packages/core/src/index.ts';

const DOC = 'doc-1';

function book(paragraphs: Paragraph[]): Workbook {
  const workbook = Workbook.create();
  workbook.apply({ type: 'addTab', id: DOC, name: 'Memo', kind: 'doc' });
  workbook.apply({ type: 'setDoc', sheet: DOC, paragraphs });
  return workbook;
}

/** The parts of a zip whose parts are stored, as a .docx written here is: name and text. */
function parts(zip: Uint8Array): Map<string, string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const found = new Map<string, string>();
  let at = 0;
  // Local headers, one after the other, until the central directory.
  while (view.getUint32(at, true) === 0x04034b50) {
    expect(view.getUint16(at + 8, true), 'stored').toBe(0);
    // 1980-01-01 00:00, as MS-DOS writes it.
    expect([view.getUint16(at + 10, true), view.getUint16(at + 12, true)]).toEqual([0, 0x21]);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extra = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(zip.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extra;
    found.set(name, new TextDecoder().decode(zip.subarray(start, start + size)));
    at = start + size;
  }
  expect(view.getUint32(at, true), 'the central directory').toBe(0x02014b50);
  return found;
}

const everything: Paragraph[] = [
  { id: 'p1', style: 'Title', runs: [{ text: 'Plan' }] },
  { id: 'p2', style: 'Heading 1', runs: [{ text: 'Goals & <aims>' }] },
  {
    id: 'p3',
    style: 'Normal',
    align: 'justify',
    indentLeft: 18,
    indentFirst: -9,
    spaceBefore: 6,
    spaceAfter: 0,
    lineSpacing: 1.15,
    runs: [
      { text: 'b', bold: true },
      { text: 'i', italic: true },
      { text: 'u', underline: true },
      { text: 's', strike: true },
      { text: '2', script: 'sub' },
      { text: '3', script: 'super' },
      { text: 'Georgia', font: 'Georgia', size: 13.5 },
      { text: 'red', color: '#C00000' },
      { text: 'yellow', highlight: '#FFFF00' },
      { text: 'peach', highlight: '#FFDAB9' },
      { text: 'not bold', bold: false },
    ],
  },
  { id: 'p4', style: 'Quote', align: 'right', indentRight: 36, runs: [{ text: 'Said.' }] },
  { id: 'p5', style: 'No Spacing', runs: [] },
  { id: 'p6', style: 'Subtitle', runs: [{ text: 'sub' }] },
  { id: 'p7', style: 'Normal', list: { kind: 'bullet', level: 0 }, runs: [{ text: 'a' }] },
  {
    id: 'p8',
    style: 'Normal',
    list: { kind: 'bullet', level: 1, bullet: '✓' },
    runs: [{ text: 'b' }],
  },
  { id: 'p9', style: 'Normal', list: { kind: 'number', level: 0 }, runs: [{ text: 'one' }] },
  {
    id: 'p10',
    style: 'Normal',
    list: { kind: 'number', level: 1, format: 'a)' },
    runs: [{ text: 'one a' }],
  },
  { id: 'p11', style: 'Normal', list: { kind: 'number', level: 0 }, runs: [{ text: 'two' }] },
  { id: 'p12', style: 'Normal', runs: [{ text: 'between' }] },
  {
    id: 'p13',
    style: 'Heading 2',
    list: { kind: 'number', level: 0, format: 'I.' },
    runs: [{ text: 'one again, as I.' }],
  },
];

describe('[DOCS-FILE-001] the file', () => {
  test("a zip of Word's parts, stored, the same for the same document", () => {
    using workbook = book(everything);
    const docx = workbook.docx(DOC);
    expect([...parts(docx).keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'word/document.xml',
      'word/styles.xml',
      'word/numbering.xml',
      'word/settings.xml',
      'word/fontTable.xml',
      'word/_rels/document.xml.rels',
    ]);
    expect(workbook.docx(DOC)).toEqual(docx);
    const files = parts(docx);
    expect(files.get('docProps/core.xml')).toContain('<dc:title>Memo</dc:title>');
    expect(files.get('docProps/app.xml')).toContain('<Application>Usual Office</Application>');
    expect(files.get('word/settings.xml')).toContain('w:name="compatibilityMode"');
    expect(files.get('[Content_Types].xml')).toContain(
      'PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"',
    );
  });

  test('only a document is written as one', () => {
    using workbook = book(everything);
    expect(() => workbook.docx('sheet-1')).toThrow(expect.objectContaining({ code: 'not_a_doc' }));
    expect(() => workbook.docx('none')).toThrow(expect.objectContaining({ code: 'unknown_sheet' }));
  });
});

describe('[DOCS-FILE-002] its styles', () => {
  test("Word's IDs and names, with their looks, and Calibri 11 by default", () => {
    using workbook = book(everything);
    const styles = parts(workbook.docx(DOC)).get('word/styles.xml') ?? '';
    for (const [id, name] of [
      ['Normal', 'Normal'],
      ['NoSpacing', 'No Spacing'],
      ['Heading1', 'heading 1'],
      ['Heading6', 'heading 6'],
      ['Title', 'Title'],
      ['Subtitle', 'Subtitle'],
      ['Quote', 'Quote'],
    ]) {
      expect(styles).toContain(`w:styleId="${id}"><w:name w:val="${name}"/>`);
    }
    // Heading 1: Calibri Light 16 (32 half-points), #2F5496, 12 points before (240 twips).
    const heading = /<w:style [^>]*w:styleId="Heading1">.*?<\/w:style>/.exec(styles)?.[0] ?? '';
    expect(heading).toContain('w:ascii="Calibri Light"');
    expect(heading).toContain('<w:sz w:val="32"/>');
    expect(heading).toContain('<w:color w:val="2F5496"/>');
    expect(heading).toContain('w:before="240"');
    const defaults = /<w:docDefaults>.*?<\/w:docDefaults>/.exec(styles)?.[0] ?? '';
    expect(defaults).toContain('w:ascii="Calibri"');
    expect(defaults).toContain('<w:sz w:val="22"/>');
    expect(defaults).toContain('w:after="160" w:line="259" w:lineRule="auto"');
    const document = parts(workbook.docx(DOC)).get('word/document.xml') ?? '';
    expect(document).toContain('<w:pStyle w:val="Heading1"/>');
    expect(document).not.toContain('<w:pStyle w:val="Normal"/>');
  });
});

describe('[DOCS-FILE-003] its paragraphs and page', () => {
  test("marks and settings in Word's units; a highlight Word has by name, others as shading", () => {
    using workbook = book(everything);
    const document = parts(workbook.docx(DOC)).get('word/document.xml') ?? '';
    expect(document).toContain('Goals &amp; &lt;aims&gt;');
    for (const xml of [
      '<w:b/>',
      '<w:i/>',
      '<w:u w:val="single"/>',
      '<w:strike/>',
      '<w:vertAlign w:val="subscript"/>',
      '<w:vertAlign w:val="superscript"/>',
      '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Georgia"/>',
      '<w:sz w:val="27"/>',
      '<w:color w:val="C00000"/>',
      '<w:highlight w:val="yellow"/>',
      '<w:shd w:val="clear" w:color="auto" w:fill="FFDAB9"/>',
      '<w:b w:val="0"/>',
      '<w:jc w:val="both"/>',
      '<w:ind w:left="360" w:hanging="180"/>',
      '<w:spacing w:before="120" w:after="0" w:line="276" w:lineRule="auto"/>',
      '<w:ind w:right="720"/><w:jc w:val="right"/>',
      // Letter, with 1 inch margins.
      '<w:pgSz w:w="12240" w:h="15840"/>',
      '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"',
    ]) {
      expect(document).toContain(xml);
    }
  });

  test('a page wider than tall is landscape', () => {
    using workbook = Workbook.fromDoc(DOC, 'Wide', {
      page: { width: 792, height: 612, margins: { top: 36, right: 36, bottom: 36, left: 36 } },
      blocks: [{ kind: 'paragraph', id: 'p1', style: 'Normal', runs: [] }],
      header: [],
      footer: [],
      notes: [],
    });
    const document = parts(workbook.docx(DOC)).get('word/document.xml') ?? '';
    expect(document).toContain('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>');
    expect(document).toContain('<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"');
  });
});

describe('[DOCS-FILE-004] its lists', () => {
  test('each level shows what the document shows, indented 36 points a level', () => {
    using workbook = book(everything);
    const numbering = parts(workbook.docx(DOC)).get('word/numbering.xml') ?? '';
    expect(numbering).toContain('<w:numFmt w:val="bullet"/><w:lvlText w:val="✓"/>');
    expect(numbering).toContain('<w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/>');
    expect(numbering).toContain('<w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1."/>');
    expect(numbering).toContain('<w:ind w:left="1440" w:hanging="360"/>');
  });

  test('a list started again after a paragraph in no list is one Word starts again', () => {
    using workbook = book(everything);
    const numbering = parts(workbook.docx(DOC)).get('word/numbering.xml') ?? '';
    // "one", "two", then "between", then "one again": Word would count on to 3; it is a list
    // of its own, starting at 1.
    expect(numbering.match(/<w:num w:numId=/g)?.length).toBeGreaterThan(1);
    const document = parts(workbook.docx(DOC)).get('word/document.xml') ?? '';
    const lists = [...document.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
    // p9, p10 and p11 are in one list; p13 is not in theirs.
    expect(lists[2]).toBe(lists[4]);
    expect(lists[5]).not.toBe(lists[2]);
  });
});

describe('[DOCS-FILE-005] reading it', () => {
  test('a document as setDoc takes one, with IDs p1, p2, …; and a workbook of it', () => {
    using written = book(everything);
    const read = docFromDocx(written.docx(DOC));
    expect(read.doc.blocks.map((p) => p.id)).toEqual(everything.map((_, i) => `p${i + 1}`));
    using opened = Workbook.fromDoc('d', 'Plan', read.doc);
    expect(opened.sheets()).toEqual([
      { id: 'd', name: 'Plan', kind: 'doc', color: null, hidden: false },
    ]);
    using other = book([{ id: 'x', style: 'Normal', runs: [] }]);
    other.apply({ type: 'setDoc', sheet: DOC, blocks: read.doc.blocks });
    expect(other.doc(DOC).blocks).toEqual(opened.doc('d').blocks);
  });

  test('what is not a Word file is refused, saying why', () => {
    for (const bytes of [new Uint8Array(), new TextEncoder().encode('not a zip')]) {
      try {
        docFromDocx(bytes);
        throw new Error('read');
      } catch (error) {
        expect(error).toBeInstanceOf(CoreError);
        expect((error as CoreError).code).toBe('invalid_docx');
        expect((error as CoreError).message).toContain('not a zip');
      }
    }
  });
});

/** `fixtures/word.docx`: a .docx as Word writes one (see `crates/core/tests/docx.rs`). */
function word() {
  const bytes = readFileSync(
    new URL('../../crates/core/tests/fixtures/word.docx', import.meta.url),
  );
  return docFromDocx(new Uint8Array(bytes));
}

describe('[DOCS-FILE-006] what is read', () => {
  test("paragraphs in order, wherever they are, each with its look as Word's", () => {
    const { doc } = word();
    const paragraphs = doc.blocks.flatMap((block) =>
      block.kind === 'paragraph'
        ? [block]
        : block.kind === 'table'
          ? block.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs))
          : [],
    );
    expect(paragraphs.map((p) => (p.runs ?? []).map((r) => r.text).join(''))).toEqual([
      'Project plan',
      'Goals',
      // A tab and a line break as spaces, the field's shown page number, no hidden text.
      'We ship on time and well. Tab then break. Shaded marked page ￼ of the plan, see the site.￼',
      // Both revisions stay available for review.
      'Kept text, removed inserted.',
      'First point',
      'Under it',
      'Under that',
      'Step one',
      'Step one, a',
      'My own style',
      'Cell A1',
      'Cell B1',
      'After the table, with a box.￼',
      'In the text box',
      'Said and done.',
      'Arial heading',
    ]);
    expect(paragraphs.map((p) => p.style)).toEqual([
      'Title',
      'Heading 1',
      ...Array<string>(12).fill('Normal'),
      'Quote',
      'Heading 2',
    ]);
    const marks = paragraphs[2]?.runs?.filter((r) => Object.keys(r).length > 1);
    expect(marks).toEqual([
      { text: 'on time', bold: true },
      // The Emphasis character style, and its own colour.
      { text: 'well', italic: true, color: '#C00000' },
      { text: 'Shaded', highlight: '#FFDAB9' },
      { text: 'marked', highlight: '#00FF00' },
      { text: '￼', object: { kind: 'page' } },
      { text: 'the site', link: 'https://example.com/' },
      { text: '￼', script: 'super', object: { kind: 'note', note: 'footnote1' } },
    ]);
    // A style none of the document's: Normal, with what it set as its own.
    expect(paragraphs[9]).toMatchObject({
      style: 'Normal',
      spaceBefore: 6,
      runs: [{ text: 'My own style', bold: true, color: '#7030A0' }],
    });
    // Its Heading 2 is in Arial: its text says so.
    expect(paragraphs[15]?.runs).toEqual([{ text: 'Arial heading', font: 'Arial' }]);
    // List Paragraph has no space between its own.
    expect(paragraphs.slice(4, 9).map((p) => p.spaceAfter)).toEqual([0, 0, 0, 0, undefined]);
  });
});

describe('[DOCS-FILE-007] its lists and page', () => {
  test("Word's bullets as the characters they show, its numbers in the document's formats", () => {
    const { doc } = word();
    using opened = Workbook.fromDoc(DOC, 'Word', doc);
    const lists = opened
      .doc(DOC)
      .blocks.filter((b) => b.kind === 'paragraph')
      .filter((p) => p.list !== undefined);
    expect(lists.map((p) => [p.list, p.label])).toEqual([
      [{ kind: 'bullet', level: 0 }, '•'],
      [{ kind: 'bullet', level: 1 }, '○'],
      [{ kind: 'bullet', level: 2 }, '▪'],
      [{ kind: 'number', level: 0 }, '1.'],
      [{ kind: 'number', level: 1, format: 'a)' }, 'a)'],
    ]);
  });

  test("the last section's page: A4, 1 inch margins", () => {
    const { doc } = word();
    expect(doc.page).toEqual({
      headerDistance: 35.4,
      footerDistance: 35.4,
      width: 595.3,
      height: 841.9,
      margins: { top: 72, right: 72, bottom: 72, left: 72 },
    } satisfies Doc['page']);
  });
});

describe('[DOCS-FILE-008] what is left out, counted', () => {
  test('each kind of thing a document cannot hold', () => {
    expect(word().leftOut).toEqual({
      pictures: 0,
      tables: 0,
      textBoxes: 1,
      equations: 0,
      notes: 0,
      comments: 0,
      headersAndFooters: 0,
      links: 0,
      trackedChanges: 0,
      breaks: 1,
      styles: 1,
    });
  });
});

describe('[DOCS-FILE-009] the same, there and back', () => {
  test('every paragraph, run, mark, setting, style, list, label and the page', () => {
    using written = Workbook.fromDoc(DOC, 'Memo', {
      page: {
        width: 595.3,
        height: 841.9,
        margins: { top: 54, right: 36.05, bottom: 54, left: 90 },
      },
      blocks: everything.map((p) => ({ kind: 'paragraph', ...p })),
      header: [],
      footer: [],
      notes: [],
    });
    const read = docFromDocx(written.docx(DOC));
    using again = Workbook.fromDoc(DOC, 'Memo', read.doc);
    expect(again.doc(DOC)).toEqual(written.doc(DOC));
    expect(Object.values(read.leftOut).every((n) => n === 0)).toBe(true);
  });
});

const dot =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
const picture = {
  kind: 'picture',
  format: 'png',
  bytes: dot,
  width: 24,
  height: 12,
  alt: 'A & B',
} as const;
const para = (id: string, text: string): Paragraph => ({ id, style: 'Normal', runs: [{ text }] });
const phaseThree: Doc = {
  page: {
    width: 792,
    height: 612,
    margins: { top: 40, right: 50, bottom: 60, left: 70 },
    headerDistance: 18,
    footerDistance: 24,
    color: '#FFDDCC',
    border: { style: 'double', color: '#224466', width: 1.5, offset: 8 },
  },
  blocks: [
    { kind: 'paragraph', ...para('intro', 'Budget'), style: 'Heading 1', pageBreakBefore: true },
    { kind: 'toc', id: 'contents', levels: 2 },
    {
      kind: 'table',
      id: 'table',
      style: 'Grid Table 4 - Accent 1',
      columns: [54, 72, 90],
      align: 'center',
      indent: 9,
      rows: [
        {
          id: 'first',
          header: true,
          height: 22,
          cells: [
            {
              id: 'merged',
              span: 2,
              rowSpan: 2,
              shading: '#AABBCC',
              vAlign: 'middle',
              borders: {
                horizontal: [{ row: 0, col: 0, border: { style: 'dashed', color: '#112233' } }],
                vertical: [],
              },
              paragraphs: [para('cell1', 'Merged')],
            },
            {
              id: 'right',
              paragraphs: [{ ...para('cell2', 'Details'), list: { kind: 'number', level: 0 } }],
            },
          ],
        },
        {
          id: 'second',
          cells: [
            {
              id: 'last',
              paragraphs: [
                { id: 'cell3', style: 'Normal', runs: [{ text: 'Jump', link: '#intro' }] },
              ],
            },
          ],
        },
      ],
    },
    {
      kind: 'paragraph',
      id: 'body',
      style: 'Normal',
      runs: [
        { text: '￼', object: { kind: 'note', note: 'foot' } },
        { text: '￼', object: { kind: 'note', note: 'end' } },
      ],
    },
  ],
  header: [
    {
      id: 'head',
      style: 'Header',
      runs: [
        { text: '￼', object: picture },
        { text: 'site', link: 'https://example.org/a?b=1&c=2', italic: true },
      ],
    },
  ],
  footer: [
    {
      id: 'footline',
      style: 'Footer',
      runs: [
        { text: '￼', object: { kind: 'page' }, bold: true },
        { text: ' of ' },
        { text: '￼', object: { kind: 'pages' } },
      ],
    },
  ],
  notes: [
    { id: 'foot', kind: 'foot', paragraphs: [para('footbody', 'Foot note')] },
    { id: 'end', kind: 'end', paragraphs: [para('endbody', 'End note')] },
  ],
};

function savedParts() {
  using workbook = Workbook.fromDoc(DOC, 'Report', phaseThree);
  return parts(workbook.docx(DOC));
}

test('[DOCS-FILE-012] table grid, merged cells and row settings survive Word', () => {
  const xml = savedParts().get('word/document.xml');
  for (const fragment of [
    '<w:tbl>',
    '<w:gridCol w:w="1080"',
    '<w:gridSpan w:val="2"',
    '<w:vMerge w:val="restart"',
    '<w:tblHeader',
    '<w:tcBorders>',
    'GridTable4-Accent1',
  ])
    expect(xml).toContain(fragment);
  const table = word().doc.blocks.find((b) => b.kind === 'table');
  expect(table).toMatchObject({
    columns: [233.75, 233.75],
    rows: [
      {
        cells: [
          { paragraphs: [{ runs: [{ text: 'Cell A1' }] }] },
          { paragraphs: [{ runs: [{ text: 'Cell B1' }] }] },
        ],
      },
    ],
  });
});

test('[DOCS-FILE-012] each gallery style keeps its Word style name', () => {
  using workbook = Workbook.fromDoc(DOC, 'Gallery', phaseThree);
  for (const { name } of workbook.docTableStyles()) {
    workbook.apply({ type: 'setTable', sheet: DOC, table: 'table', settings: { style: name } });
    const bytes = workbook.docx(DOC);
    expect(parts(bytes).get('word/styles.xml')).toContain('<w:name w:val="' + name + '"/>');
    expect(docFromDocx(bytes).doc.blocks[2]).toMatchObject({ kind: 'table', style: name });
  }
});

test('[DOCS-FILE-013] a picture uses the containing part’s relationships', () => {
  const files = savedParts();
  expect(files.get('word/header1.xml')).toContain('descr="A &amp; B"');
  expect(files.get('word/header1.xml')).toContain('cx="304800" cy="152400"');
  expect(files.get('word/_rels/header1.xml.rels')).toContain('media/image');
  expect(files.get('[Content_Types].xml')).toContain('image/png');
});

test('[DOCS-FILE-014] external links and bookmark destinations', () => {
  const files = savedParts();
  expect(files.get('word/_rels/header1.xml.rels')).toContain('TargetMode="External"');
  expect(files.get('word/header1.xml')).toContain('<w:hyperlink r:id=');
  expect(files.get('word/document.xml')).toContain('<w:bookmarkStart');
});

test('[DOCS-FILE-015] the section references its header and footer', () => {
  const files = savedParts();
  expect(files.get('word/document.xml')).toContain('<w:headerReference');
  expect(files.get('word/document.xml')).toContain('<w:footerReference');
  expect(word().doc.header?.[0]?.runs).toEqual([{ text: 'Header' }]);
});

test('[DOCS-FILE-016] page fields and the current display text of a cell', () => {
  expect(savedParts().get('word/footer1.xml')).toContain('NUMPAGES');
  using workbook = book([
    {
      id: 'p1',
      style: 'Normal',
      runs: [{ text: '￼', bold: true, object: { kind: 'cell', ref: 'Sheet1!A1' } }],
    },
  ]);
  workbook.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '=1/4' });
  workbook.apply({
    type: 'setFormat',
    sheet: 'sheet-1',
    range: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
    format: { numberFormat: { kind: 'percent' } },
  });
  const paragraph = docFromDocx(workbook.docx(DOC)).doc.blocks[0];
  expect(paragraph?.kind === 'paragraph' && paragraph.runs).toEqual([
    { text: '25.00%', bold: true },
  ]);
});

test('[DOCS-FILE-016] a cell whose sheet has gone exports its reference error', () => {
  using workbook = book([
    { id: 'p1', style: 'Normal', runs: [{ text: '￼', object: { kind: 'cell', ref: 'Gone!A1' } }] },
  ]);
  expect(docFromDocx(workbook.docx(DOC)).doc.blocks[0]).toMatchObject({
    runs: [{ text: '#REF!' }],
  });
});

test('[DOCS-FILE-017] notes, references and number formats', () => {
  const files = savedParts();
  for (const kind of ['footnote', 'endnote']) {
    expect(files.get('word/document.xml')).toContain('<w:' + kind + 'Reference');
    expect(files.get('word/' + kind + 's.xml')).toContain('<w:' + kind + 'Ref/>');
  }
  expect([...files.values()].join('')).toContain('w:val="lowerRoman"');
  expect(word().doc.notes?.[0]?.paragraphs[0]?.runs).toEqual([{ text: 'A note.' }]);
});

test('[DOCS-FILE-017] a missing note is reported before saving', () => {
  using workbook = book([
    { id: 'p1', style: 'Normal', runs: [{ text: '￼', object: { kind: 'note', note: 'missing' } }] },
  ]);
  expect(() => workbook.docx(DOC)).toThrow(expect.objectContaining({ code: 'invalid_doc' }));
});

test('[DOCS-FILE-018] page decorations, break and distances', () => {
  const files = savedParts();
  const xml = files.get('word/document.xml');
  for (const value of [
    '<w:pageBreakBefore',
    'w:header="360"',
    'w:footer="480"',
    '<w:pgBorders',
    '<w:background w:color="FFDDCC"',
  ])
    expect(xml).toContain(value);
  expect(files.get('word/settings.xml')).toContain('<w:displayBackgroundShape');
});

test('[DOCS-FILE-019] the contents field caches the heading and restores its levels', () => {
  const xml = savedParts().get('word/document.xml') ?? '';
  expect(xml).toContain('TOC \\o &quot;1-2&quot;');
  expect(xml.match(/>Budget</g)).toHaveLength(2);
});

test('[DOCS-FILE-020] supported blocks, stories, relationships and marks survive a second export', () => {
  using original = Workbook.fromDoc(DOC, 'Report', phaseThree);
  const first = docFromDocx(original.docx(DOC));
  expect(Object.values(first.leftOut).every((n) => n === 0)).toBe(true);
  using imported = Workbook.fromDoc(DOC, 'Report', first.doc);
  const doc = imported.doc(DOC);
  expect(doc.page).toEqual(phaseThree.page);
  expect(doc.blocks[0]).toEqual({ ...phaseThree.blocks[0], id: doc.blocks[0]?.id });
  expect(doc.header?.[0]?.runs).toEqual(phaseThree.header?.[0]?.runs);
  expect(doc.footer?.[0]?.runs).toEqual(phaseThree.footer?.[0]?.runs);
  expect(doc.blocks[1]).toMatchObject({
    kind: 'toc',
    levels: 2,
    entries: [{ paragraph: doc.blocks[0]?.id, level: 1, text: 'Budget' }],
  });
  expect(doc.blocks[2]).toMatchObject({
    kind: 'table',
    align: 'center',
    indent: 9,
    columns: [54, 72, 90],
    style: 'Grid Table 4 - Accent 1',
    rows: [
      {
        header: true,
        height: 22,
        cells: [
          {
            span: 2,
            rowSpan: 2,
            vAlign: 'middle',
            shading: '#AABBCC',
            borders: {
              horizontal: [{ row: 0, col: 0, border: { style: 'dashed', color: '#112233' } }],
              vertical: [],
            },
          },
          { paragraphs: [{ label: '1.' }] },
        ],
      },
      { cells: [{ paragraphs: [{ runs: [{ text: 'Jump', link: '#' + doc.blocks[0]?.id }] }] }] },
    ],
  });
  expect(doc.notes?.map((n) => [n.kind, n.label, n.paragraphs[0]?.runs])).toEqual([
    ['foot', '1', [{ text: 'Foot note' }]],
    ['end', 'i', [{ text: 'End note' }]],
  ]);
  expect(doc.blocks[3]).toMatchObject({
    runs: doc.notes?.map((n) => ({ text: '￼', object: { kind: 'note', note: n.id } })),
  });
  expect(docFromDocx(imported.docx(DOC))).toEqual(first);
});

test('[DOCS-FILE-021] [DOCS-FILE-023] a Word comment and tracked runs open with the document', () => {
  const { comments, doc } = word();
  const author = { author: 'Ann', time: Date.UTC(2026, 0, 1) };
  expect(doc.blocks[3]).toMatchObject({
    runs: [
      { text: 'Kept text, ' },
      { text: 'removed ', deleted: { id: '1', ...author } },
      { text: 'inserted', inserted: { id: '2', ...author } },
      { text: '.' },
    ],
  });
  expect(comments).toMatchObject([
    {
      from: { paragraph: 'p3', at: 0 },
      to: { paragraph: 'p3', at: 24 },
      messages: [{ text: 'Really?', author: 'Ann', at: Date.UTC(2026, 0, 1) }],
    },
  ]);
});

test('[DOCS-FILE-021] [DOCS-FILE-022] a resolved conversation spans runs and paragraphs', () => {
  using source = book([
    { id: 'p1', style: 'Normal', runs: [{ text: 'a🌳bc' }] },
    { id: 'p2', style: 'Normal', runs: [{ text: 'def' }] },
  ]);
  source.apply({
    type: 'addComment',
    sheet: DOC,
    from: { paragraph: 'p1', at: 3 },
    to: { paragraph: 'p2', at: 1 },
    id: 'thread',
    author: 'Ana',
    at: 42,
    text: 'A question?\nAnd another.',
  });
  source.apply({
    type: 'replyComment',
    thread: 'thread',
    id: 'reply',
    at: 101,
    author: 'Ben',
    text: 'Yes.',
  });
  source.apply({ type: 'resolveThread', thread: 'thread', resolved: true });
  const bytes = source.docx(DOC);
  const files = parts(bytes);
  expect(files.get('word/document.xml')).toContain('<w:commentRangeStart');
  expect(files.get('word/document.xml')).toContain('<w:commentRangeEnd');
  expect(files.get('word/document.xml')).toContain('<w:commentReference');
  expect(files.get('[Content_Types].xml')).toContain(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
  );
  expect(files.get('word/_rels/document.xml.rels')).toContain(
    'http://schemas.microsoft.com/office/2011/relationships/commentsExtended',
  );
  expect(files.get('word/comments.xml')).toContain('w:author="Ben"');
  expect(files.get('word/commentsExtended.xml')).toContain('w15:paraIdParent=');
  expect(files.get('word/commentsExtended.xml')).toContain('w15:done="1"');
  const read = docFromDocx(bytes);
  using opened = Workbook.fromDoc(DOC, 'Memo', read.doc, read.comments);
  expect(opened.comments(DOC)).toEqual(source.comments(DOC));
  expect(read.leftOut.comments).toBe(0);
});

test('[DOCS-FILE-023] [DOCS-FILE-024] tracked text and breaks keep one review decision', () => {
  const mark = { id: 'change', author: 'Ann', time: Date.UTC(2024, 1, 29, 23, 59, 59, 123) };
  using source = book([
    {
      id: 'p1',
      style: 'Normal',
      runs: [
        { text: 'new', inserted: mark },
        { text: 'old', deleted: mark, bold: true },
      ],
    },
    { id: 'p2', style: 'Normal', inserted: mark, joined: mark, runs: [{ text: 'middle' }] },
    { id: 'p3', style: 'Normal', runs: [{ text: 'end' }] },
  ]);
  const bytes = source.docx(DOC);
  const main = parts(bytes).get('word/document.xml');
  expect(main).toContain('<w:delText xml:space="preserve">old</w:delText>');
  expect(main).toContain('<w:pPr><w:rPr><w:ins ');
  expect(main).toContain('<w:pPr><w:rPr><w:del ');
  expect(main).toContain('w:date="2024-02-29T23:59:59.123Z"');
  const read = docFromDocx(bytes);
  using opened = Workbook.fromDoc(DOC, 'Memo', read.doc);
  expect(opened.doc(DOC)).toEqual(source.doc(DOC));
  opened.apply({ type: 'acceptSuggestions', sheet: DOC, ids: ['change'] });
  expect(opened.doc(DOC).blocks).toMatchObject([
    { runs: [{ text: 'new' }] },
    { runs: [{ text: 'middleend' }] },
  ]);
  expect(read.leftOut.trackedChanges).toBe(0);
});

test('[DOCS-FILE-021] a deleted anchor survives even when only the contents field remains', () => {
  using blank = book([{ id: 'p1', style: 'Normal', runs: [] }]);
  const place = { paragraph: 'former', at: 0 };
  const thread = {
    id: 't',
    row: 0,
    col: 0,
    from: place,
    to: place,
    deleted: true,
    resolved: false,
    messages: [{ id: 't', author: 'Lee', text: 'Keep this', at: 123, editedAt: 456 }],
  };
  using source = Workbook.fromDoc(
    DOC,
    'Outline',
    {
      ...blank.doc(DOC),
      blocks: [{ kind: 'toc', id: 'toc', levels: 3 }],
    },
    [thread],
  );
  const read = docFromDocx(source.docx(DOC));
  expect(read.comments).toEqual([thread]);
  expect(read.doc.blocks).toMatchObject([{ kind: 'toc' }]);
  expect(read.leftOut.comments).toBe(0);
});

test('[DOCS-FILE-023] inserted and deleted objects keep their marks inside links and fields', () => {
  const inserted = { id: 'a', author: 'Ana', time: 1 };
  const deleted = { id: 'b', author: 'Bob', time: 2 };
  using source = book([
    {
      id: 'p1',
      style: 'Normal',
      runs: [
        {
          text: '￼',
          object: { kind: 'page' },
          inserted,
          deleted,
          bold: true,
          link: 'https://example.org',
        },
        { text: '￼', object: { kind: 'pages' }, deleted },
      ],
    },
  ]);
  expect(docFromDocx(source.docx(DOC)).doc).toEqual(source.doc(DOC));
});

test('[DOCS-FILE-021] an anchor enclosing a cell value covers its displayed text on import', () => {
  using source = book([
    {
      id: 'p1',
      style: 'Normal',
      runs: [
        { text: 'a' },
        { text: '￼', object: { kind: 'cell', ref: 'Sheet1!A1' } },
        { text: 'b' },
      ],
    },
  ]);
  source.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'orchard' });
  source.apply({
    type: 'addComment',
    sheet: DOC,
    id: 'fruit',
    author: 'Ada',
    at: 0,
    text: 'Which one?',
    from: { paragraph: 'p1', at: 1 },
    to: { paragraph: 'p1', at: 2 },
  });
  const read = docFromDocx(source.docx(DOC));
  expect(read.doc.blocks[0]).toMatchObject({ runs: [{ text: 'aorchardb' }] });
  expect(read.comments[0]).toMatchObject({
    from: { paragraph: 'p1', at: 1 },
    to: { paragraph: 'p1', at: 8 },
  });
});

test('[DOCS-FILE-021] a range crossing stories has a complete anchor in the main part', () => {
  using source = Workbook.fromDoc(DOC, 'Report', phaseThree);
  source.apply({
    type: 'addComment',
    sheet: DOC,
    id: 'q',
    author: 'Ann',
    text: 'Here?',
    at: 123,
    from: { paragraph: 'intro', at: 2 },
    to: { paragraph: 'head', at: 3 },
  });
  const bytes = source.docx(DOC);
  const files = parts(bytes);
  expect(files.get('word/document.xml')).toContain('<w:commentRangeEnd');
  expect(files.get('word/document.xml')).toContain('<w:commentReference');
  expect(files.get('word/header1.xml')).not.toContain('<w:commentRangeEnd');
  const read = docFromDocx(bytes);
  expect(read.comments[0]).toMatchObject({
    from: { paragraph: read.doc.blocks[0]?.id, at: 2 },
    to: { paragraph: read.doc.header?.[0]?.id, at: 3 },
  });
});

test('[DOCS-FILE-025] Word column widths, separator and a column break round-trip', () => {
  using source = book([para('p1', 'First'), { ...para('p2', 'Second'), columnBreakBefore: true }]);
  const columns = { count: 2, spacing: 36, widths: [144, 288], line: true };
  source.apply({ type: 'setDocPage', sheet: DOC, columns });
  const bytes = source.docx(DOC);
  const xml = parts(bytes).get('word/document.xml');
  expect(xml).toContain('w:equalWidth="0"');
  expect(xml).toContain('w:w="2880"');
  expect(xml).toContain('w:type="column"');
  const { doc } = docFromDocx(bytes);
  expect(doc.page.columns).toEqual(columns);
  expect(doc.blocks[1]).toMatchObject({ columnBreakBefore: true });
});

test('[DOCS-FILE-025] unequal gutters keep the space following each Word column', () => {
  using source = book([para('p1', 'First')]);
  const columns = { count: 3, spacing: 18, widths: [100, 150, 164], gaps: [18, 36] };
  source.apply({ type: 'setDocPage', sheet: DOC, columns });
  const bytes = source.docx(DOC);
  expect(docFromDocx(bytes).doc.page.columns).toEqual(columns);
});

test('[DOCS-FILE-026] a linked range travels as a Word table of its displayed values', () => {
  using workbook = book([{ id: 'p', style: 'Normal' }]);
  workbook.apply({
    type: 'insertParagraphs',
    sheet: DOC,
    after: 'p',
    paragraphs: [{ kind: 'sheetTable', id: 'live', ref: 'Sheet1!A1:B1', formatting: false }],
  });
  workbook.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '=6*7' });
  const imported = docFromDocx(workbook.docx(DOC)).doc.blocks[1];
  expect(imported?.kind).toBe('table');
  expect(
    imported?.kind === 'table' && imported.rows[0]?.cells[0]?.paragraphs[0]?.runs,
  ).toMatchObject([{ text: '42' }]);
});
