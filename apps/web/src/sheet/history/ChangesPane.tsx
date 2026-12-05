import { type CellRef, fromA1 } from '@usual-office/core/sheets';
import { useState } from 'react';

import { useFileInfo } from '../../editor/fileInfo.ts';
import type { HistoryEntry } from '../../storage.ts';
import { initials } from '../comments/CommentCard.tsx';
import { commentTime } from '../comments/time.ts';
import { useEditor } from '../editor.tsx';
import { contains, parseSelection } from '../gridSelection.ts';
import { rangeText } from '../ribbon/data/region.ts';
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
  const [scope, setScope] = useState(initial.scope);
  const [sheet, setSheet] = useState(initial.scope === 'workbook' ? editor.sheet : initial.sheet);
  const selected = rangeText(editor.selection.last);
  const [range, setRange] = useState(initial.scope === 'range' ? initial.range : selected);
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState(false);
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
      <form
        className="changes-filters"
        onSubmit={(event) => {
          event.preventDefault();
          const next = readRange(draft);
          setError(!next);
          if (next) setRange(rangeText(next));
        }}
      >
        <select
          aria-label="Change scope"
          value={scope}
          onChange={(event) => setScope(event.currentTarget.value as ChangesFilter['scope'])}
        >
          <option value="workbook">This workbook</option>
          <option value="sheet">Sheet</option>
          <option value="range">Range</option>
        </select>
        {scope !== 'workbook' ? (
          <select
            aria-label="Filter by sheet"
            value={sheet}
            onChange={(event) => setSheet(event.currentTarget.value)}
          >
            {sheets.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : null}
        {scope === 'range' ? (
          <div className="changes-range">
            <input
              aria-label="Filter by range"
              aria-invalid={error || undefined}
              value={draft}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setError(false);
              }}
            />
            <button type="submit">Apply</button>
          </div>
        ) : null}
        {scope === 'range' && error ? (
          <p role="alert">Enter a cell or range such as A1:B5.</p>
        ) : null}
      </form>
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
          <div>
            <strong>{author}</strong>
            <time dateTime={date.toISOString()}>{commentTime(entry.at)}</time>
          </div>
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
              {shown.map(({ address, before, after }) => (
                <li key={address} className="change-values">
                  {entry.range === address ? null : chip(address)}
                  <del>{before.input || '(blank)'}</del>
                  <span aria-hidden="true">→</span>
                  <ins>{after.input || '(blank)'}</ins>
                </li>
              ))}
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
