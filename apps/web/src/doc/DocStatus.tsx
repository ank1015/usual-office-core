// A document's status bar (DOCS-TAB-003), at its right: "Page N of M", its words, and the zoom:
// Zoom Out, the percentage (a menu of zooms), Zoom In and Fit; last, Focus (DOCS-TAB-008).

import './doc.css';
import { memo } from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../editor/ribbon/menu.tsx';
import { setFocusView } from './focusView.ts';
import { pageStatus } from './pages.ts';
import { wordStatus } from './words.ts';
import { MAX_ZOOM, MIN_ZOOM, stepZoom, ZOOM_CHOICES } from './zoom.ts';

export type DocStatusProps = {
  /** The page the caret is on, from 1. */
  page: number;
  pages: number;
  /** The document's words (`countWords`). */
  words: number;
  /** The selection's words, while text is selected. */
  selectedWords?: number | undefined;
  /** In percent. */
  zoom: number;
  separatePages: boolean;
  fitted: boolean;
  onFit: () => void;
  onZoom: (percent: number) => void;
};

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

export const DocStatus = memo(function DocStatus({
  page,
  pages,
  words,
  selectedWords,
  zoom,
  separatePages,
  fitted,
  onFit,
  onZoom,
}: DocStatusProps) {
  const zoomMenu = useDropdown();
  return (
    <div className="model-status x-status-bar doc-status" role="group" aria-label="Document status">
      <span className="status-spacer" />
      {separatePages && <span className="x-status-text">{pageStatus(page, pages)}</span>}
      <span className="x-status-text">{wordStatus(words, selectedWords)}</span>
      <div className="x-zoom doc-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom Out"
          data-tip="Zoom Out"
          disabled={zoom <= MIN_ZOOM}
          onPointerDown={keep}
          onClick={() => onZoom(stepZoom(zoom, -1))}
        >
          <Icon icon="subtract" size={16} />
        </button>
        <button
          type="button"
          className="x-zoom-box"
          aria-label="Zoom"
          aria-haspopup="menu"
          aria-expanded={zoomMenu.open}
          data-tip="Zoom"
          onPointerDown={keep}
          onClick={(e) => zoomMenu.toggle(e.currentTarget)}
        >
          <span className="doc-zoom-value">{zoom}%</span>
          <Icon icon="chevron-down" size={12} />
        </button>
        <Dropdown state={zoomMenu} label="Zoom">
          {() => (
            <MenuEntries
              entries={ZOOM_CHOICES.map((choice) => ({
                label: `${choice}%`,
                checked: choice === zoom,
                run: () => onZoom(choice),
              }))}
            />
          )}
        </Dropdown>
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom In"
          data-tip="Zoom In"
          disabled={zoom >= MAX_ZOOM}
          onPointerDown={keep}
          onClick={() => onZoom(stepZoom(zoom, 1))}
        >
          <Icon icon="add" size={16} />
        </button>
        <button
          type="button"
          className="x-bar-button doc-fit"
          aria-pressed={fitted}
          onPointerDown={keep}
          onClick={onFit}
        >
          <Icon icon="doc:page-width" size={16} />
          Fit
        </button>
      </div>
      <button
        type="button"
        className="x-bar-button doc-focus"
        aria-label="Focus"
        data-tip="Focus"
        onPointerDown={keep}
        onClick={() => setFocusView(true)}
      >
        <Icon icon="full-screen" size={16} />
      </button>
    </div>
  );
});
