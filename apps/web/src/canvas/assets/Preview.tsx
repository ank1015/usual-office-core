// A component's live preview (CANVAS-COMP-034): the engine's preview sheet in a sandboxed iframe
// with no pointer input, scaled to fit its well and refitted when the sheet posts its laid-out
// size (`uo:preview-size`). What is fitted is what the cells draw (`uo:preview-box`), not the
// 720 px sheet around it: a button alone in its cell would otherwise be a speck in a card.

import type { Canvas } from '@usual-office/core/canvas';
import { useEffect, useRef, useState } from 'react';

import { ASSET_REF, assetDataUrls } from '../io/frameImage.ts';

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

export function ComponentPreview({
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
  const frame = useRef<HTMLIFrameElement>(null);

  // `keyed` asks for a new sheet.
  const [asked, setAsked] = useState('');
  const want = `${component}\n${keyed}`;
  if (asked !== want) setAsked(want);
  useEffect(() => {
    let alive = true;
    void previewHtml(canvas, asked.slice(0, asked.indexOf('\n'))).then((h) => alive && setHtml(h));
    return () => {
      alive = false;
    };
  }, [canvas, asked]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const data = e.data as {
        type?: unknown;
        left?: unknown;
        top?: unknown;
        width?: unknown;
        height?: unknown;
      } | null;
      const width = Number(data?.width);
      const height = Number(data?.height);
      if (!(width > 0 && height > 0)) return;
      if (data?.type === 'uo:preview-size') setSize({ width, height });
      if (data?.type === 'uo:preview-box') {
        const left = Number(data.left);
        const top = Number(data.top);
        if (Number.isFinite(left) && Number.isFinite(top)) setDrawn({ left, top, width, height });
      }
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, []);

  if (html === undefined) return <span className="as-well" data-empty="" aria-hidden="true" />;
  const { scale, left, top } = fit(size, drawn, well);
  return (
    <span className="as-well" aria-hidden="true">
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
}
