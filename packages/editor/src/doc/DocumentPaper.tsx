// A document's pages on paper (DOCS-PAGE-001): each page of its section's size, its pieces
// where the editor's layout put them, its headers, footers and notes. The editor's Print and
// the PDF of chosen tabs print them (`DocPrintPages.tsx`); `DocumentView` shows them.

import type { DocPage, DocTableStyle } from '@usual-office/core/docs';
import { type ReactNode, useMemo } from 'react';

import { LinkedContent } from '../dataLinks/LinkedContent.tsx';
import { borderHidden, ColumnRules, PageLineNumbers, pageStyles } from './DocPages.tsx';
import { type DocIndex, type Styles, styleOf } from './model.ts';
import { Contents, tocRow } from './parts/Contents.tsx';
import { DocumentFields, FieldPage, paragraphLayoutKey } from './parts/Fields.tsx';
import { Endnotes, Footnotes, pageMargins } from './parts/Surfaces.tsx';
import { DrawingFlow } from './picture/DrawingFlow.tsx';
import { type PageLayout, Piece, piecesOf } from './Piece.tsx';
import { person, ReviewAppearance } from './review/appearance.ts';
import { sectionsOf } from './sections.ts';
import { TableBlock } from './table/TableBlock.tsx';
import { tablePages } from './table/pagination.ts';

/**
 * A document's pages on paper, as the editor lays them out: what Print and the PDF of chosen
 * tabs print and `DocumentView` shows. Each page is a `.doc-print-page` of its section's size.
 */
export function DocumentPaper({
  index,
  tableStyles,
  styles,
  layout,
  page,
  only,
  pageRules = true,
}: {
  index: DocIndex;
  tableStyles: DocTableStyle[];
  styles: Styles;
  layout: PageLayout;
  page: DocPage;
  /** The one page drawn, from 0. None: every page. */
  only?: number | undefined;
  /** Whether each page says its paper size to the browser's print (`@page`). */
  pageRules?: boolean;
}) {
  const fields = useMemo(
    () => ({ body: index, styles, layout, pages: layout.pages }),
    [index, styles, layout],
  );
  const pages = useMemo(() => {
    const byPage: ReactNode[][] = Array.from({ length: layout.pages }, () => []);
    for (const block of index.doc.blocks) {
      if (block.kind === 'linked') {
        byPage[layout.pieces.get(block.id)?.[0]?.page ?? 0]?.push(
          <LinkedContent key={block.id} state={block} target={{ block: block.id }} print />,
        );
        continue;
      }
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
              fields={fields}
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
  }, [index, styles, layout, tableStyles, fields]);

  return (
    <ReviewAppearance value={{ markup: 'No Markup', textMarkup: 'No Markup', person }}>
      <DocumentFields value={fields}>
        {pages.map((pieces, i) => {
          if (only !== undefined && i !== only) return null;
          const sheet =
            sectionsOf(index.doc)[layout.sections?.sheets[i]?.section ?? 0]?.page ?? page;
          const drawing = { body: index, styles, layout, printPage: i };
          return (
            <div
              key={i}
              style={{
                ...pageStyles(sheet),
                ['--uo-doc-page-stride' as string]: '0px',
                page: 'sheet-' + i,
              }}
              className="doc-print-page"
              data-border-hidden={
                borderHidden(
                  sheet,
                  i - (layout.sections?.starts[layout.sections.sheets[i]?.section ?? 0] ?? 0),
                ) || undefined
              }
              role="group"
              aria-label={`Page ${i + 1}`}
            >
              {pageRules && (
                <style>{`@page sheet-${i} { size: ${sheet.width}pt ${sheet.height}pt; margin: 0; }`}</style>
              )}
              <ColumnRules page={sheet} layout={layout} number={i} />
              <PageLineNumbers page={sheet} layout={layout} number={i} />
              <div className="doc-text" data-columns={(sheet.columns?.count ?? 1) > 1 || undefined}>
                <DrawingFlow body={index} layout={layout}>
                  <FieldPage value={i}>{pieces}</FieldPage>
                </DrawingFlow>
                <Endnotes drawing={drawing} />
              </div>
              {pageMargins(drawing, fields, i)}
              <Footnotes drawing={drawing} />
            </div>
          );
        })}
      </DocumentFields>
    </ReviewAppearance>
  );
}
