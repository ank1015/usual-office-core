// A canvas as it prints (`CanvasView`, from `@usual-office/editor/canvas`): a page's visible
// frames in reading order, each the render form PDF and Print put on a page of its own
// (`canvas/io/printedFrames.tsx`), in a sandboxed iframe that runs the frame but edits nothing.

import { load } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import { canvasKind, readCanvasAssets, readFile } from '@usual-office/session/indexeddb';

import '../canvas/io/io.css';
import { FramePage, framePages, framesOf, type PrintPage } from '../canvas/io/printedFrames.tsx';
import { useStored, useZoom, type ViewProps, ViewStatus } from './ViewRoot.tsx';

export type CanvasViewProps = ViewProps & {
  /** The canvas page shown: its number, from 1, or its ID. None: the first. */
  page?: number | string | undefined;
  /** One frame of it alone, by ID. None: every visible frame of the page. */
  frame?: string | undefined;
};

async function readFrames(
  tab: string,
  page: number | string | undefined,
  frame: string | undefined,
): Promise<PrintPage[] | undefined> {
  const [record] = await Promise.all([readFile(tab), load({ engines: ['canvas'] })]);
  if (!record) throw new Error('There is no such tab.');
  if (!canvasKind(record.kind)) throw new Error('The tab is not a canvas.');
  using canvas = Canvas.fromJson(record.content, await readCanvasAssets(record));
  const pages = canvas.pages();
  const shown =
    typeof page === 'string'
      ? pages.find((p) => p.id === page)
      : pages[page === undefined ? 0 : page - 1];
  if (!shown) return [];
  const frames = framesOf(canvas, shown.id);
  const wanted = frame === undefined ? frames : frames.filter((f) => f === frame);
  const made = await framePages({ canvas, live: () => Promise.resolve(null) }, wanted);
  return made.pages;
}

/** The canvas page's frames. */
export function CanvasViewPages({ book, tab, page, frame, scale, width }: CanvasViewProps) {
  const {
    value: pages,
    done,
    error,
  } = useStored(book, JSON.stringify([tab, page, frame]), () => readFrames(tab, page, frame));
  const zoom = useZoom(Math.max(0, ...(pages ?? []).map((p) => p.page.width)), { scale, width });
  if (!pages?.length) return <ViewStatus done={done} error={error} empty="There are no frames." />;
  return (
    <div className="uo-view-pages">
      {pages.map((shown) => (
        <div
          key={shown.id}
          className="uo-view-page"
          role="group"
          aria-label={shown.name}
          style={{ width: shown.page.width * zoom, height: shown.page.height * zoom }}
        >
          <FramePage page={shown} style={{ zoom }} />
        </div>
      ))}
    </div>
  );
}
