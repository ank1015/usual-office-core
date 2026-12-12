// The Export dialog (CANVAS-IO-003): which frames, the format, the scale and, for several
// images, Separate Files or One Image. PDF goes to the print preview (CANVAS-IO-006).

import { useEffect, useRef, useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { Select } from '../../editor/ribbon/Select.tsx';
import { showToast } from '../../editor/toast.tsx';
import { preferencesOf } from '../../host.tsx';
import type { CanvasSession } from '../session.ts';
import { DIALOG } from '../ui/index.ts';
import { exportSource, tabName } from './context.ts';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  MAX_PDF_FRAMES,
  SCALE_PRESETS,
  parseScale,
  scaleLabel,
} from './exportNames.ts';
import { ExportRefused, downloadFiles, exportFrames } from './exportFrames.ts';
import { exportSettings, saveExportSettings } from './exportSettings.ts';
import { openCanvasPrint } from './PrintPreview.tsx';
import type { Unread } from './frameImage.ts';
import './io.css';

const FORMAT_LABEL: Record<ExportFormat, string> = {
  png: 'PNG',
  jpg: 'JPG',
  svg: 'SVG',
  pdf: 'PDF',
  html: 'HTML',
};

export const PDF_LIMIT = 'A PDF holds at most 40 frames.';

/** The frames the dialog lists: the shown page's, in reading order, hidden ones included. */
export function exportableFrames(session: CanvasSession) {
  const { canvas, view } = session;
  const order = canvas.readingOrder(view.page, { hidden: true, standalone: true });
  return order.map((id) => canvas.frame(id));
}

export function ExportDialog({
  session,
  format: chosen,
  close,
}: {
  session: CanvasSession;
  /** The format a "Download as …" item chose; else the last one used. */
  format?: ExportFormat | undefined;
  close: () => void;
}) {
  const frames = exportableFrames(session);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => {
    const selected = session.view.selection.filter((id) => frames.some((f) => f.id === id));
    return new Set(selected.length ? selected : frames.filter((f) => !f.hidden).map((f) => f.id));
  });
  const remembered = exportSettings(preferencesOf(session.editor));
  const [format, setFormat] = useState<ExportFormat>(chosen ?? remembered.format);
  const preset = (SCALE_PRESETS as readonly number[]).includes(remembered.scale);
  const [scaleChoice, setScaleChoice] = useState(preset ? String(remembered.scale) : 'custom');
  const [custom, setCustom] = useState(preset ? '' : String(remembered.scale));
  const [oneImage, setOneImage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [unread, setUnread] = useState<{ message: string; urls: Unread }>();
  const work = useRef<AbortController>(undefined);

  const raster = format === 'png' || format === 'jpg';
  const scale = scaleChoice === 'custom' ? parseScale(custom) : Number(scaleChoice);
  const count = frames.filter((f) => ticked.has(f.id)).length;
  const tooMany = format === 'pdf' && count > MAX_PDF_FRAMES;
  const asOffered = (raster || format === 'svg') && count >= 2;
  const disabled = count === 0 || tooMany || (raster && scale === null);

  // Escape stops an export under way (the dialog's own Escape is off while busy).
  useEffect(() => {
    if (!busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      work.current?.abort();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy]);

  async function submit() {
    if (disabled) return;
    const ids = frames.filter((f) => ticked.has(f.id)).map((f) => f.id);
    saveExportSettings(
      preferencesOf(session.editor),
      raster && scale !== null ? { format, scale } : { format },
    );
    if (format === 'pdf') {
      close();
      openCanvasPrint(
        session,
        ids,
        ids.length === 1 ? frames.find((f) => f.id === ids[0])?.name : undefined,
      );
      return;
    }
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    setError(undefined);
    setUnread(undefined);
    try {
      const page = session.canvas.pages().find((p) => p.id === session.view.page);
      const result = await exportFrames({
        source: exportSource(session),
        frames: ids,
        format,
        scale: scale ?? 1,
        oneImage: asOffered && oneImage,
        page: { name: page?.name ?? 'Page', background: page?.background },
        signal: controller.signal,
      });
      await downloadFiles(result.files, tabName(session), page?.name ?? 'Page');
      const total =
        result.unread.pictures.length +
        result.unread.stylesheets.length +
        result.unread.fonts.length;
      const notes = result.notes.filter((note) => !note.startsWith('Exported. '));
      for (const note of notes) showToast(note, session.editor);
      if (total > 0) {
        // The dialog stays, to list what could not be read under Details (CANVAS-IO-009).
        setUnread({ message: result.notes.at(-1) ?? '', urls: result.unread });
        return;
      }
      close();
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(
        failure instanceof ExportRefused
          ? failure.message
          : failure instanceof Error
            ? failure.message
            : String(failure),
      );
    } finally {
      work.current = undefined;
      setBusy(false);
    }
  }

  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    setTicked(next);
  };

  return (
    <RibbonDialog
      title="Export"
      className={`${DIALOG} canvas-export-dialog`}
      close={close}
      submit={() => void submit()}
      action="Export"
      disabled={disabled}
      busy={busy}
    >
      <fieldset className="canvas-export-frames">
        <legend>Frames</legend>
        <div className="canvas-export-list" role="group" aria-label="Frames">
          {frames.map((frame) => (
            <label key={frame.id}>
              <input
                type="checkbox"
                checked={ticked.has(frame.id)}
                onChange={(event) => toggle(frame.id, event.target.checked)}
              />
              <span className="canvas-export-name">{frame.name}</span>
              <span className="canvas-export-size">
                {Math.round(frame.width)} × {Math.round(frame.height)}
              </span>
            </label>
          ))}
        </div>
        <div className="canvas-export-all">
          <button
            type="button"
            className="x-btn"
            onClick={() => setTicked(new Set(frames.map((f) => f.id)))}
          >
            Select All
          </button>
          <button type="button" className="x-btn" onClick={() => setTicked(new Set())}>
            Clear
          </button>
        </div>
      </fieldset>
      <div className="canvas-export-row">
        <span id="canvas-export-format">Format</span>
        <div className="canvas-segments" role="radiogroup" aria-labelledby="canvas-export-format">
          {EXPORT_FORMATS.map((f) => (
            <label key={f}>
              <input
                type="radio"
                name="canvas-export-format"
                checked={format === f}
                onChange={() => setFormat(f)}
              />
              <span>{FORMAT_LABEL[f]}</span>
            </label>
          ))}
        </div>
      </div>
      {raster ? (
        <div className="canvas-export-row">
          <span>Scale</span>
          <div className="canvas-export-scale">
            <Select
              label="Scale"
              value={scaleChoice}
              options={[
                ...SCALE_PRESETS.map((s) => ({ label: scaleLabel(s), value: String(s) })),
                { label: 'Custom', value: 'custom' },
              ]}
              onChange={setScaleChoice}
            />
            {scaleChoice === 'custom' ? (
              <input
                type="text"
                aria-label="Custom scale"
                aria-invalid={scale === null && custom !== ''}
                value={custom}
                placeholder="1.5x"
                onChange={(event) => setCustom(event.target.value)}
              />
            ) : null}
          </div>
        </div>
      ) : null}
      {asOffered ? (
        <div className="canvas-export-row">
          <span id="canvas-export-as">As</span>
          <div className="canvas-segments" role="radiogroup" aria-labelledby="canvas-export-as">
            <label>
              <input
                type="radio"
                name="canvas-export-as"
                checked={!oneImage}
                onChange={() => setOneImage(false)}
              />
              <span>Separate Files</span>
            </label>
            <label>
              <input
                type="radio"
                name="canvas-export-as"
                checked={oneImage}
                onChange={() => setOneImage(true)}
              />
              <span>One Image</span>
            </label>
          </div>
        </div>
      ) : null}
      {tooMany ? <p className="canvas-export-note">{PDF_LIMIT}</p> : null}
      {busy ? (
        <p className="canvas-export-note" role="status">
          Exporting…
        </p>
      ) : null}
      {error ? (
        <p className="ribbon-error" role="alert">
          {error}
        </p>
      ) : null}
      {unread ? (
        <div className="canvas-export-unread" role="status">
          <p>{unread.message}</p>
          <details>
            <summary>Details</summary>
            <ul>
              {[...unread.urls.pictures, ...unread.urls.stylesheets, ...unread.urls.fonts].map(
                (url) => (
                  <li key={url}>{url}</li>
                ),
              )}
            </ul>
          </details>
        </div>
      ) : null}
    </RibbonDialog>
  );
}
