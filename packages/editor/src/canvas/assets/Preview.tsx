// A component's live preview (CANVAS-COMP-034): the engine's preview sheet in a sandboxed iframe
// with no pointer input, scaled to fit its well and refitted when the sheet posts its laid-out
// size (`uo:preview-size`). What is fitted is what the cells draw (`uo:preview-box`), not the
// 720 px sheet around it: a button alone in its cell would otherwise be a speck in a card.

import type { Canvas } from '@usual-office/core/canvas';
import { memo, useEffect, useRef, useState } from 'react';

import { ASSET_REF, assetDataUrls } from '../io/frameImage.ts';

type PreviewMessage = {
  type?: unknown;
  left?: unknown;
  top?: unknown;
  width?: unknown;
  height?: unknown;
};

// Shared by every editor on the page: each listener takes only its own iframe's messages.
/** Single shared `message` listener multiplexed across all mounted ComponentPreview iframes. */
const previewListeners = new Set<
  (source: MessageEventSource | null, data: PreviewMessage) => void
>();
const onPreviewMessage = (e: MessageEvent) => {
  const data = e.data as PreviewMessage | null;
  if (!data || (data.type !== 'uo:preview-size' && data.type !== 'uo:preview-box')) return;
  for (const listener of previewListeners) listener(e.source, data);
};
function subscribePreviewMessages(
  listener: (source: MessageEventSource | null, data: PreviewMessage) => void,
): () => void {
  if (previewListeners.size === 0) addEventListener('message', onPreviewMessage);
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
    if (previewListeners.size === 0) removeEventListener('message', onPreviewMessage);
  };
}

/** The preview sheet's width, and a cell's least height (CANVAS-COMP-027). */
const SHEET = { width: 720, height: 170 };

/** The room kept around the drawn content, in sheet pixels. */
const MARGIN = 12;

/** A preview is not drawn larger than it is. */
const MAX_SCALE = 1;

type Box = { left: number; top: number; width: number; height: number };

/**
 * Posts the union of what the cells draw (each cell's children) as `uo:preview-box`, whenever the
 * sheet's layout changes and once its fonts are in.
 */
const BOX_SCRIPT = `<script data-uo-preview-box>(function () {
  function box() {
    var l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    document.querySelectorAll('[data-uo-cell] > *').forEach(function (e) {
      var x = e.getBoundingClientRect();
      if (!x.width && !x.height) return;
      l = Math.min(l, x.left); t = Math.min(t, x.top);
      r = Math.max(r, x.right); b = Math.max(b, x.bottom);
    });
    if (r > l && b > t)
      parent.postMessage({ type: 'uo:preview-box', left: l + scrollX, top: t + scrollY, width: r - l, height: b - t }, '*');
  }
  new ResizeObserver(box).observe(document.body);
  if (document.fonts) document.fonts.ready.then(box);
})();</script>`;

/** The preview sheet of a component with its assets as `data:` URLs, or undefined. */
export async function previewHtml(canvas: Canvas, component: string): Promise<string | undefined> {
  let html: string;
  try {
    html = canvas.componentPreview(component);
  } catch {
    return undefined;
  }
  const urls = await assetDataUrls(canvas, html);
  const done = html.replace(ASSET_REF, (whole, id: string) => urls[id] ?? whole);
  const end = done.lastIndexOf('</body>');
  return end < 0 ? done + BOX_SCRIPT : done.slice(0, end) + BOX_SCRIPT + done.slice(end);
}

/** Where the sheet goes in a well: what it draws, with a margin, centred and scaled to fit. */
export function fit(
  sheet: { width: number; height: number },
  drawn: Box | undefined,
  well: { width: number; height: number },
): { scale: number; left: number; top: number } {
  const area: Box = drawn
    ? {
        left: Math.max(0, drawn.left - MARGIN),
        top: Math.max(0, drawn.top - MARGIN),
        width: Math.min(sheet.width, drawn.width + 2 * MARGIN),
        height: Math.min(sheet.height, drawn.height + 2 * MARGIN),
      }
    : { left: 0, top: 0, ...sheet };
  const scale = Math.min(well.width / area.width, well.height / area.height, MAX_SCALE);
  return {
    scale,
    left: (well.width - area.width * scale) / 2 - area.left * scale,
    top: (well.height - area.height * scale) / 2 - area.top * scale,
  };
}

/** The nearest ancestor that scrolls (null: the viewport). */
function scroller(node: Element): Element | null {
  for (let at = node.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return null;
}

export const ComponentPreview = memo(function ComponentPreview({
  canvas,
  component,
  keyed,
  well,
}: {
  canvas: Canvas;
  component: string;
  /** Changes when the picture may have: the component's revision and the token values. */
  keyed: string;
  well: { width: number; height: number };
}) {
  const [html, setHtml] = useState<string>();
  const [size, setSize] = useState(SHEET);
  const [drawn, setDrawn] = useState<Box>();
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const wellRef = useRef<HTMLSpanElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (visible) return;
    const node = wellRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      // The panel's scroll area, so previews just below what shows draw before they scroll in.
      { root: scroller(node), rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void previewHtml(canvas, component).then((h) => alive && setHtml(h));
    return () => {
      alive = false;
    };
  }, [visible, canvas, component, keyed]);

  useEffect(() => {
    if (html === undefined) return;
    return subscribePreviewMessages((source, data) => {
      if (source !== frame.current?.contentWindow) return;
      const width = Number(data.width);
      const height = Number(data.height);
      if (!(width > 0 && height > 0)) return;
      if (data.type === 'uo:preview-size') setSize({ width, height });
      if (data.type === 'uo:preview-box') {
        const left = Number(data.left);
        const top = Number(data.top);
        if (Number.isFinite(left) && Number.isFinite(top)) setDrawn({ left, top, width, height });
      }
    });
  }, [html]);

  if (html === undefined)
    return <span ref={wellRef} className="as-well" data-empty="" aria-hidden="true" />;
  const { scale, left, top } = fit(size, drawn, well);
  return (
    <span ref={wellRef} className="as-well" aria-hidden="true">
      <iframe
        ref={frame}
        title=""
        tabIndex={-1}
        sandbox="allow-scripts"
        srcDoc={html}
        style={{
          width: size.width,
          height: size.height,
          transform: `translate(${left}px, ${top}px) scale(${scale})`,
        }}
      />
    </span>
  );
});
