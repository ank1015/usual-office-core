import { type CellRef, toA1 } from '@usual-office/core/sheets';
import { memo, useEffect, useRef } from 'react';

import { setSearching } from '../../editor/ribbon/commands.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import {
  CommandSearchBox,
  rememberSearch,
  type SearchExtraOption,
} from '../../editor/ribbon/SearchBox.tsx';
import { useEditor } from '../editor.tsx';
import { single } from '../gridSelection.ts';
import { openPanel, rememberQuery } from '../panels.ts';
import { type CellMatch, EXCEL, findCells } from './commandSearch.ts';
import { useOffRibbonCommands } from './offRibbonCommands.tsx';
import { useEditorInstance } from '../../host.tsx';
import { searchPlaceholder } from '../../editor/ribbon/SearchBox.tsx';
import { useKeymap } from '../../keymap/keymap.ts';
import { useBuiltIn } from '../../extensions/registry.ts';

const MOST_CELLS = 5;

function Highlighted({ match }: { match: CellMatch }) {
  const { text, start, length } = match;
  const from = Math.max(0, start - 20);
  return (
    <>
      {from > 0 ? '…' : ''}
      {text.slice(from, start)}
      <mark>{text.slice(start, start + length)}</mark>
      {text.slice(start + length, start + length + 60)}
      {text.length > start + length + 60 ? '…' : ''}
    </>
  );
}

export const SearchBox = memo(function SearchBox() {
  const editor = useEditor();
  useOffRibbonCommands();
  const pending = useRef<CellRef & { sheet: string }>(undefined);

  const instance = useEditorInstance();
  useEffect(() => () => setSearching(false, instance), [instance]);
  const searching = useBuiltIn('usual-office.find');

  useEffect(() => {
    const cell = pending.current;
    if (cell === undefined || cell.sheet !== editor.sheet) return;
    pending.current = undefined;
    editor.goToCell.current?.(cell);
  }, [editor.sheet, editor.goToCell]);

  function goTo(match: CellMatch, query: string, leave: () => void) {
    rememberSearch(query);
    leave();
    if (match.sheet === editor.sheet) {
      editor.goToCell.current?.(match);
      return;
    }
    pending.current = match;
    editor.openSheet(match.sheet);
    editor.setSelection(single(match));
  }

  const keymap = useKeymap();
  return (
    <CommandSearchBox
      placeholder={searchPlaceholder(keymap)}
      keyTip="Q"
      includeDisabled
      altQ
      onOpenChange={setSearching}
      extraHeading="Find in Workbook"
      vocabulary={EXCEL}
      extraOptions={(query, leave) => {
        // Finding in the workbook is the built-in Find's (extensions/builtIns.ts); tools stay.
        if (!searching) return [];
        const { workbook } = editor;
        const cells = findCells(
          editor.sheets
            .filter((s) => !s.hidden)
            .map((s) => ({ id: s.id, name: s.name, cells: () => workbook.cells(s.id) })),
          query,
          MOST_CELLS,
        );
        const out: SearchExtraOption[] = cells.matches.map((match) => {
          const address = toA1(match.row, match.col);
          return {
            kind: 'cell',
            label: `${match.sheetName} ${address}: ${match.text}`,
            content: (
              <>
                <span className="x-menu-icon">
                  <Icon icon="file:cell" />
                </span>
                <span className="x-search-cell">
                  <Highlighted match={match} />
                </span>
                <span className="x-search-where">
                  {match.sheetName} · {address}
                </span>
              </>
            ),
            run: () => goTo(match, query, leave),
          };
        });
        if (cells.total > 0) {
          out.push({
            kind: 'all',
            label: 'See all results',
            content: (
              <>
                <span className="x-menu-icon">
                  <Icon icon="file:see-all" />
                </span>
                <span className="x-menu-text">See all results</span>
                <span className="x-search-where">
                  {cells.total >= 1000 ? '1000+' : cells.total}{' '}
                  {cells.total === 1 ? 'cell' : 'cells'}
                </span>
              </>
            ),
            run: () => {
              rememberSearch(query);
              rememberQuery(editor, query.trim());
              leave();
              openPanel(editor, 'find-all');
            },
          });
        }
        return out;
      }}
    />
  );
});
