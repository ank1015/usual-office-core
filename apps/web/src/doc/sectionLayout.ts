import { columnMeasurements } from './columnMeasure.ts';
import { textColumns } from './columns.ts';
import {
  paginate,
  type Layout,
  type LineNumber,
  type MeasuredParagraph,
  type Piece,
} from './layout.ts';
import type { DocIndex } from './model.ts';
import { PAGE_GAP, pixels } from './pages.ts';
import { sectionsOf, type SectionLayout } from './sections.ts';

export function layoutSections(
  index: DocIndex,
  root: HTMLElement,
  elements: ReadonlyMap<string, HTMLElement[]>,
  flow: MeasuredParagraph[],
  scale: number,
  gap = PAGE_GAP,
): Layout {
  const { doc } = index;
  const sections = sectionsOf(doc);
  const notes = flow.filter((p) => p.endnoteSection !== undefined);
  const body = notes.length ? flow.filter((p) => p.endnoteSection === undefined) : flow;
  const pieces = new Map<string, Piece[]>();
  const placement: SectionLayout = { sheets: [], starts: [], counts: [] };
  const canvas = Math.max(...sections.map((s) => s.page.width));
  let nextLineNumber: number | undefined;
  const numberedLines = new Map<number, LineNumber[]>();
  let cursor = 0;
  let bottom = 0;
  let nextTop = 0;
  for (const [i, section] of sections.entries()) {
    const page = section.page;
    const previous = sections[i - 1]?.page;
    const end = section.end
      ? body.findIndex((p, j) => j >= cursor && p.id === section.end) + 1
      : body.length;
    const content = body.slice(cursor, end).concat(notes.filter((p) => p.endnoteSection === i));
    const nextStart = sections[i + 1]?.page.section?.start;
    const last = content.at(-1);
    // A terminal run break and a next-page section boundary share one transition.
    if (i + 1 < sections.length && nextStart !== 'continuous' && last?.pageBreakAfter)
      content[content.length - 1] = { ...last, pageBreakAfter: false };
    cursor = end;
    const height = pixels(page.height - page.margins.top - page.margins.bottom);
    const stride = pixels(page.height) + gap;
    const columns = textColumns(page);
    const multiple = sections.length > 1;
    const continuous =
      previous &&
      page.section?.start === 'continuous' &&
      previous.width === page.width &&
      previous.height === page.height;
    let start = placement.sheets.length;
    if (continuous) start--;
    else if (
      previous &&
      ((page.section?.start === 'oddPage' && start % 2 === 1) ||
        (page.section?.start === 'evenPage' && start % 2 === 0))
    ) {
      placement.sheets.push({ section: i - 1, top: nextTop });
      nextTop += pixels(previous.height) + gap;
      placement.counts[i - 1] = (placement.counts[i - 1] ?? 0) + 1;
      start++;
    }
    const result = columnMeasurements(
      page,
      root,
      index,
      elements,
      content,
      scale,
      (wrap) =>
        paginate(
          content,
          height,
          stride,
          columns.length,
          wrap,
          page.lineNumbers,
          multiple
            ? continuous
              ? Math.max(0, bottom + pixels(previous.margins.top - page.margins.top))
              : 0
            : undefined,
          page.lineNumbers?.restart === 'continuous' ||
            (continuous && page.lineNumbers?.restart === 'newPage')
            ? nextLineNumber
            : undefined,
          doc.footnoteOptions?.placement === 'beneathText',
        ),
      multiple,
    );
    if (!multiple) return result;
    placement.starts.push(start);
    placement.counts.push(result.pages);
    bottom = result.endY ?? 0;
    for (let j = continuous ? 1 : 0; j < result.pages; j++) {
      placement.sheets.push({ section: i, top: nextTop });
      nextTop += stride;
    }
    nextLineNumber = result.nextLineNumber;
    for (const [local, lines] of result.lineNumbers ?? []) {
      const physical = start + local;
      const sheet = sections[placement.sheets[physical]?.section ?? i]?.page ?? page;
      const labels = numberedLines.get(physical) ?? [];
      for (const line of lines)
        labels.push({
          ...line,
          top: line.top + pixels(page.margins.top - sheet.margins.top),
          left: pixels(
            page.margins.left +
              (columns[line.column]?.left ?? 0) -
              (page.lineNumbers?.distance ?? 6),
          ),
        });
      numberedLines.set(physical, labels);
    }
    for (const [id, parts] of result.pieces) {
      pieces.set(
        id,
        parts.map((piece) => {
          const physical = start + piece.page;
          if (piece.column === undefined) return { ...piece, page: physical };
          const col = columns[piece.column];
          if (!col) throw new Error('Layout returned a column outside the section.');
          return {
            ...piece,
            page: physical,
            left: pixels(col.left),
            width: pixels(col.width),
            originX: pixels((canvas - page.width) / 2 + page.margins.left - doc.page.margins.left),
            originY:
              (placement.sheets[physical]?.top ?? 0) +
              pixels(page.margins.top - doc.page.margins.top),
          };
        }),
      );
    }
  }
  return {
    pieces,
    pages: placement.sheets.length,
    sections: placement,
    lineNumbers: numberedLines,
  };
}
