// A range-bound HTML/JS component over the cells, running in a sandboxed iframe
// (`sandbox="allow-scripts"`, no `allow-same-origin`) with a strict offline CSP and a private
// MessageChannel bridge to the workbook, by which it reads and changes cells by their address
// (decision 0026). Off-screen components hibernate to their fallback.

import { type Component, type DataRange, type Workbook } from '@usual-office/core';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import { OBJECT_UI } from '../ribbon/insert/DrawingFrame.tsx';
import type { Point } from '../ribbon/insert/geometry.ts';
import { selectComponent, useObjects } from '../ribbon/insert/objectStore.ts';
import {
  buildClearRangeOp,
  buildSetCellOp,
  buildSetCellsOps,
  buildSrcDoc,
  type BridgeRequest,
  type ComponentMeta,
  createRateLimiter,
  dataUrlForImage,
  type HostMessage,
  readCellByAddress,
  readDataRange,
  resolveRangeAddress,
} from './bridge.ts';
import { openComponentPane } from './ComponentPane.tsx';
import { setComponentError, useComponentError } from './componentStore.ts';
import './component.css';

/** Pixels beyond the visible viewport before a component hibernates to its fallback. */
const HIBERNATE_MARGIN = 400;

function isNearViewport(
  left: number,
  top: number,
  width: number,
  height: number,
  viewport: { left: number; top: number; width: number; height: number },
): boolean {
  if (viewport.width <= 0 || viewport.height <= 0) return true;
  return (
    left + width >= viewport.left - HIBERNATE_MARGIN &&
    left <= viewport.left + viewport.width + HIBERNATE_MARGIN &&
    top + height >= viewport.top - HIBERNATE_MARGIN &&
    top <= viewport.top + viewport.height + HIBERNATE_MARGIN
  );
}

/** A digest of the cells the component read, to tell when what it shows changed. */
function digestOf(wb: Workbook, watchedMap: Map<string, DataRange>): string {
  const watched: Record<string, unknown> = {};
  for (const [key, data] of watchedMap) {
    try {
      watched[key] = readDataRange(wb, data);
    } catch {
      watched[key] = null;
    }
  }
  return JSON.stringify(watched);
}

export function ComponentFrame({
  component,
  rows,
  cols,
  origin,
  viewportRect,
}: {
  component: Component;
  rows: GridAxis;
  cols: GridAxis;
  origin: Point;
  viewportRect: { left: number; top: number; width: number; height: number };
}) {
  const editor = useEditor();
  const { sheet, workbook, version } = editor;
  const { component: selectedId } = useObjects();
  const selected = selectedId === component.id;
  const runtimeError = useComponentError(component.id);

  const range = component.placement.range;
  const x = cols.offset(range.startCol);
  const y = rows.offset(range.startRow);
  const width = cols.offset(range.endCol + 1) - x;
  const height = rows.offset(range.endRow + 1) - y;
  const left = origin.x + x;
  const top = origin.y + y;

  const active = width > 0 && height > 0 && isNearViewport(left, top, width, height, viewportRect);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const portRef = useRef<MessagePort | null>(null);
  const watchedRef = useRef<Map<string, DataRange>>(new Map());
  const lastDigestRef = useRef<string | undefined>(undefined);
  const rateLimitRef = useRef(createRateLimiter(20, 1000));

  const meta = useMemo<ComponentMeta>(
    () => ({
      id: component.id,
      title: component.title,
      sheet,
      range,
      width,
      height,
    }),
    [component.id, component.title, sheet, range, width, height],
  );

  // Keep latest values in refs inside an effect so the MessagePort listener always reads fresh state.
  const latestRef = useRef({ editor, component, meta });
  useEffect(() => {
    latestRef.current = { editor, component, meta };
  }, [editor, component, meta]);

  // Rebuild srcDoc only when the component's identity, title, or HTML changes — resizing cells or
  // editing sheet data updates the running component live over the MessagePort without reloading.
  const srcDoc = useMemo(
    () => buildSrcDoc({ id: component.id, title: component.title, html: component.html }),
    [component.id, component.html, component.title],
  );

  const postToIframe = useCallback((message: HostMessage) => {
    portRef.current?.postMessage(message);
  }, []);

  // Say the workbook changed whenever the cells the component read changed.
  useEffect(() => {
    if (!active || portRef.current === null) return;
    const digest = digestOf(workbook, watchedRef.current);
    if (digest === lastDigestRef.current) return;
    lastDigestRef.current = digest;
    postToIframe({ kind: 'change', version });
  }, [active, version, workbook, postToIframe]);

  // Push updated geometry/meta when columns/rows resize or component moves.
  useEffect(() => {
    if (!active || portRef.current === null) return;
    postToIframe({ kind: 'meta', meta });
  }, [active, meta, postToIframe]);

  // Clean up port when unmounted or hibernated.
  useEffect(() => {
    if (!active) {
      portRef.current?.close();
      portRef.current = null;
      lastDigestRef.current = undefined;
    }
    return () => {
      portRef.current?.close();
      portRef.current = null;
      lastDigestRef.current = undefined;
    };
  }, [active]);

  const handleLoad = useCallback(() => {
    const frame = iframeRef.current;
    if (frame?.contentWindow == null) return;

    portRef.current?.close();
    watchedRef.current.clear();
    lastDigestRef.current = undefined;
    setComponentError(latestRef.current.component.id, undefined);

    const channel = new MessageChannel();
    const port = channel.port1;
    portRef.current = port;

    port.addEventListener('message', (event: MessageEvent<BridgeRequest>) => {
      const msg = event.data;
      if (typeof msg !== 'object' || msg === null) return;

      const { editor: ed, component: comp } = latestRef.current;
      if (msg.kind === 'blur') {
        ed.focusGrid();
        return;
      }
      if (msg.kind === 'error') {
        setComponentError(comp.id, msg.message);
        return;
      }

      const replyOk = (value: unknown) => {
        port.postMessage({ kind: 'response', id: msg.id, ok: true, value } satisfies HostMessage);
      };
      const replyErr = (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        port.postMessage({
          kind: 'response',
          id: msg.id,
          ok: false,
          error: message,
        } satisfies HostMessage);
      };

      try {
        const host = { workbook: ed.workbook, sheet: ed.sheet, sheets: ed.sheets };

        switch (msg.method) {
          case 'getCell': {
            const { snapshot, source } = readCellByAddress(host, msg.address);
            watchedRef.current.set(
              `${source.sheet}:${source.range.startRow}:${source.range.startCol}`,
              source,
            );
            replyOk(snapshot);
            return;
          }
          case 'getRange': {
            const source = resolveRangeAddress(host, msg.address);
            const data = readDataRange(ed.workbook, source);
            watchedRef.current.set(
              `${source.sheet}:${source.range.startRow}:${source.range.startCol}:${source.range.endRow}:${source.range.endCol}`,
              source,
            );
            replyOk(data);
            return;
          }
          case 'setCell': {
            if (!rateLimitRef.current()) {
              throw new Error('Write rate limit exceeded');
            }
            const op = buildSetCellOp(host, msg.address, msg.input);
            replyOk(ed.apply(op));
            return;
          }
          case 'setCells': {
            if (!rateLimitRef.current()) {
              throw new Error('Write rate limit exceeded');
            }
            const ops = buildSetCellsOps(host, msg.edits);
            replyOk(ops.length === 0 ? true : ed.apply(ops));
            return;
          }
          case 'clearRange': {
            if (!rateLimitRef.current()) {
              throw new Error('Write rate limit exceeded');
            }
            const op = buildClearRangeOp(host, msg.address);
            replyOk(ed.apply(op));
            return;
          }
        }
      } catch (err) {
        replyErr(err);
      }
    });
    port.start();

    frame.contentWindow.postMessage({ type: 'usual:init' }, '*', [channel.port2]);

    const { editor: ed, meta: currentMeta } = latestRef.current;
    port.postMessage({ kind: 'meta', meta: currentMeta } satisfies HostMessage);
    lastDigestRef.current = digestOf(ed.workbook, watchedRef.current);
    port.postMessage({ kind: 'change', version: ed.version } satisfies HostMessage);
  }, []);

  if (width <= 0 || height <= 0) return null;

  const fallbackImage = component.fallback?.image;
  const fallbackText = component.fallback?.altText || component.title;

  return (
    <section
      className={`sheet-component${selected ? ' selected' : ''}${runtimeError !== undefined ? ' has-error' : ''}`}
      aria-label={component.title}
      {...{ [OBJECT_UI]: '' }}
      style={{ left, top, width, height }}
      onPointerDown={(e) => {
        e.stopPropagation();
        selectComponent(component.id);
      }}
    >
      <div
        className="sheet-component-chrome"
        role="toolbar"
        aria-label={`${component.title} actions`}
      >
        <span className="sheet-component-label">{component.title}</span>
        {runtimeError !== undefined ? (
          <span
            className="sheet-component-error-dot"
            title={runtimeError}
            aria-label="Component error"
          >
            !
          </span>
        ) : null}
        <button
          type="button"
          className="sheet-component-action"
          aria-label={`Edit ${component.title}`}
          onClick={(e) => {
            e.stopPropagation();
            selectComponent(component.id);
            openComponentPane(component.id);
          }}
        >
          Edit
        </button>
        <button
          type="button"
          className="sheet-component-action danger"
          aria-label={`Delete ${component.title}`}
          onClick={(e) => {
            e.stopPropagation();
            setComponentError(component.id, undefined);
            editor.apply({ type: 'removeComponent', sheet, id: component.id });
          }}
        >
          Delete
        </button>
      </div>
      {active ? (
        <iframe
          key={srcDoc}
          ref={iframeRef}
          className="sheet-component-frame"
          title={component.title}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          onLoad={handleLoad}
        />
      ) : fallbackImage !== undefined ? (
        <img
          className="sheet-component-fallback-img"
          src={dataUrlForImage(fallbackImage)}
          alt={fallbackText}
          draggable={false}
        />
      ) : (
        <div className="sheet-component-fallback-text">{fallbackText}</div>
      )}
    </section>
  );
}
