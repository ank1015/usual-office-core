// The canvas's part of the status bar (CANVAS-STAGE-001, -003, -029): Zoom Out, the percentage
// (a text box), its ⌄ menu, Zoom In, then Full Screen. The sheet's markup and look.
import { memo, useState } from 'react';

import { setFocusView } from '../../doc/focusView.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { useCanvasView, type CanvasSession } from '../session.ts';
import { MAX_ZOOM, MIN_ZOOM, parseZoom, ZOOM_STEP, zoomText } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { setCanvasPrefs, useCanvasPrefs } from './prefs.ts';

const zoomOf = (v: { camera: { zoom: number } }) => v.camera.zoom;

export const CanvasStatus = memo(function CanvasStatus({
  session,
  focus,
}: {
  session: CanvasSession;
  focus: () => void;
}) {
  const zoom = useCanvasView(session, zoomOf);
  const prefs = useCanvasPrefs();
  const stage = stageOf(session);
  const menu = useDropdown();
  const [draft, setDraft] = useState<string>();
  const shown = zoomText(zoom);
  return (
    <>
      <span className="status-spacer" />
      <div className="status-zoom x-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom Out"
          data-tip="Zoom Out"
          disabled={zoom <= MIN_ZOOM}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => stage.zoomBy(1 / ZOOM_STEP)}
        >
          <Icon icon="subtract" size={16} />
        </button>
        <div className="x-zoom-box">
          <input
            aria-label="Zoom percentage"
            className="status-zoom-value"
            value={draft ?? shown}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={() => setDraft(undefined)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const next = draft === undefined ? undefined : parseZoom(draft);
                if (next !== undefined) stage.zoomTo(next);
                setDraft(undefined);
                focus();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDraft(undefined);
                focus();
              }
            }}
          />
          <button
            type="button"
            className="x-bar-button"
            aria-label="Zoom"
            aria-haspopup="menu"
            aria-expanded={menu.open}
            data-tip="Zoom"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => menu.toggle(e.currentTarget)}
          >
            <Icon icon="chevron-down" size={12} />
          </button>
        </div>
        <Dropdown state={menu} label="Zoom">
          {() => (
            <MenuEntries
              entries={[
                { label: 'Zoom In', run: () => stage.zoomBy(ZOOM_STEP) },
                { label: 'Zoom Out', run: () => stage.zoomBy(1 / ZOOM_STEP) },
                ...(session.page
                  ? []
                  : [
                      { label: 'Zoom to Fit', run: () => stage.zoomToFit() },
                      {
                        label: 'Zoom to Selection',
                        disabled: session.view.selection.length === 0,
                        run: () => stage.zoomToSelection(),
                      },
                    ]),
                { type: 'divider' },
                { label: '50%', run: () => stage.zoomTo(0.5) },
                { label: '100%', run: () => stage.zoomTo(1) },
                { label: '200%', run: () => stage.zoomTo(2) },
                ...(session.page
                  ? []
                  : ([
                      { type: 'divider' },
                      {
                        label: 'Rulers',
                        checked: prefs.rulers,
                        checkRole: 'menuitemcheckbox',
                        icon: prefs.rulers ? 'checkmark' : undefined,
                        run: () => setCanvasPrefs({ rulers: !prefs.rulers }),
                      },
                    ] as const)),
              ]}
            />
          )}
        </Dropdown>
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom In"
          data-tip="Zoom In"
          disabled={zoom >= MAX_ZOOM}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => stage.zoomBy(ZOOM_STEP)}
        >
          <Icon icon="add" size={16} />
        </button>
      </div>
      <button
        type="button"
        className="x-bar-button"
        aria-label="Full Screen"
        data-tip="Full Screen"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setFocusView(true, session.editor)}
      >
        <Icon icon="full-screen" size={16} />
      </button>
    </>
  );
});
