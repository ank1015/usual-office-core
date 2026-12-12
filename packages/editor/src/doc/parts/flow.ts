import type { Paragraph } from '@usual-office/core/docs';
import type { MeasuredParagraph } from '../layout.ts';
import { cellBlocks, readingOrder } from '../table/grid.ts';
import { type DocIndex } from '../model.ts';
import { NOTE_RULE, type MeasuredNote } from './footnoteLayout.ts';
import { tableRowHeights, measureRows } from '../table/pagination.ts';
import { endnoteGroups, endnoteRule, partsOf } from './indexes.ts';
import { tocRow } from './Contents.tsx';

/** Attach the note's measured height to the line that owns its reference. Both move together. */
export function documentFlow(
  body: DocIndex,
  root: HTMLElement,
  scale: number,
  measure: (p: Paragraph) => MeasuredParagraph,
  lineStart: (id: string, line: number) => number | undefined,
) {
  const parts = partsOf(body);
  const measureBody = (paragraph: Paragraph): MeasuredParagraph => ({
    ...measure(paragraph),
    numbered: !paragraph.suppressLineNumbers,
    sectionBreakAfter: !paragraph.sectionEnd && paragraph.sectionBreakAfter,
  });
  if (
    !body.tables.size &&
    !parts.notes.size &&
    !body.doc.blocks.some((b) => b.kind === 'toc' || b.kind === 'linked')
  )
    return body.paragraphs.map(measureBody);
  const rows = new Map<string, number>();
  for (const el of root.querySelectorAll<HTMLElement>('[data-toc-row]'))
    rows.set(el.dataset['tocRow'] ?? '', el.getBoundingClientRect().height / scale);

  const heights = body.tables.size ? tableRowHeights(root, scale) : new Map<string, number>();
  function attach(
    footnotes: Map<number, MeasuredNote[]>,
    p: Paragraph,
    lineAt: (at: number) => number,
  ) {
    let at = 0;
    for (const run of p.runs ?? []) {
      const note = run.object?.kind === 'note' && parts.notes.get(run.object.note);
      if (note && note.kind === 'foot') {
        const line = lineAt(at);
        const notes = footnotes.get(line) ?? [];
        notes.push({ id: note.id, paragraphs: note.paragraphs.map(measure) });
        footnotes.set(line, notes);
      }
      at += run.text.length;
    }
  }

  const flow: MeasuredParagraph[] = [];
  for (const block of body.doc.blocks) {
    if (block.kind === 'linked') {
      const el = root.querySelector('[data-linked-block="' + CSS.escape(block.id) + '"]');
      flow.push({
        id: block.id,
        lines: [(el?.getBoundingClientRect().height ?? 20) / scale],
        before: 0,
        after: 0,
      });
    } else if (block.kind === 'toc') {
      for (let i = 0; i <= (block.entries?.length ?? 0); i++) {
        const id = tocRow(block, i);
        flow.push({ id, lines: [rows.get(id) ?? 0], before: 0, after: 0 });
      }
    } else if (block.kind === 'table') {
      const notesByRow = new Map<string, MeasuredNote[]>();
      if (parts.notes.size) {
        for (const row of block.rows) {
          const footnotes = new Map<number, MeasuredNote[]>();
          for (const cell of row.cells)
            for (const p of readingOrder(cellBlocks(cell))) attach(footnotes, p, () => 0);
          const notes = footnotes.get(0);
          if (notes) notesByRow.set(row.id, notes);
        }
      }
      flow.push(...measureRows(block, heights, notesByRow));
    } else {
      const measured = measureBody(body.paragraph(block.id) ?? block);
      const footnotes = new Map<number, MeasuredNote[]>();
      const noteOffsets = new Map<number, MeasuredNote[]>();
      attach(noteOffsets, block, (at) => at);
      for (const [at, notes] of noteOffsets) {
        let lo = 0,
          hi = measured.lines.length;
        while (lo + 1 < hi) {
          const mid = (lo + hi) >>> 1;
          if ((lineStart(block.id, mid) ?? Infinity) <= at) lo = mid;
          else hi = mid;
        }
        footnotes.set(lo, [...(footnotes.get(lo) ?? []), ...notes]);
      }
      flow.push({ ...measured, footnotes, noteOffsets });
    }
  }
  for (const [section, notes] of endnoteGroups(body)) {
    flow.push({
      id: endnoteRule(section),
      before: 0,
      after: 0,
      lines: [NOTE_RULE],
      keepNext: true,
      endnoteSection: section,
    });
    for (const note of notes)
      flow.push(...note.paragraphs.map((p) => ({ ...measure(p), endnoteSection: section })));
  }
  return flow;
}
