import type { DocPage } from '@usual-office/core';
import type { DocTableStyle } from '@usual-office/core';
import { TableBlock } from './table/TableBlock.tsx';
import { tablePages } from './table/pagination.ts';
import { type ReactNode, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { ColumnRules, pageStyles } from './DocPages.tsx';
import { paragraphLayoutKey } from './parts/Fields.tsx';

import { type DocIndex, type Styles, styleOf } from './model.ts';
import { Contents, tocRow } from './parts/Contents.tsx';
import { FieldPage, DocumentFields } from './parts/Fields.tsx';
import { Endnotes, Footnotes, PageMargins } from './parts/Surfaces.tsx';
import { type PageLayout, Piece, piecesOf } from './Piece.tsx';

/** Prepare the print tree only when the browser needs it, including native Print. */
export function DocPrintPages(props: PrintProps) {
  const [printing, setPrinting] = useState(false);
  useLayoutEffect(() => {
    const media = window.matchMedia('print');
    const changed = () => setPrinting(media.matches);
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(media.matches);
    changed();
    media.addEventListener('change', changed);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      media.removeEventListener('change', changed);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing ? <PrintPages {...props} /> : null;
}

type PrintProps = {
  index: DocIndex;
  tableStyles: DocTableStyle[];
  styles: Styles;
  layout: PageLayout;
  page: DocPage;
};

/** Paper uses the editor's page breaks and text styles, at their actual size. */
function PrintPages({ index, tableStyles, styles, layout, page }: PrintProps) {
  const pages = useMemo(() => {
    const byPage: ReactNode[][] = Array.from({ length: layout.pages }, () => []);
    for (const block of index.doc.blocks) {
      if (block.kind === 'toc') {
        const tocPages = new Set(
          [undefined, ...(block.entries ?? [])].map(
            (_, i) => layout.pieces.get(tocRow(block, i))?.[0]?.page ?? 0,
          ),
        );
        for (const number of tocPages)
          byPage[number]?.push(
            <Contents key={block.id} toc={block} layout={layout} printPage={number} />,
          );
        continue;
      }
      if (block.kind === 'table') {
        const grid = index.tables.get(block.id);
        if (!grid) continue;
        const look = tableStyles.find((s) => s.name === (grid.table.style ?? 'Table Grid'));
        for (const part of tablePages(grid.table, layout.pieces))
          byPage[part.page]?.push(
            <TableBlock
              key={block.id + part.start}
              grid={grid}

              part={part}
              styles={styles}
              look={look}
              print
            />,
          );
        continue;
      }
      const paragraph = index.paragraph(block.id) ?? block;
      const style = styleOf(styles, paragraph);
      const json = paragraphLayoutKey(paragraph, index, layout);
      for (const piece of piecesOf(paragraph, layout, json)) {
        byPage[piece.page]?.push(
          <FieldPage key={`${paragraph.id}:${piece.from}`} value={piece.page}>
            <Piece
              paragraph={paragraph}
              json={json}
              style={style}

              {...piece}
              margin={0}
            />
          </FieldPage>,
        );
      }
    }
    return byPage;
  }, [index, styles, layout, tableStyles]);

  return createPortal(
    <section
      className="print-root doc-print"
      aria-label="Printable document"
      style={pageStyles(page)}
    >
      <style>{`@page usual-document { size: ${page.width}pt ${page.height}pt; margin: 0; }`}</style>
      <DocumentFields value={{ body: index, pages: layout.pages }}>
        {pages.map((pieces, i) => {
          const drawing = { body: index, styles, layout, printPage: i };
          return (
            <div key={i} className="doc-print-page" role="group" aria-label={`Page ${i + 1}`}>
              <ColumnRules page={page} layout={layout} number={i} />
              <div className="doc-text" data-columns={(page.columns?.count ?? 1) > 1 || undefined}>
                <FieldPage value={i}>{pieces}</FieldPage>
                <Endnotes drawing={drawing} />
              </div>
              <PageMargins drawing={drawing} page={i} />
              <Footnotes drawing={drawing} />
            </div>
          );
        })}
      </DocumentFields>
    </section>,
    document.body,
  );
}
