// Version History (CANVAS-STAGE-032): a frame's saved versions, newest first after the current
// one, with a preview that runs no scripts; Save Version… and Restore This Version.
import type { Canvas } from '@usual-office/core/canvas';
import { useMemo, useState } from 'react';

import { useCanvasFrame } from '../mirror.ts';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { googleFaces } from '../design/googleFaces.ts';
import type { CanvasSession } from '../session.ts';
import { DIALOG } from '../ui/index.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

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

/** An asset as a `data:` URL, as the frame host gives it (CANVAS-EL-009). */
function dataUrl(canvas: Canvas, asset: string, mime: string): string {
  const bytes = canvas.assetBytes(asset);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

// By canvas: an asset's URL, kept by content, whichever editor shows it.
const urls = new WeakMap<Canvas, Map<string, string>>();

/**
 * The preview's document: the render form without the runtime, so no script runs, with the
 * assets it names (`asset:` in its source, and the faces of the canvas fonts the frame uses) as
 * the frame host maps them.
 */
function previewHtml(canvas: Canvas, frame: string, version: string | undefined): string {
  const source = version ? canvas.versionHtml(frame, version) : canvas.frameHtml(frame);
  const named = new Set([...source.matchAll(/asset:([\w-]+)/g)].map((m) => m[1] ?? ''));
  try {
    const used = new Set(
      canvas
        .fontFamilies({ frame })
        .filter((f) => f.canvasFont)
        .map((f) => f.family.toLowerCase()),
    );
    for (const family of canvas.fonts())
      if (used.has(family.family.toLowerCase()))
        for (const face of family.faces) named.add(face.asset);
  } catch {
    // No fonts to add.
  }
  const known = urls.get(canvas) ?? new Map<string, string>();
  urls.set(canvas, known);
  const assetUrls: Record<string, string> = {};
  for (const asset of canvas.assets()) {
    if (!named.has(asset.id)) continue;
    let url = known.get(asset.id);
    if (!url) known.set(asset.id, (url = dataUrl(canvas, asset.id, asset.mime)));
    assetUrls[asset.id] = url;
  }
  const fontFaces = googleFaces(canvas, frame);
  const options = { assetUrls, ...(fontFaces !== undefined && { fontFaces }) };
  try {
    // The engine reads `assetUrls` from JSON, as `renderFrame`'s: a record, though typed a Map.
    return version
      ? canvas.versionHtml(frame, version, {
          form: 'render',
          ...(options as unknown as { assetUrls: Map<string, string> }),
        })
      : canvas.renderFrame(frame, options).html;
  } catch {
    return source;
  }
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
  const [redrawTick, redraw] = useState(0);
  const [chosen, setChosen] = useState<string>('current');
  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState('');
  const canvas = session.canvas;
  const entry = useCanvasFrame(session, frame) ?? canvas.frame(frame);
  const versions = useMemo(
    () =>
      entry.versionCount >= 0 && redrawTick >= 0
        ? canvas.versions(frame).toSorted((a, b) => b.savedAt - a.savedAt)
        : [],
    [canvas, frame, entry.versionCount, redrawTick],
  );
  const version = versions.find((v) => v.id === chosen);
  const html = useMemo(
    () => (entry.revision >= 0 ? previewHtml(canvas, frame, version?.id) : ''),
    [canvas, frame, version?.id, entry.revision],
  );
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

/** A frame's versions: none while a host replaces the built-in version history
 * (extensions/builtIns.ts). */
export function openVersionHistory(session: CanvasSession, frame: string): void {
  if (!isBuiltIn(session.editor, 'usual-office.version-history')) return;
  openDialog(
    (close) => <VersionHistory session={session} frame={frame} close={close} />,
    session.editor,
  );
}
