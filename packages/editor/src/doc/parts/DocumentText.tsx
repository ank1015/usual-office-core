import { LinkedContent } from '../../dataLinks/LinkedContent.tsx';
import { DrawingFlow } from '../picture/DrawingFlow.tsx';
import { memo, useMemo, type Ref } from 'react';
import { placeAtPoint } from '../dom.ts';
import type { Part } from './indexes.ts';
import type { DocTableStyle } from '@usual-office/core/docs';
import { TableBlock } from '../table/TableBlock.tsx';
import { tablePages } from '../table/pagination.ts';
import { useDocState } from '../docState.ts';

import { Contents } from './Contents.tsx';
import { NoteCommands, DocumentFields, FieldPage } from './Fields.tsx';
import { ParagraphPieces } from './ParagraphPieces.tsx';
import { Endnotes, Footnotes, pageMargins, type PartsDrawing } from './Surfaces.tsx';

export const DocumentText = memo(function DocumentText({
  drawing,
  part,
  flowRef,
  bodyRef,
  readOnly = false,
}: {
  drawing: PartsDrawing & { tableStyles: DocTableStyle[] };
  part: Part | undefined;
  flowRef: Ref<HTMLDivElement>;
  bodyRef: Ref<HTMLDivElement>;
  /** Drawn to be measured only (`DocumentView`): nothing in it is edited. */
  readOnly?: boolean;
}) {
  const docState = useDocState();
  const { body, layout, styles, commands, redrawn } = drawing;
  const fields = useMemo(
    () => ({ body, styles, layout, pages: layout.pages, ...(commands && { commands }) }),
    [body, styles, layout, commands],
  );
  const selection = drawing.selected;
  const tableSelection =
    selection &&
    (selection.band ||
      body.cells.has(selection.anchor.paragraph) ||
      body.cells.has(selection.focus.paragraph))
      ? selection
      : undefined;
  // Scope table selection to only the table(s) containing the selection (walking nested parents)
  // so moving/selecting inside one table never re-renders sibling tables.
  const selectedTables = useMemo(() => {
    if (!tableSelection) return undefined;
    const ids = new Set<string>();
    const add = (id: string | undefined) => {
      for (let cur = id; cur !== undefined; cur = body.parents.get(cur)?.grid.table.id) {
        ids.add(cur);
      }
    };
    add(tableSelection.band?.table);
    add(body.cells.get(tableSelection.focus.paragraph)?.grid.table.id);
    add(body.cells.get(tableSelection.anchor.paragraph)?.grid.table.id);
    return ids;
  }, [body, tableSelection]);
  const margin = part && 'margin' in part ? part.margin : undefined;
  return (
    <NoteCommands value={commands}>
      <DocumentFields value={fields}>
        <div
          ref={flowRef}
          className="doc-text"
          data-columns={!!layout.sections || (body.doc.page.columns?.count ?? 1) > 1 || undefined}
          data-margin-edit={margin}
        >
          <div
            ref={bodyRef}
            className="doc-body-input"
            contentEditable={!part && !readOnly}
            suppressContentEditableWarning
            role={readOnly ? undefined : 'textbox'}
            aria-label={readOnly ? undefined : 'Document'}
            aria-multiline={readOnly ? undefined : 'true'}
            spellCheck={!readOnly}
            lang="en-US"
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
                docState.view().selectedToc &&
                !(e.target instanceof Element && e.target.closest('[data-toc]'))
              )
                docState.set({ selectedToc: undefined });
            }}
            onMouseDown={(e) => {
              if (
                !part ||
                (e.target instanceof Element &&
                  e.target.closest('[data-box-text][data-active-surface]'))
              )
                return;
              e.preventDefault();
              if (margin) return;
              const at = placeAtPoint(e.currentTarget, e.clientX, e.clientY);
              if (at) commands?.go(at);
            }}
          >
            <DrawingFlow body={body} layout={layout}>
              {body.doc.blocks.map((block) => {
                if (block.kind === 'linked')
                  return (
                    <LinkedContent
                      key={block.id}
                      state={block}
                      blockPage={layout.pieces.get(block.id)?.[0]?.page}
                      target={{ block: block.id }}
                      style={{ marginTop: layout.pieces.get(block.id)?.[0]?.margin }}
                    />
                  );
                if (block.kind === 'toc')
                  return (
                    <Contents key={block.id} toc={block} layout={layout} commands={commands} />
                  );
                if (block.kind === 'paragraph')
                  return (
                    <ParagraphPieces
                      key={block.id}
                      paragraph={body.paragraph(block.id) ?? block}
                      fields={fields}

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
                      fields={fields}
                      grid={grid}
                      part={section}
                      styles={styles}
                      look={look}

                      redrawn={redrawn}
                      selected={selectedTables?.has(block.id) ? tableSelection : undefined}
                    />
                  </FieldPage>
                ));
              })}
            </DrawingFlow>
          </div>
          <Endnotes drawing={drawing} />
        </div>
        {Array.from({ length: layout.pages }, (_, page) => pageMargins(drawing, fields, page))}
        <Footnotes drawing={drawing} />
      </DocumentFields>
    </NoteCommands>
  );
});
