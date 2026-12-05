import type { DocPage } from '@usual-office/core';
import type { DocTableStyle } from '@usual-office/core';
import { TableBlock } from './table/TableBlock.tsx';
import { tablePages } from './table/pagination.ts';
import { type ReactNode, useMemo } from 'react';
import { createPortal } from 'react-dom';

import { sectionsOf } from './sections.ts';
import { ColumnRules, pageStyles } from './DocPages.tsx';
import { paragraphLayoutKey } from './parts/Fields.tsx';

import { type DocIndex, type Styles, styleOf } from './model.ts';
import { Contents, tocRow } from './parts/Contents.tsx';
import { FieldPage, DocumentFields } from './parts/Fields.tsx';
import { Endnotes, Footnotes, PageMargins } from './parts/Surfaces.tsx';
import { type PageLayout, Piece, piecesOf } from './Piece.tsx';

/** Paper uses the editor's page breaks and text styles, at their actual size. */
export function DocPrintPages({
  index,
  tableStyles,
  styles,
  layout,
  page,
}: {
  index: DocIndex;
  tableStyles: DocTableStyle[];
  styles: Styles;
  layout: PageLayout;
  page: DocPage;
}) {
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
            <Piece paragraph={paragraph} json={json} style={style} {...piece} margin={0} />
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
      <DocumentFields value={{ body: index, layout, pages: layout.pages }}>
        {pages.map((pieces, i) => {
          const sheet =
            sectionsOf(index.doc)[layout.sections?.sheets[i]?.section ?? 0]?.page ?? page;
          const drawing = { body: index, styles, layout, printPage: i };
          return (
            <div
              key={i}
              style={{
                ...pageStyles(sheet),
                ['--doc-page-stride' as string]: '0px',
                page: 'sheet-' + i,
              }}
              className="doc-print-page"
              role="group"
              aria-label={`Page ${i + 1}`}
            >
              <style>{`@page sheet-${i} { size: ${sheet.width}pt ${sheet.height}pt; margin: 0; }`}</style>
              <ColumnRules page={sheet} layout={layout} number={i} />
              <div className="doc-text" data-columns={(sheet.columns?.count ?? 1) > 1 || undefined}>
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
