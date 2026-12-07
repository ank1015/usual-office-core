// Linked elements' marks over the stage (CANVAS-LINK-010): a small link mark at each linked
// element's top-right corner, a warning mark when its link has an error, the error in words on
// hover. Drawn in the stage's px; the same size at every zoom.

import { memo, useEffect, useState } from 'react';

import type { LinkView } from '@usual-office/core/canvas';

import { frameHost } from '../frames/host.ts';
import { usePageFrames, usePageLinks } from '../mirror.ts';
import { useCanvasCamera, useCanvasView, type CanvasSession, type CanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { toScreen } from '../stage/camera.ts';
import { errorText } from './logic.ts';
import './links.css';

type Rect = { x: number; y: number; width: number; height: number };

const selectPage = (v: CanvasView) => v.page;
const selectMode = (v: CanvasView) => v.mode;
const selectGen = (v: CanvasView) => v.generation;

export const LinkMarks = memo(function LinkMarks({ session }: SlotProps) {
  const page = useCanvasView(session, selectPage);
  const mode = useCanvasView(session, selectMode);
  const links = usePageLinks(session, page);
  if (mode === 'prototype' || links.length === 0) return null;
  return <ActiveLinkMarks session={session} page={page} links={links} />;
});

function ActiveLinkMarks({
  session,
  page,
  links,
}: {
  session: CanvasSession;
  page: string;
  links: readonly LinkView[];
}) {
  const camera = useCanvasCamera(session);
  const revision = useCanvasView(session, selectGen);
  const pageFrames = usePageFrames(session, page);
  const [rects, setRects] = useState<Map<string, Rect>>(new Map());
  const wanted = links
    .flatMap((l) => l.uses.map((u) => `${u.frame}:${u.element}`))
    .toSorted()
    .join(',');

  useEffect(() => {
    let alive = true;
    // `revision` asks for the places again.
    if (revision < 0 || wanted === '') return;
    const host = frameHost(session);
    const mounted = new Set(host.mounted());
    const byFrame = new Map<string, string[]>();
    for (const pair of wanted.split(',')) {
      const [frame = '', element = ''] = pair.split(':');
      if (mounted.has(frame)) byFrame.set(frame, [...(byFrame.get(frame) ?? []), element]);
    }
    void Promise.all(
      [...byFrame].map(async ([frame, elements]) => {
        const located = await host.bus(frame).request('uo:locate', { elements });
        return (located ?? []).flatMap((l) =>
          l.rect ? [[`${frame}:${l.id}`, l.rect] as const] : [],
        );
      }),
    ).then(
      (lists) => alive && setRects(new Map<string, Rect>(lists.flat())),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, wanted, revision]);

  const frames = new Map(pageFrames.map((f) => [f.id, f]));
  return (
    <div className="lk-marks">
      {links.flatMap((link) =>
        link.uses.map((use) => {
          const rect = rects.get(`${use.frame}:${use.element}`);
          const frame = frames.get(use.frame);
          if (!rect || !frame || frame.hidden) return null;
          const at = toScreen(camera, { x: frame.x + rect.x + rect.width, y: frame.y + rect.y });
          const error = errorText(link.error, link.shown, link.cached);
          return (
            <span
              key={`${link.id}:${use.frame}:${use.element}`}
              className="lk-mark"
              data-error={error ? '' : undefined}
              role="img"
              aria-label={error ? `Link error: ${error}` : `Linked to ${link.shown}`}
              title={error ?? link.shown}
              style={{ left: at.x - 8, top: at.y - 8 }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                {error ? (
                  <path d="M8 3v6M8 12h.01" />
                ) : (
                  <path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" />
                )}
              </svg>
            </span>
          );
        }),
      )}
    </div>
  );
}
