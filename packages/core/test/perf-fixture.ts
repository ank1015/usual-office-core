import { AssetStore } from '../src/index.ts';
import {
  type CommentThread,
  type Doc,
  type DocBlock,
  type DocNote,
  type Paragraph,
  type Run,
} from '../src/docs.ts';

const paragraph = (id: string, text: string): Paragraph => ({
  id,
  style: 'Normal',
  runs: [{ text }],
});

/** A long document; its pictures' bytes are kept in `assets`. */
export function longDocument(assets: AssetStore = new AssetStore()) {
  const page = { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } };
  const blocks: DocBlock[] = [],
    notes: DocNote[] = [],
    comments: CommentThread[] = [];
  for (let n = 1; n <= 120; n++) {
    blocks.push({
      kind: 'paragraph',
      ...paragraph('h' + n, 'Chapter ' + n),
      style: n === 1 ? 'Heading 1' : n % 2 ? 'Heading 2' : 'Heading 3',
      pageBreakBefore: n > 1 && n !== 61,
    });
    if (n === 1) blocks.push({ kind: 'toc', id: 'toc', levels: 1 });
    const runs: Run[] = [
      { text: 'Evidence on page ' + n + '. ' },
      { text: 'The author considers the observations. '.repeat(7), bold: true },
      { text: 'Results and discussion follow. '.repeat(9), italic: true },
    ];
    if (n % 12 === 0)
      runs.push({
        text: '￼',
        object: {
          kind: 'picture',
          format: 'png',
          width: 12,
          height: 12,
          alt: 'Figure',
          asset: assets.put(
            Uint8Array.from(
              atob(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
              ),
              (c) => c.charCodeAt(0),
            ),
            'png',
          ),
        },
      });
    if (n % 4 === 0) {
      runs.push({ text: '￼', object: { kind: 'note', note: 'n' + n } });
      notes.push({ kind: 'foot', id: 'n' + n, paragraphs: [paragraph('fn' + n, 'Source note.')] });
    }
    blocks.push({ kind: 'paragraph', id: 'p' + n, style: 'Normal', runs });
    if (n % 6 === 0) {
      const id = 'c' + n,
        range = { paragraph: 'p' + n, at: 1 };
      comments.push({
        id,
        from: range,
        to: { ...range, at: 5 },
        resolved: false,
        messages: [{ id, author: 'Editor', text: 'Check source', at: n }],
      });
      blocks.push({
        kind: 'table',
        id: 't' + n,
        columns: Array<number>(8).fill(58),
        rows: Array.from({ length: 5 }, (_, r) => ({
          id: 'r' + n + '-' + r,
          cells: Array.from({ length: n === 6 && r === 0 ? 7 : 8 }, (_cell, c) => {
            const key = n + '-' + r + '-' + c;
            return {
              id: 'cell' + key,
              paragraphs: [paragraph('v' + key, 'Data')],
              ...(n === 6 && !r && !c && { span: 2 }),
            };
          }),
        })),
      });
    }
    blocks.push({
      kind: 'paragraph',
      ...paragraph('list' + n, 'Supporting material'),
      list: { kind: n % 2 ? 'number' : 'bullet', level: 0 },
      ...(n === 60 && { sectionEnd: page }),
    });
  }
  const doc: Doc = {
    page,
    blocks,
    notes,
    header: [paragraph('header', 'Research report')],
    footer: [{ id: 'footer', style: 'Footer', runs: [{ text: '￼', object: { kind: 'page' } }] }],
  };
  return { doc, comments, assets };
}
