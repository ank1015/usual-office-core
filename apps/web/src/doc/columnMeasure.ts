import type { DocPage } from '@usual-office/core';
import { textColumns } from './columns.ts';
import { measureLines } from './dom.ts';
import type { ColumnMeasure, Layout, MeasuredParagraph } from './layout.ts';
import type { DocIndex } from './model.ts';
import { measureRows, tableRowHeights } from './table/pagination.ts';

// The controller replaces the source line array when text, style, fonts or wrapping
// change. Keep one destination width and offset per measurement, including across edits.
const wrapped = new WeakMap<
  readonly number[],
  { key: string; heights: number[]; offsets: Map<number, number | undefined> }
>();

function cloneParagraph(first: HTMLElement, spans: readonly HTMLElement[], from: number) {
  const copy = first.cloneNode(false) as HTMLElement;
  copy.style.position = 'static';
  copy.style.width = '100%';
  copy.style.marginTop = '0';
  copy.dataset['from'] = String(from);
  if (from) {
    delete copy.dataset['label'];
    copy.style.textIndent = '0';
    copy.style.paddingTop = '0';
  }
  for (const piece of spans) {
    if (piece.dataset['hasObjects']) copy.dataset['hasObjects'] = 'true';
    for (const run of piece.children) {
      if (!(run instanceof HTMLElement)) continue;
      if (run.hasAttribute('data-wrap-space') && Number(piece.dataset['from']) === from) {
        copy.append(run.cloneNode(true));
        continue;
      }
      const at = Number(run.dataset['at']);
      if (!Number.isFinite(at)) continue;
      const node = run.cloneNode(true) as HTMLElement;
      if (at < from) {
        if (run.dataset['docObject'] || at + (run.textContent?.length ?? 0) <= from) continue;
        node.textContent = run.textContent?.slice(from - at) ?? '';
        node.dataset['at'] = String(from);
      }
      copy.append(node);
    }
  }
  if (!copy.childNodes.length) copy.append(document.createElement('br'));
  return copy;
}

/** Wrap the unplaced text at the width of its destination column. The temporary copy
 * inherits the editor's fonts, zoom and markup, without moving the user's selection. */
export function columnMeasurements(
  page: DocPage,
  root: HTMLElement,
  body: DocIndex,
  pieces: ReadonlyMap<string, HTMLElement[]>,
  flow: MeasuredParagraph[],
  scale: number,
  place: (
    wrap?: (p: MeasuredParagraph, col: number, from: number) => ColumnMeasure | undefined,
  ) => Layout,
  force = false,
): Layout {
  if (!force && (!page.columns?.widths || page.columns.count < 2)) return place();
  const columns = textColumns(page);
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;top:0;left:0';
  const tables = [...root.querySelectorAll<HTMLTableElement>('table.doc-table')];
  const contents = new Map(
    [...root.querySelectorAll<HTMLElement>('[data-toc-row]')].map((el) => [
      el.dataset['tocRow'],
      el,
    ]),
  );
  const rowSizes = new Map<number, Map<string, MeasuredParagraph>>();
  const byId = new Map(flow.map((p) => [p.id, p]));
  function measureTables(width: number) {
    const cached = rowSizes.get(width);
    if (cached) return cached;
    // Table fragments already drawn at this column width supplied their row
    // heights to documentFlow. Keep nested tables in their original cells.
    const sectionTables = tables.filter(
      (t) =>
        !t.parentElement?.closest('table') &&
        [...t.rows].some((r) => byId.has(r.dataset['docRow'] ?? '')),
    );
    if (
      sectionTables.length &&
      sectionTables.every(
        (t) =>
          Math.abs(
            (t.parentElement?.getBoundingClientRect().width ?? 0) / scale - (width * 96) / 72,
          ) < 0.01,
      )
    ) {
      const rows = new Map<string, MeasuredParagraph>();
      for (const t of sectionTables)
        for (const row of t.rows) {
          const source = byId.get(row.dataset['docRow'] ?? '');
          if (source) rows.set(source.id, source);
        }
      rowSizes.set(width, rows);
      return rows;
    }
    holder.replaceChildren(...sectionTables.map((t) => t.cloneNode(true)));
    const heights = tableRowHeights(holder, scale);
    const rows = new Map<string, MeasuredParagraph>();
    for (const { table } of body.tables.values()) {
      const notes = new Map(table.rows.map((r) => [r.id, byId.get(r.id)?.footnotes?.get(0) ?? []]));
      for (const row of measureRows(table, heights, notes)) rows.set(row.id, row);
    }
    rowSizes.set(width, rows);
    return rows;
  }
  root.append(holder);
  try {
    return place((source, col, from) => {
      if (source.pageBreakAfter && source.lines.length === 1 && source.lines[0] === 0)
        return { paragraph: source, start: () => 0 };
      const width = columns[col]?.width ?? 0;
      holder.style.width = width + 'pt';
      const spans = pieces.get(source.id);
      const first = spans?.[0];
      if (!first || !spans) {
        const row = contents.get(source.id);
        if (row) {
          const nav = row.parentElement?.cloneNode(false) as HTMLElement;
          const copy = row.cloneNode(true) as HTMLElement;
          copy.style.position = 'static';
          copy.style.marginTop = '0';
          copy.style.width = '100%';
          nav.append(copy);
          holder.replaceChildren(nav);
          return {
            paragraph: { ...source, lines: [copy.getBoundingClientRect().height / scale] },
            start: () => 0,
          };
        }
        const measured = measureTables(width).get(source.id);
        return measured && { paragraph: measured, start: () => 0 };
      }
      // Neighbour spacing, tab widths and field displays can change without a
      // text edit. Compare the actual fragment inputs without reading layout.
      const key = JSON.stringify([
        width,
        scale,
        from,
        first.style.cssText,
        ...spans.map((p) => [p.dataset['from'], p.dataset['hasObjects'], p.innerHTML]),
      ]);
      // Most paragraphs occupy a single column. Resolve split offsets only when
      // pagination needs them, and keep DOM nodes out of the persistent cache.
      const measure = () => {
        holder.style.width = width + 'pt';
        const copy = cloneParagraph(first, spans, from);
        holder.replaceChildren(copy);
        return { copy, lines: measureLines([copy], scale) };
      };
      let current: ReturnType<typeof measure> | undefined;
      let cached = wrapped.get(source.lines);
      if (cached?.key !== key) {
        current = measure();
        cached = { key, heights: current.lines.heights, offsets: new Map() };
        wrapped.set(source.lines, cached);
      }
      const { heights, offsets } = cached;
      function start(line: number) {
        if (!offsets.has(line)) {
          if (!current || current.copy.parentNode !== holder) current = measure();
          offsets.set(line, current.lines.start(line));
        }
        return offsets.get(line);
      }
      const notes: Map<number, NonNullable<MeasuredParagraph['keepNotes']>> = new Map();
      for (const [at, attached] of source.noteOffsets ?? []) {
        if (at < from) continue;
        let line = 0;
        while (line + 1 < heights.length && (start(line + 1) ?? Infinity) <= at) line++;
        notes.set(line, [...(notes.get(line) ?? []), ...attached]);
      }
      return { paragraph: { ...source, lines: heights, footnotes: notes }, start };
    });
  } finally {
    holder.remove();
  }
}
