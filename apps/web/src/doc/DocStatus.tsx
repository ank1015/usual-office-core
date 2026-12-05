// A document's status bar (DOCS-TAB-003), as Word's: "Page N of M" and its words at the left;
// the zoom at the right: Zoom Out, a slider, Zoom In and the percentage.

import './doc.css';

import { Icon } from '../sheet/ribbon/Icon.tsx';
import { pageStatus } from './pages.ts';
import { wordStatus } from './words.ts';
import { clampZoom, MAX_ZOOM, MIN_ZOOM, stepZoom } from './zoom.ts';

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
  onZoom: (percent: number) => void;
};

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

export function DocStatus({ page, pages, words, selectedWords, zoom, onZoom }: DocStatusProps) {
  return (
    <div
      className="workbook-status x-status-bar doc-status"
      role="group"
      aria-label="Document status"
    >
      <span className="x-status-text">{pageStatus(page, pages)}</span>
      <span className="x-status-text">{wordStatus(words, selectedWords)}</span>
      <span className="status-spacer" />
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
        <input
          type="range"
          className="doc-zoom-slider"
          aria-label="Zoom"
          aria-valuetext={`${zoom}%`}
          min={Math.min(MIN_ZOOM, zoom)}
          max={MAX_ZOOM}
          step="any"
          value={zoom}
          onKeyDown={(e) => {
            const direction =
              e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                ? -1
                : e.key === 'ArrowRight' || e.key === 'ArrowUp'
                  ? 1
                  : undefined;
            if (direction === undefined) return;
            e.preventDefault();
            if (direction < 0 && zoom <= MIN_ZOOM) return;
            onZoom(stepZoom(zoom, direction));
          }}
          onChange={(e) => onZoom(clampZoom(Number(e.currentTarget.value)))}
        />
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
        <span className="doc-zoom-value">{zoom}%</span>
      </div>
    </div>
  );
}
