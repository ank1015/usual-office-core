// A component's live preview (CANVAS-COMP-034): the engine's preview sheet in a sandboxed iframe
// with no pointer input, scaled to fit its well and refitted when the sheet posts its laid-out
// size (`uo:preview-size`).

import type { Canvas } from '@usual-office/core/canvas';
import { useEffect, useRef, useState } from 'react';

import { ASSET_REF, assetDataUrls } from '../io/frameImage.ts';

/** The preview sheet's width, and a cell's least height (CANVAS-COMP-027). */
const SHEET = { width: 720, height: 170 };

/** The preview sheet of a component with its assets as `data:` URLs, or undefined. */
export async function previewHtml(canvas: Canvas, component: string): Promise<string | undefined> {
  let html: string;
  try {
    html = canvas.componentPreview(component);
  } catch {
    return undefined;
  }
  const urls = await assetDataUrls(canvas, html);
  return html.replace(ASSET_REF, (whole, id: string) => urls[id] ?? whole);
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
      const data = e.data as { type?: unknown; width?: unknown; height?: unknown } | null;
      if (data?.type !== 'uo:preview-size') return;
      const width = Number(data.width);
      const height = Number(data.height);
      if (width > 0 && height > 0) setSize({ width, height });
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, []);

  if (html === undefined) return <span className="as-well" data-empty="" aria-hidden="true" />;
  const scale = Math.min(well.width / size.width, well.height / size.height);
  const left = (well.width - size.width * scale) / 2;
  const top = (well.height - size.height * scale) / 2;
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
