import type { DocBlock, DocCell, DocRow, DocTable, Paragraph } from '@usual-office/core/docs';
import { htmlFragment } from '../clipboard.ts';
import type { Picture } from '../picture/files.ts';

type Block = Exclude<DocBlock, { kind: 'toc' | 'linked' }>;
const id = () => crypto.randomUUID();

/** Parse each outer table separately so rich text either side keeps its original order. */
export function webBlocks(
  html: string,
  width: number,
  pictures: readonly (Picture | undefined)[],
): Block[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base =
    doc.querySelector('base[href]')?.getAttribute('href') ??
    /^SourceURL:(https?:\/\/[^\r\n]+)/m.exec(html)?.[1];
  for (const el of doc.querySelectorAll('a[href],img[src]')) {
    const attr = el.tagName === 'A' ? 'href' : 'src',
      value = el.getAttribute(attr);
    const resolved = value ? URL.parse(value, base) : null;
    if (resolved?.protocol === 'https:' || resolved?.protocol === 'http:')
      el.setAttribute(attr, resolved.href);
  }
  const images = [...doc.querySelectorAll('img')];
  images.forEach((img, i) => img.setAttribute('data-image-index', String(i)));
  function content(parent: Element, available: number): Block[] {
    const tables = [...parent.querySelectorAll('table')].filter(
      (t) => !parent.contains(t.parentElement?.closest('table') ?? null),
    );
    const range = doc.createRange();
    range.selectNodeContents(parent);
    const blocks: Block[] = [];
    function prose() {
      const fragment = doc.createElement('div');
      fragment.append(range.cloneContents());
      if (!fragment.textContent?.trim() && !fragment.querySelector('img,br,p')) return;
      const inline = [...fragment.querySelectorAll('img')].map(
        (img) => pictures[Number(img.dataset['imageIndex'])],
      );
      blocks.push(
        ...htmlFragment(fragment.innerHTML, inline).map((p) => ({
          ...p,
          kind: 'paragraph' as const,
          id: id(),
        })),
      );
    }
    for (const table of tables) {
      range.setEndBefore(table);
      prose();
      const parsed = grid(table, available);
      if (parsed) blocks.push({ ...parsed, kind: 'table' });
      range.setStartAfter(table);
    }
    range.setEnd(parent, parent.childNodes.length);
    prose();
    return blocks;
  }
  function grid(table: HTMLTableElement, available: number): DocTable | undefined {
    const rows: DocRow[] = [],
      occupied: number[] = [];
    const placed: { col: number; cell: DocCell }[][] = [];
    const htmlRows = [...table.rows];
    const empty = (): Paragraph => ({ id: id(), style: 'Normal' });
    for (const [r, tr] of htmlRows.entries()) {
      const positions: { col: number; cell: DocCell }[] = [];
      let col = 0;
      for (const td of tr.cells) {
        const span = td.colSpan,
          rowSpan = Math.min(td.rowSpan || htmlRows.length, htmlRows.length - r);
        while (
          Array.from({ length: span }, (_, i) => occupied[col + i] ?? 0).some((end) => end > r)
        )
          col++;
        const ps: Paragraph[] = [],
          tablesBefore: NonNullable<DocCell['tablesBefore']> = {};
        let nested: DocTable[] = [];
        const append = (p: Paragraph) => {
          if (nested.length) tablesBefore[p.id] = nested;
          nested = [];
          ps.push(p);
        };
        for (const block of content(td, available / Math.max(tr.cells.length, 1))) {
          if (block.kind === 'paragraph') {
            const { kind: _kind, ...p } = block;
            const align =
              td.style.textAlign ||
              td.getAttribute('align') ||
              (td.tagName === 'TH' ? 'center' : undefined);
            if (align === 'left' || align === 'center' || align === 'right' || align === 'justify')
              p.align = align;
            if (td.tagName === 'TH')
              p.runs = p.runs?.map((run) => ({ ...run, bold: run.bold ?? true })) ?? [];
            append(p);
          } else {
            const { kind: _kind, ...t } = block;
            nested.push(t);
          }
        }
        if (nested.length || !ps.length) append(empty());
        positions.push({ col, cell: { id: id(), paragraphs: ps, tablesBefore, span, rowSpan } });
        for (let c = col; c < col + span; c++) occupied[c] = r + rowSpan;
        col += span;
      }
      placed.push(positions);
    }
    const count = occupied.length;
    if (!count || !placed.length) return;
    occupied.fill(0);
    for (const [r, positions] of placed.entries()) {
      const cells: DocCell[] = [];
      let i = 0;
      for (let c = 0; c < count; c++) {
        if ((occupied[c] ?? 0) > r) continue;
        const next = positions[i];
        const cell = next?.col === c ? next.cell : { id: id(), paragraphs: [empty()] };
        if (next?.col === c) i++;
        cells.push(cell);
        occupied.fill(r + (cell.rowSpan ?? 1), c, c + (cell.span ?? 1));
      }
      rows.push({ id: id(), cells });
    }
    return {
      id: id(),
      columns: Array<number>(count).fill(Math.max(1, available / count)),
      rows,
      style: 'Table Grid',
    };
  }
  return content(doc.body, width);
}
