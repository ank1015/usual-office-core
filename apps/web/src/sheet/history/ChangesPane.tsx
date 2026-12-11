import { type CellRef, fromA1 } from '@usual-office/core/sheets';
import { useState } from 'react';

import { useFileInfo } from '../../editor/fileInfo.ts';
import type { HistoryEntry } from '@usual-office/session/indexeddb';
import { initials } from '../comments/CommentCard.tsx';
import { commentTime } from '../comments/time.ts';
import { useEditor } from '../editor.tsx';
import { contains, parseSelection } from '../gridSelection.ts';
import { rangeText } from '../ribbon/data/region.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { overlaps } from '../table/tableModel.ts';
import type { ChangesFilter } from './request.ts';
import './history.css';

const readRange = (input: string) => parseSelection(input, 1_048_576, 16_384);

type ChangeTarget = { sheet: string; cell: CellRef };

export function ChangesPane({
  initial,
  setTarget,
}: {
  initial: ChangesFilter;
  setTarget: (target: ChangeTarget) => void;
}) {
  const editor = useEditor();
  const info = useFileInfo();
  const [filter, setFilter] = useState(initial);
  const filters = useDropdown();
  const { scope } = filter;
  const sheet = scope === 'workbook' ? editor.sheet : filter.sheet;
  const range = scope === 'range' ? filter.range : rangeText(editor.selection.last);
  const filtered = scope === 'range' ? readRange(range) : undefined;
  const sheets = editor.sheets.map(({ id, name }) => ({ id, name }));
  const entries = (info?.history ?? []).filter((entry) => {
    if (scope === 'workbook') return true;
    if (entry.sheet !== sheet) return false;
    if (scope === 'sheet') return true;
    const changed = entry.range && readRange(entry.range);
    if (!changed || !filtered || !overlaps(changed, filtered)) return false;
    const values = entry.sheetCells;
    return (
      !values ||
      values.count > values.cells.length ||
      values.cells.some(({ address }) => {
        const at = fromA1(address);
        return contains(filtered, at.row, at.col);
      })
    );
  });

  return (
    <div className="sheet-changes">
      <div className="changes-scope">
        <button
          type="button"
          className="x-btn"
          aria-label="Filter changes"
          aria-haspopup="menu"
          aria-expanded={filters.open}
          onClick={(e) => filters.toggle(e.currentTarget)}
        >
          <Icon icon="filter" size={16} />
          <Icon icon="chevron-down" size={12} />
        </button>
        <span>
          {scope === 'workbook' ? 'This workbook' : sheets.find(({ id }) => id === sheet)?.name}
          {scope === 'range' ? ` ${range}` : null}
        </span>
        <Dropdown state={filters} label="Filter changes" className="changes-filter-menu">
          {() => (
            <MenuEntries
              entries={[
                {
                  type: 'custom',
                  label: 'Filter changes',
                  render: (close) => (
                    <div className="changes-filter-heading">
                      <strong>Filter changes</strong>
                      <button
                        type="button"
                        data-focusable={scope === 'workbook' ? undefined : true}
                        disabled={scope === 'workbook'}
                        onClick={() => {
                          setFilter({ scope: 'workbook' });
                          close();
                        }}
                      >
                        Clear all
                      </button>
                    </div>
                  ),
                },
                {
                  label: 'Range',
                  icon: 'insert:table',
                  submenu: [
                    {
                      type: 'custom',
                      label: 'Range',
                      render: (close) => (
                        <RangeFilter
                          sheets={sheets}
                          sheet={sheet}
                          range={range}
                          apply={(next) => {
                            setFilter(next);
                            close();
                          }}
                        />
                      ),
                    },
                  ],
                },
                {
                  label: 'Sheet',
                  icon: 'layout:active-sheet',
                  submenu: sheets.map(({ id, name }) => ({
                    label: name,
                    checked: scope === 'sheet' && id === sheet,
                    run: () => setFilter({ scope: 'sheet', sheet: id }),
                  })),
                },
              ]}
            />
          )}
        </Dropdown>
      </div>
      {entries.length === 0 ? (
        <p>No changes to show.</p>
      ) : (
        <ol className="changes-list" aria-label="Recent changes">
          {entries.map((entry, i) => (
            <ChangeCard
              key={i}
              entry={entry}
              sheetName={sheets.find(({ id }) => id === entry.sheet)?.name}
              range={filtered}
              setTarget={setTarget}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function RangeFilter({
  sheets,
  sheet: initialSheet,
  range,
  apply,
}: {
  sheets: { id: string; name: string }[];
  sheet: string;
  range: string;
  apply: (filter: ChangesFilter) => void;
}) {
  const [sheet, setSheet] = useState(initialSheet);
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState(false);
  return (
    <form
      className="changes-filters"
      onSubmit={(event) => {
        event.preventDefault();
        const next = readRange(draft);
        if (next) apply({ scope: 'range', sheet, range: rangeText(next) });
        else setError(true);
      }}
    >
      <select
        data-focusable
        aria-label="Filter by sheet"
        value={sheet}
        onChange={(event) => setSheet(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') event.stopPropagation();
        }}
      >
        {sheets.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <div className="changes-range">
        <input
          data-focusable
          aria-label="Filter by range"
          aria-invalid={error || undefined}
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setError(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') event.stopPropagation();
          }}
        />
        <button type="submit" data-focusable>
          Apply
        </button>
      </div>
      {error ? <p role="alert">Enter a cell or range such as A1:B5.</p> : null}
    </form>
  );
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });

function relativeTime(at: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? relative.format(-hours, 'hour')
    : relative.format(-Math.floor(hours / 24), 'day');
}

function ChangeCard({
  entry,
  sheetName,
  range,
  setTarget,
}: {
  entry: HistoryEntry;
  sheetName: string | undefined;
  range: ReturnType<typeof readRange>;
  setTarget: (target: ChangeTarget) => void;
}) {
  const editor = useEditor();
  const values = entry.sheetCells;
  const author = entry.author ?? 'You';
  const date = new Date(entry.at);
  const where = sheetName ?? values?.sheetName;
  const shown = values?.cells.filter(({ address }) => {
    if (!range) return true;
    const at = fromA1(address);
    return contains(range, at.row, at.col);
  });
  const remaining = values ? values.count - values.cells.length : 0;

  function chip(address: string) {
    const sheet = editor.sheets.find(({ id }) => id === entry.sheet);
    if (!sheet || sheet.hidden) return <span className="change-cell">{address}</span>;
    return (
      <button
        type="button"
        className="change-cell"
        title={`Go to ${address}`}
        onClick={() => {
          const at = readRange(address);
          if (!at) return;
          const cell = { row: at.startRow, col: at.startCol };
          if (sheet.id === editor.sheet) {
            editor.goToCell.current?.(cell);
            editor.focusGrid();
          } else {
            setTarget({ sheet: sheet.id, cell });
            editor.openSheet(sheet.id);
          }
        }}
      >
        {address}
      </button>
    );
  }

  return (
    <li className="change-card">
      <article>
        <div className="change-byline">
          <span className="change-avatar" aria-hidden="true">
            {initials(author)}
          </span>
          <strong>{author}</strong>
          <time dateTime={date.toISOString()} title={commentTime(entry.at)}>
            {relativeTime(entry.at)}
          </time>
        </div>
        <div className="change-detail">
          <p>
            {values && where
              ? `${entry.action.startsWith('Undo · ') ? 'Undo · ' : ''}Edited ${where}`
              : entry.action}
            {values && entry.range ? <> {chip(entry.range)}</> : null}
          </p>
          {shown?.length ? (
            <ul>
              {shown.map(({ address, before, after }) => {
                const previous = before.display || before.input || '(blank)';
                const updated = after.display || after.input || '(blank)';
                return (
                  <li key={address}>
                    {entry.range === address ? null : chip(address)}
                    <div
                      className="change-values"
                      role="group"
                      aria-label={`Changed from ${previous} to ${updated}`}
                    >
                      <ins>{updated}</ins>
                      <del>{previous}</del>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {remaining > 0 ? (
            <p>
              {remaining} more {remaining === 1 ? 'cell' : 'cells'} changed
            </p>
          ) : null}
        </div>
      </article>
    </li>
  );
}
