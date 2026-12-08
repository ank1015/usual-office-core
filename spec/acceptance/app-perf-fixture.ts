import type { Doc, DocBlock, Paragraph, CommentThread } from '../../packages/core/src/index.ts';
import { addAsset, Document, loadCoreNode } from '../../packages/core/src/node.ts';

const paper = { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } };
const para = (id: string, text: string): Paragraph => ({ id, style: 'Normal', runs: [{ text }] });
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';

export function workload(long: boolean) {
  loadCoreNode();
  const asset = addAsset(
    Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
    'png',
  );
  const blocks: DocBlock[] = [];
  const notes: NonNullable<Doc['notes']> = [];
  const comments: CommentThread[] = [];
  for (let i = 0; i < (long ? 120 : 5); i++) {
    const p: Paragraph & { runs: NonNullable<Paragraph['runs']> } = {
      id: 'body' + i,
      style: 'Normal',
      runs: [{ text: 'The report describes the results of the review. '.repeat(3) }],
    };
    p.runs.push(
      { text: 'Supporting evidence ', bold: true },
      { text: 'and observations.', italic: true },
    );
    if (long) {
      blocks.push({
        kind: 'paragraph',
        ...para('title' + i, 'Review ' + (i + 1)),
        style: i < 3 ? 'Heading ' + (i + 1) : 'Normal',
        pageBreakBefore: i > 0 && i !== 60,
      });
      if (i === 0) blocks.push({ kind: 'toc', id: 'contents', levels: 3 });
      if (i % 4 === 0) {
        notes.push({
          id: 'note' + i,
          kind: 'foot',
          paragraphs: [para('foot' + i, 'Source material.')],
        });
        p.runs.push({ text: '\uFFFC', object: { kind: 'note', note: 'note' + i } });
      }
      if (i % 12 === 0)
        p.runs.push({
          text: '\uFFFC',
          object: {
            kind: 'picture',
            format: 'png',
            asset,
            width: 24,
            height: 16,
            alt: 'Figure',
          },
        });
      if (i % 6 === 0) {
        comments.push({
          id: 'c' + i,
          from: { paragraph: p.id, at: 8 },
          to: { paragraph: p.id, at: 14 },
          messages: [{ id: 'c' + i, text: 'Check evidence', author: 'Reviewer', at: 1 }],
          resolved: false,
          deleted: false,
        });
        blocks.push({
          kind: 'table',
          id: 'grid' + i,
          columns: Array<number>(8).fill(54),
          rows: Array.from({ length: 5 }, (_, r) => ({
            id: 'row' + i + '-' + r,
            cells: Array.from({ length: i === 0 && r === 0 ? 7 : 8 }, (_cell, c) => {
              const id = 'cell' + i + '-' + r + '-' + c;
              return {
                id,
                paragraphs: [para(id + 'text', String(r * 8 + c))],
                ...(i === 0 && r === 0 && c === 0 && { span: 2 }),
              };
            }),
          })),
        });
      }
      blocks.push({
        kind: 'paragraph',
        ...para('list' + i, 'Review result'),
        list: { kind: i % 2 ? 'number' : 'bullet', level: 0 },
      });
      if (i === 59) p.sectionEnd = paper;
    }
    blocks.push({ kind: 'paragraph', ...p });
  }
  using doc = Document.fromDoc(
    {
      page: paper,
      blocks,
      notes,
      ...(long && {
        header: [para('header', 'Review')],
        footer: [
          {
            ...para('footer', ''),
            runs: [{ text: 'Page ' }, { text: '\uFFFC', object: { kind: 'page' } }],
          },
        ],
      }),
    },
    comments,
  );
  return doc.toJson();
}
