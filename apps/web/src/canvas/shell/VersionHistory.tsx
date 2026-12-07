// Version History (CANVAS-STAGE-032): a frame's saved versions, newest first after the current
// one, with a preview that runs no scripts; Save Version… and Restore This Version.
import { useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../session.ts';
import { DIALOG } from '../ui/index.ts';

const PREVIEW_WIDTH = 696;

function when(at: number): string {
  const date = new Date(at);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
}

function VersionHistory({
  session,
  frame,
  close,
}: {
  session: CanvasSession;
  frame: string;
  close: () => void;
}) {
  const [, redraw] = useState(0);
  const [chosen, setChosen] = useState<string>('current');
  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState('');
  const canvas = session.canvas;
  const entry = canvas.frame(frame);
  const versions = canvas.versions(frame).toSorted((a, b) => b.savedAt - a.savedAt);
  const version = versions.find((v) => v.id === chosen);
  const html = version ? canvas.versionHtml(frame, version.id) : canvas.frameHtml(frame);
  const width = version?.width ?? entry.width;
  const height = version?.height ?? entry.height;
  const scale = Math.min(1, PREVIEW_WIDTH / Math.max(1, width));
  const fixed = entry.locked || session.viewing;
  return (
    <RibbonDialog
      title="Version History"
      close={close}
      className={`${DIALOG} cv-versions`}
      closeLabel="Close"
      buttons={
        <>
          <button type="button" disabled={fixed} onClick={() => setNaming(true)}>
            Save Version…
          </button>
          <button
            type="button"
            className="primary"
            disabled={fixed || !version}
            onClick={() => {
              if (!version) return;
              session.apply({ type: 'restoreVersion', frame, version: version.id });
              close();
            }}
          >
            Restore This Version
          </button>
        </>
      }
    >
      <div className="cv-versions-body">
        <ul className="cv-versions-list" role="listbox" aria-label="Versions">
          <li
            role="option"
            aria-selected={chosen === 'current'}
            tabIndex={0}
            onClick={() => setChosen('current')}
          >
            <strong>Current version</strong>
            <span>
              {entry.width} × {entry.height}
            </span>
          </li>
          {versions.map((v) => (
            <li
              key={v.id}
              role="option"
              aria-selected={chosen === v.id}
              tabIndex={-1}
              onClick={() => setChosen(v.id)}
            >
              {v.label ? <strong>{v.label}</strong> : null}
              <span>{v.savedBy.name}</span>
              <span>{when(v.savedAt)}</span>
              <span>
                {v.width} × {v.height}
              </span>
            </li>
          ))}
        </ul>
        <div
          className="cv-versions-preview"
          style={{ width: PREVIEW_WIDTH, height: height * scale }}
        >
          <iframe
            title="Preview"
            sandbox=""
            srcDoc={html}
            style={{ width, height, transform: `scale(${scale})`, transformOrigin: '0 0' }}
          />
        </div>
      </div>
      {naming ? (
        <div className="ribbon-dialog-fields cv-versions-name">
          <label>
            <span>Name (optional)</span>
            <input
              autoFocus
              value={label}
              maxLength={100}
              onChange={(e) => setLabel(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const name = label.trim();
                session.apply({ type: 'saveVersion', frame, ...(name && { label: name }) });
                setNaming(false);
                setLabel('');
                redraw((n) => n + 1);
              }}
            />
          </label>
        </div>
      ) : null}
    </RibbonDialog>
  );
}

export function openVersionHistory(session: CanvasSession, frame: string): void {
  openDialog((close) => <VersionHistory session={session} frame={frame} close={close} />);
}
