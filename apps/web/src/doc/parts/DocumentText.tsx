import type { Ref } from 'react';
import { placeAtPoint } from '../dom.ts';
import type { Part } from './indexes.ts';
import type { DocTableStyle } from '@usual-office/core';
import { TableBlock } from '../table/TableBlock.tsx';
import { tablePages } from '../table/pagination.ts';
import { docView, setDocView } from '../docState.ts';
import { setRibbonTab } from '../../sheet/ribbon/commands.ts';
import { Contents } from './Contents.tsx';
import { DocumentFields, FieldPage } from './Fields.tsx';
import { ParagraphPieces } from './ParagraphPieces.tsx';
import { Endnotes, Footnotes, PageMargins, type PartsDrawing } from './Surfaces.tsx';

export function DocumentText({
  drawing,
  part,
  flowRef,
  bodyRef,
}: {
  drawing: PartsDrawing & { tableStyles: DocTableStyle[]; selectedSheetTable: string | undefined };
  part: Part | undefined;
  flowRef: Ref<HTMLDivElement>;
  bodyRef: Ref<HTMLDivElement>;
}) {
  const { body, layout, styles, commands, redrawn } = drawing;
  const margin = part && 'margin' in part ? part.margin : undefined;
  return (
    <DocumentFields value={{ body, pages: layout.pages, ...(commands && { commands }) }}>
      <div
        ref={flowRef}
        className="doc-text"
        data-columns={(body.doc.page.columns?.count ?? 1) > 1 || undefined}
        data-margin-edit={margin}
      >
        <div
          ref={bodyRef}
          className="doc-body-input"
          contentEditable={!part}
          suppressContentEditableWarning
          role="textbox"
          aria-label="Document"
          aria-multiline="true"
          spellCheck
          onKeyDownCapture={(e) => {
            if (e.target !== e.currentTarget || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey)
              return;
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            const id = commands?.adjacentContents(e.key === 'ArrowLeft' ? -1 : 1);
            if (!id) return;
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.querySelector<HTMLElement>(`[data-toc="${CSS.escape(id)}"]`)?.focus();
          }}
          onMouseDownCapture={(e) => {
            if (
              docView().selectedToc &&
              !(e.target instanceof Element && e.target.closest('[data-toc]'))
            )
              setDocView({ selectedToc: undefined });
            if (
              drawing.selectedSheetTable &&
              !(e.target instanceof Element && e.target.closest('[data-sheet-table]'))
            )
              setDocView({ sheetTable: undefined });
          }}
          onMouseDown={(e) => {
            if (!part) return;
            e.preventDefault();
            if (margin) return;
            const at = placeAtPoint(e.currentTarget, e.clientX, e.clientY);
            if (at) commands?.go(at);
          }}
        >
          {body.doc.blocks.map((block) => {
            if (block.kind === 'toc')
              return <Contents key={block.id} toc={block} layout={layout} commands={commands} />;
            if (block.kind === 'paragraph')
              return (
                <ParagraphPieces
                  key={block.id}
                  paragraph={body.paragraph(block.id) ?? block}
                  cellValues={drawing.cellValues}
                  selected={drawing.selected}
                  styles={styles}
                  layout={layout}
                  again={redrawn?.get(block.id) ?? 0}
                />
              );
            const grid = body.tables.get(block.id);
            if (!grid) return null;
            const look = drawing.tableStyles.find(
              (s) => s.name === (grid.table.style ?? 'Table Grid'),
            );
            return tablePages(grid.table, layout.pieces).map((section) => (
              <FieldPage key={block.id + ':' + section.start} value={section.page}>
                <TableBlock
                  linked={block.kind === 'sheetTable' ? block.ref : undefined}
                  linkedSelected={drawing.selectedSheetTable === block.id}
                  selectLinked={
                    part === undefined
                      ? () => {
                          setDocView({ sheetTable: block.id });
                          setRibbonTab({ tab: 'Table Design', collapsed: false });
                        }
                      : undefined
                  }
                  grid={grid}
                  part={section}
                  styles={styles}
                  look={look}
                  cellValues={drawing.cellValues}
                  redrawn={redrawn}
                  selected={drawing.selected}
                />
              </FieldPage>
            ));
          })}
        </div>
        <Endnotes drawing={drawing} />
      </div>
      {Array.from({ length: layout.pages }, (_, page) => (
        <PageMargins key={page} drawing={drawing} page={page} />
      ))}
      <Footnotes drawing={drawing} />
    </DocumentFields>
  );
}
