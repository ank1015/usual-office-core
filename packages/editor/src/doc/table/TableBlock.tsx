import { copyLink } from '../../dataLinks/commands.ts';
import { Fragment, memo, useContext, useMemo, useRef } from 'react';
import { StylePreview } from '../parts/ParagraphPieces.tsx';
import { rowHeights } from './actions.ts';
import './table.css';
import { CellSpelling } from '../proofing/useSpelling.ts';
import { placeAtPoint } from '../dom.ts';
import type { DocIndex, Place } from '../model.ts';
import { ReviewAppearance } from '../review/appearance.ts';
import type { DocTableStyle, DocTable, Paragraph } from '@usual-office/core/docs';

import { columnStyle } from '../columns.ts';
import { ParagraphText, pieceInputs } from '../Piece.tsx';
import { fieldLabels, type Fields, jsonOf } from '../parts/Fields.tsx';
import { collapsed, type DocSelection, lengthOf, styleOf, type Styles } from '../model.ts';
import { TableGrid, readingOrder, cellsBetween, cellsInBounds } from './grid.ts';
import { cellLook, condition, setBorders } from './borders.ts';
import { Handles } from './Handles.tsx';
import { useEditorCommands } from '../../editor/editor.tsx';
import { ObjectMenu, useObjectMenu } from '../../editor/ribbon/insert/ObjectMenu.tsx';
import { useDocState } from '../docState.ts';
import { showTableDialog } from './TableDialogs.tsx';
import { newComment, textLocked } from '../review/actions.ts';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import {
  cellCaret,
  canMerge,
  mergeCells,
  repeatHeaders,
  distribute,
  insertBand,
  deleteBand,
  tableSelection,
  type TableCommand,
} from './commands.ts';
import { headerCount, type tablePages } from './pagination.ts';

type TableProps = {
  fields: Fields;
  grid: TableGrid;
  part: ReturnType<typeof tablePages>[number];
  styles: Styles;
  look: DocTableStyle | undefined;
  redrawn?: ReadonlyMap<string, number> | undefined;
  selected?: DocSelection | undefined;

  print?: boolean;
};

// A table from the engine is never changed in place: each edit reads new objects. The caches
// here are shared by every editor on the page: they are kept by content.
const tableJson = new WeakMap<object, string>();
function jsonOfTable(table: object) {
  let json = tableJson.get(table);
  if (json === undefined) tableJson.set(table, (json = JSON.stringify(table)));
  return json;
}

// A cell's paragraphs draw only what is in their table, but for the document's default tab
// stops and the kinds of its notes.
const surroundings = new WeakMap<DocIndex, string>();
function surroundingsOf(body: DocIndex | undefined) {
  if (!body) return '';
  let key = surroundings.get(body);
  if (key === undefined) {
    const kinds = body.doc.notes?.map((n) => n.id + ':' + n.kind);
    key = JSON.stringify([body.doc.page.defaultTabStop, kinds]);
    surroundings.set(body, key);
  }
  return key;
}

// Most tables contain no dynamic fields. Inspect a shared table only once, including nested cells.
const withFields = new WeakMap<DocTable, Paragraph[]>();
function tableLabels({ grid, part, fields }: TableProps) {
  if (!fields) return;
  let paragraphs = withFields.get(grid.table);
  if (!paragraphs) {
    paragraphs = readingOrder([{ kind: 'table', ...grid.table }]).filter((p) =>
      p.runs?.some(
        ({ object }) =>
          object?.kind === 'page' ||
          object?.kind === 'pages' ||
          object?.kind === 'sectionPages' ||
          object?.kind === 'note',
      ),
    );
    withFields.set(grid.table, paragraphs);
  }
  if (paragraphs.length)
    return JSON.stringify(
      paragraphs.map((p) => fieldLabels(p, fields.body, fields.layout, fields.pages, part.page)),
    );
}

export const TableBlock = memo(
  function TableBlock({
    grid,
    part,
    styles,
    look,
    redrawn,
    selected,
    print = false,
    fields,
  }: TableProps) {
    const { model, focusEditor } = useEditorCommands();
    const docState = useDocState();
    const { table } = grid;
    const allTableStyles = useMemo(() => model.docTableStyles(), [model]);
    const preview = useContext(StylePreview);
    const { textMarkup } = useContext(ReviewAppearance);
    const menu = useObjectMenu();
    const spelling = useContext(CellSpelling);
    const clicked = useRef<Place>(undefined);
    function command(run: TableCommand) {
      const { finder, documentId, selection } = docState.view();
      const index = finder?.current();
      if (!index || !documentId || !selection) return;
      const edit = run(index, selection, documentId);
      if (edit && finder?.perform(edit)) focusEditor();
    }
    const entries = (): MenuEntry[] => {
      const { mode, actions, selection, index } = docState.view();
      const disabled = mode !== 'Editing',
        empty = !selection || collapsed(selection);
      const range = index && selection && tableSelection(index, selection);
      return [
        ...(clicked.current ? spelling(clicked.current) : []),
        { label: 'Cut', icon: 'cut', disabled: disabled || empty, run: actions?.cut },
        { label: 'Copy', icon: 'copy', disabled: empty, run: actions?.copy },
        {
          label: 'Copy Link',
          icon: 'insert:link',
          run: () => void copyLink(docState, model, table.id),
        },
        { label: 'Paste', icon: 'paste-formatting', disabled, run: () => actions?.paste('keep') },
        { type: 'divider' },
        {
          label: 'Insert',
          icon: 'insert-table-rows',
          disabled,
          submenu: (['Above', 'Below', 'Left', 'Right'] as const).map((side) => ({
            label: 'Insert ' + side,
            icon: 'table:insert-' + side.toLowerCase(),
            run: () => command(insertBand(side)),
          })),
        },
        {
          label: 'Delete',
          icon: 'insert:delete',
          disabled,
          submenu: [
            {
              label: 'Delete Cells…',
              icon: 'delete-cells',
              run: () => showTableDialog('Delete Cells'),
            },
            ...(['Rows', 'Columns', 'Table'] as const).map((band) => ({
              label: 'Delete ' + band,
              icon: band === 'Table' ? 'table:delete-table' : 'delete-table-' + band.toLowerCase(),
              run: () => command(deleteBand(band)),
            })),
          ],
        },
        {
          label: 'Merge Cells',
          icon: 'merge-cells',
          disabled: disabled || !range || !canMerge(range),
          run: () => command(mergeCells),
        },
        {
          label: 'Split Cells…',
          icon: 'unmerge-cells',
          disabled,
          run: () => showTableDialog('Split Cells'),
        },
        {
          label: 'Distribute',
          icon: 'table:distribute-columns',
          disabled,
          submenu: (['Rows', 'Columns'] as const).map((axis) => ({
            label: 'Distribute ' + axis,
            icon: 'table:distribute-' + axis.toLowerCase(),
            run: () => command(distribute(axis, axis === 'Rows' ? rowHeights() : undefined)),
          })),
        },
        {
          label: 'Table Properties…',
          icon: 'insert:table',
          disabled,
          run: () => showTableDialog('Table Properties'),
        },
        {
          label: 'Sort…',
          icon: 'sort-ascending',
          disabled: disabled || grid.cells.some((p) => p.bottom - p.row > 1),
          run: () => showTableDialog('Sort'),
        },
        {
          label: 'Repeat Header Rows',
          icon: 'table:repeat-header',
          disabled,
          run: () => command(repeatHeaders),
        },
        {
          label: 'New Comment…',
          icon: 'review:new-comment',
          disabled: textLocked(mode),
          run: newComment,
        },
      ];
    };
    const first =
      selected &&
      grid.cells.find((p) => p.cell.paragraphs.some((q) => q.id === selected.anchor.paragraph));
    const last =
      selected &&
      grid.cells.find((p) => p.cell.paragraphs.some((q) => q.id === selected.focus.paragraph));
    const band = selected?.band;
    const shaded = new Set(
      band?.table === table.id
        ? cellsInBounds(grid, {
            left: band.axis === 'Column' ? band.at : 0,
            right: band.axis === 'Column' ? band.at + 1 : table.columns.length,
            top: band.axis === 'Row' ? band.at : 0,
            bottom: band.axis === 'Row' ? band.at + 1 : table.rows.length,
          })
        : first && last && (selected?.cells || first !== last)
          ? cellsBetween(grid, first, last)
          : [],
    );
    const width = table.columns.reduce((a, b) => a + b, 0);
    function rows(start: number, end: number, replica: boolean) {
      return table.rows.slice(start, end).map((row, i) => {
        const r = start + i;
        // Continue a vertical span with an empty cell when its origin is on the preceding page.
        const cells =
          r === start && start > 0
            ? grid.cells.filter((p) => p.row <= r && p.bottom > r).toSorted((a, b) => a.col - b.col)
            : row.cells.flatMap((c) => grid.byId.get(c.id) ?? []);
        return (
          <tr
            key={row.id}
            data-doc-row={replica ? undefined : row.id}
            style={{ height: row.height && row.height + 'pt' }}
          >
            {cells.map((p) => {
              const { cell } = p;
              const format = condition(table, r, p.col, look);
              const m = table.margins;
              const exact =
                row.exactHeight && row.height !== undefined && p.bottom === r + 1
                  ? Math.max(0, row.height - (m?.top ?? 0) - (m?.bottom ?? 0))
                  : undefined;
              const Wrapper = exact === undefined ? Fragment : 'div';
              return (
                <td
                  key={cell.id}
                  colSpan={p.right - p.col}
                  rowSpan={Math.min(end, p.bottom) - r}
                  data-doc-cell={!replica && !print ? cell.id : undefined}
                  data-selected={shaded.has(p) || undefined}
                  style={{
                    ...cellLook(cell, format, look),
                    ...(m && {
                      padding: [m.top, m.right, m.bottom, m.left].map((v) => v + 'pt').join(' '),
                    }),
                  }}
                >
                  <Wrapper
                    {...(exact !== undefined && {
                      style: { maxHeight: exact + 'pt', overflow: 'hidden' },
                    })}
                  >
                    {p.row === r &&
                      cell.paragraphs.flatMap((paragraph) => {
                        paragraph = preview?.get(paragraph.id) ?? paragraph;
                        const style = {
                          ...styleOf(styles, paragraph),
                          spaceAfter: 0,
                          lineSpacing: 1,
                          ...cell.textFormat,
                        };
                        const headerStyle = {
                          ...style,
                          ...(format.color && { color: format.color }),
                          ...(format.bold !== undefined && { bold: format.bold }),
                        };
                        return [
                          ...(cell.tablesBefore?.[paragraph.id] ?? []).map((nested) => (
                            <TableBlock
                              key={nested.id}
                              fields={fields}
                              grid={new TableGrid(nested)}
                              part={{
                                page: part.page,
                                start: 0,
                                end: nested.rows.length,
                                margin: 0,
                                repeat: false,
                              }}
                              styles={styles}
                              look={allTableStyles.find(
                                (s) => s.name === (nested.style ?? 'Table Grid'),
                              )}
                              redrawn={redrawn}
                              selected={
                                selected &&
                                (selected.band?.table === nested.id ||
                                  fields?.body.cells.get(selected.focus.paragraph)?.grid.table
                                    .id === nested.id ||
                                  fields?.body.cells.get(selected.anchor.paragraph)?.grid.table
                                    .id === nested.id)
                                  ? selected
                                  : undefined
                              }
                              print={print || replica}
                            />
                          )),
                          <ParagraphText
                            key={paragraph.id + ':' + (redrawn?.get(paragraph.id) ?? 0)}
                            fieldLabels={
                              fields
                                ? fieldLabels(
                                    paragraph,
                                    fields.body,
                                    fields.layout,
                                    fields.pages,
                                    part.page,
                                  )
                                : undefined
                            }
                            {...pieceInputs(paragraph, headerStyle, fields)}
                            paragraph={paragraph}
                            json={jsonOf(paragraph)}
                            page={part.page}
                            cellCaret={
                              !replica &&
                              selected?.focus.paragraph === paragraph.id &&
                              collapsed(selected)
                                ? selected.focus.at
                                : undefined
                            }
                            style={headerStyle}
                            from={0}
                            to={lengthOf(paragraph)}
                            first
                            last
                            margin={0}
                            replica={replica}
                          />,
                        ];
                      })}
                  </Wrapper>
                  {!print && !replica && <Handles grid={grid} p={p} focus={focusEditor} />}
                </td>
              );
            })}
          </tr>
        );
      });
    }
    if (table.revision?.deleted && textMarkup !== 'All Markup' && textMarkup !== 'Original')
      return null;
    return (
      <div style={columnStyle(part)}>
        <table
          className="doc-table"
          aria-label={table.title || 'Document table'}
          aria-description={table.description}
          onPointerDownCapture={(e) => {
            const { borderPainter: pen, finder, documentId, mode } = docState.view();
            if (
              !pen ||
              print ||
              mode !== 'Editing' ||
              !documentId ||
              e.button !== 0 ||
              !(e.target instanceof Element)
            )
              return;
            const td = e.target.closest('td'),
              index = finder?.current();
            const pos = td?.dataset['docCell'] && grid.byId.get(td.dataset['docCell']);
            if (!td || !pos || !index) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = td.getBoundingClientRect();
            const distances = [
              Math.abs(e.clientY - rect.top),
              Math.abs(e.clientY - rect.bottom),
              Math.abs(e.clientX - rect.left),
              Math.abs(e.clientX - rect.right),
            ];
            const edge = (['Top Border', 'Bottom Border', 'Left Border', 'Right Border'] as const)[
              distances.indexOf(Math.min(...distances))
            ];
            if (edge) {
              const change = setBorders(edge, pen, look?.borderColor)(
                index,
                cellCaret(pos.cell),
                documentId,
              );
              if (change) finder?.perform(change);
            }
            docState.set({ borderPainter: undefined });
          }}
          onContextMenu={
            !print
              ? (e) => {
                  if (e.defaultPrevented) return;
                  e.preventDefault();
                  {
                    const target = e.target instanceof Element && e.target.closest('td');
                    clicked.current = target
                      ? placeAtPoint(target, e.clientX, e.clientY)
                      : undefined;
                    const cell = target && target.dataset['docCell'];
                    const p = cell && grid.byId.get(cell);
                    if (!p) return;
                    const { index, selection, finder } = docState.view();
                    if (
                      !selection ||
                      !index ||
                      !tableSelection(index, selection)?.cells.some(
                        (pos) => pos.cell.id === p.cell.id,
                      )
                    ) {
                      finder?.select(cellCaret(p.cell));
                      focusEditor();
                    }
                  }
                  menu.open(e.clientX, e.clientY);
                }
              : undefined
          }
          onMouseDownCapture={(e) => {
            if (e.button === 2 && !print) e.preventDefault();
            if (
              e.button === 0 &&
              e.target instanceof Element &&
              !e.target.closest('button,[role=separator]') &&
              docState.view().selection?.cells
            ) {
              const at = docState.view().selection;
              if (at) docState.set({ selection: { anchor: at.anchor, focus: at.focus } });
            }
          }}
          style={{
            width: table.autoFit ? 'max-content' : width + 'pt',
            tableLayout: table.autoFit ? 'auto' : 'fixed',
            maxWidth: 'min(100%, var(--uo-doc-table-max-width))',
            marginTop: print || part.column !== undefined ? 0 : part.margin,
            marginLeft:
              table.align === 'center' || table.align === 'right'
                ? 'auto'
                : (table.indent ?? 0) + 'pt',
            marginRight: table.align === 'center' ? 'auto' : undefined,
          }}
        >
          <colgroup>
            {table.columns.map((w, i) => (
              <col key={i} style={{ width: table.autoFit ? undefined : (w / width) * 100 + '%' }} />
            ))}
          </colgroup>
          {part.repeat && (
            <thead contentEditable={false} aria-label="Repeated header rows">
              {rows(0, headerCount(table), true)}
            </thead>
          )}
          <tbody>{rows(part.start, part.end, false)}</tbody>
        </table>
        {!print && <ObjectMenu menu={menu} entries={entries} label="Table actions" />}
      </div>
    );
  },
  (a, b) =>
    tableLabels(a) === tableLabels(b) &&
    a.styles === b.styles &&
    a.look === b.look &&
    a.redrawn === b.redrawn &&
    a.selected === b.selected &&
    a.print === b.print &&
    !a.fields === !b.fields &&
    a.fields?.styles === b.fields?.styles &&
    surroundingsOf(a.fields?.body) === surroundingsOf(b.fields?.body) &&
    JSON.stringify(a.part) === JSON.stringify(b.part) &&
    (a.grid.table === b.grid.table || jsonOfTable(a.grid.table) === jsonOfTable(b.grid.table)),
);
