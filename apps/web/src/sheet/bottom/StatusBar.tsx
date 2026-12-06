// A grid's status bar, as Excel's: Workbook Statistics on the left; the selection's statistics,
// the zoom and full screen on the right.

import { toA1 } from '@usual-office/core/sheets';
import { memo, useEffect, useState, useSyncExternalStore } from 'react';

import { activeMark, snapshot, subscribe } from '../clipboard.ts';
import { useEditor } from '../editor.tsx';
import type { EditSession } from '../formula/editStore.ts';
import { useSheetFilter } from '../filter/sheetFilter.ts';
import { filteredRowCount } from '../filter/visibleRows.ts';
import { openDialog } from '../ribbon/controls.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../ribbon/menu.tsx';
import { SelectionSummary } from './SelectionSummary.tsx';
import { WorkbookStatistics } from './WorkbookStatistics.tsx';

import { ZOOM_PRESETS } from './zoom.ts';

function useFullScreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  return on;
}

function modeOf(entry: EditSession | undefined) {
  return entry === undefined
    ? 'Ready'
    : entry.mode === 'edit'
      ? 'Edit'
      : entry.pointing
        ? 'Point'
        : 'Enter';
}

/** Kept when the screen around it is drawn again: it draws again for the editor's changes. */
export const StatusBar = memo(function StatusBar() {
  const editor = useEditor();
  const { zoom, setZoom, focusGrid, workbook, sheet } = editor;
  const circular = workbook.circularReference(sheet);
  // The mode only: typing in a cell changes the edit, not the mode, and draws nothing here.
  const mode = useSyncExternalStore(editor.edit.subscribe, () => modeOf(editor.edit.get()));
  const { filter, filtered } = useSheetFilter();
  const filterStatus =
    filter?.criteria.length === 1
      ? (() => {
          const { startRow, endRow } = filter.range;
          const total = endRow - startRow;
          const count = filteredRowCount(filtered, startRow + 1, endRow);
          return `${total - count} of ${total} records found`;
        })()
      : filter?.criteria.length || filtered.length
        ? 'Filters applied'
        : undefined;
  const copying = activeMark(useSyncExternalStore(subscribe, snapshot), editor) !== undefined;
  const zoomMenu = useDropdown();
  const fullScreen = useFullScreen();
  const percent = Math.round(zoom * 100);
  const [zoomDraft, setZoomDraft] = useState<string>();
  function changeZoom(next: number) {
    setZoom(Math.min(400, Math.max(10, next)) / 100);
    focusGrid();
  }

  return (
    <>
      <span className="x-status-mode" aria-label="Cell mode">
        {mode}
      </span>
      {!copying && (
        <button
          type="button"
          className="x-status-button"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => openDialog((close) => <WorkbookStatistics close={close} />)}
        >
          Workbook Statistics
        </button>
      )}
      <span className="x-status-message" aria-live="polite" aria-atomic="true">
        {copying ? 'Select destination and press ENTER or choose Paste' : ''}
      </span>
      {filterStatus && !copying ? (
        <span className="x-status-message" aria-live="polite">
          <Icon icon="filter" size={14} />
          {filterStatus}
        </span>
      ) : null}
      {circular ? (
        <span role="status" className="x-status-circular">
          {circular.sheet === sheet
            ? `Circular References: ${toA1(circular.cell.row, circular.cell.col)}`
            : 'Circular References'}
        </span>
      ) : null}
      <span className="status-spacer" />
      <SelectionSummary />
      <div className="status-zoom x-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom out"
          data-tip="Zoom Out"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => changeZoom(percent - 10)}
          disabled={percent <= 10}
        >
          <Icon icon="subtract" size={16} />
        </button>
        <div className="x-zoom-box">
          <input
            aria-label="Zoom percentage"
            className="status-zoom-value"
            value={zoomDraft ?? `${percent}%`}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setZoomDraft(e.currentTarget.value)}
            onBlur={(e) => {
              const value = e.currentTarget.value.trim();
              if (zoomDraft !== undefined && /^\d+(?:\.\d+)?%?$/.test(value)) {
                setZoom(Math.min(400, Math.max(10, parseFloat(value))) / 100);
              }
              setZoomDraft(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
                focusGrid();
              }
              if (e.key === 'Escape') {
                e.currentTarget.value = `${percent}%`;
                setZoomDraft(undefined);
                focusGrid();
              }
            }}
          />
          <button
            type="button"
            className="x-bar-button"
            data-sheet-key-tip="ZB"
            aria-label="Zoom"
            aria-haspopup="menu"
            aria-expanded={zoomMenu.open}
            data-tip="Zoom"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => zoomMenu.toggle(e.currentTarget)}
          >
            <Icon icon="chevron-down" size={12} />
          </button>
        </div>
        <Dropdown state={zoomMenu} label="Zoom">
          {() => (
            <MenuEntries
              entries={ZOOM_PRESETS.map((z) => ({
                label: `${z}%`,
                run: () => changeZoom(z),
              }))}
            />
          )}
        </Dropdown>
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom in"
          data-tip="Zoom In"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => changeZoom(percent + 10)}
          disabled={percent >= 400}
        >
          <Icon icon="add" size={16} />
        </button>
      </div>
      <button
        type="button"
        className="x-bar-button"
        aria-label={fullScreen ? 'Exit Full Screen' : 'Full Screen'}
        aria-pressed={fullScreen}
        data-tip={fullScreen ? 'Exit Full Screen' : 'Full Screen'}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          if (document.fullscreenElement !== null) void document.exitFullscreen();
          else void document.documentElement.requestFullscreen?.().catch(() => undefined);
        }}
      >
        <Icon icon={fullScreen ? 'full-screen-exit' : 'full-screen'} size={16} />
      </button>
    </>
  );
});
