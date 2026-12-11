// The docked sidebars (CANVAS-STAGE-001): at the left the Pages list over the Layers, Assets
// and Tokens tabs, split by a splitter; at the right Design, Prototype and HTML (Comments in
// Comment mode). Both resize by their inner edge; widths and the split are kept per browser.
import { memo, useRef, type ReactNode } from 'react';

import { useAssetsWaiting } from '../assets/library.ts';
import { useCanvasPage } from '../mirror.ts';
import { useCanvasView, type CanvasSession } from '../session.ts';
import { Slot } from '../slots.tsx';
import { stageOf } from '../stage/controller.ts';
import { ColorField, Section, Tabs } from '../ui/index.ts';
import { FrameDesign, PageFrameDesign } from './FrameDesign.tsx';
import { LayersList } from './LayersList.tsx';
import { PagesList } from './PagesList.tsx';
import {
  LEFT_MAX,
  LEFT_MIN,
  PAGES_MIN,
  RIGHT_MAX,
  RIGHT_MIN,
  TABS_MIN,
  setCanvasPrefs,
  setSessionView,
  useCanvasPrefs,
  useSessionView,
} from './prefs.ts';

/**
 * A drag on a sidebar's edge: updates a CSS custom property directly during drag (zero React
 * re-renders or localStorage writes per pixel) and persists once on `pointerup`.
 */
function resizeBy(
  e: React.PointerEvent,
  start: number,
  sign: 1 | -1,
  min: number,
  max: number,
  preview: (value: number) => void,
  commit: (value: number) => void,
) {
  e.preventDefault();
  const x = e.clientX;
  let current = start;
  const move = (m: PointerEvent) => {
    current = Math.round(Math.min(max, Math.max(min, start + sign * (m.clientX - x))));
    preview(current);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    commit(current);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

export const LeftSidebar = memo(function LeftSidebar({
  session,
  onFrameMenu,
}: {
  session: CanvasSession;
  onFrameMenu: (e: React.MouseEvent, frame: string) => void;
}) {
  const prefs = useCanvasPrefs();
  const { leftTab } = useSessionView();
  const assetsWaiting = useAssetsWaiting(session);
  const aside = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const clampSplit = (value: number) => {
    const total = body.current?.clientHeight ?? 600;
    return Math.round(Math.max(PAGES_MIN, Math.min(total - TABS_MIN, value)));
  };
  const split = (value: number) => {
    setCanvasPrefs({ pagesHeight: clampSplit(value) });
  };
  return (
    <aside
      ref={aside}
      className="cv-left"
      aria-label="Pages and Layers"
      style={{ width: `var(--cv-left-w, ${prefs.leftWidth}px)` }}
    >
      <div ref={body} className="cv-left-body">
        {session.page ? null : (
          <div
            className="cv-left-pages"
            style={{ height: `var(--cv-pages-h, ${prefs.pagesHeight}px)` }}
          >
            <PagesList session={session} />
          </div>
        )}
        <div
          hidden={session.page}
          className="cv-splitter"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize Pages"
          aria-valuenow={prefs.pagesHeight}
          aria-valuemin={PAGES_MIN}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            split(prefs.pagesHeight + (e.key === 'ArrowDown' ? 10 : -10));
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            const y = e.clientY;
            const start = prefs.pagesHeight;
            let current = start;
            const move = (m: PointerEvent) => {
              current = clampSplit(start + m.clientY - y);
              aside.current?.style.setProperty('--cv-pages-h', `${current}px`);
            };
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
              window.removeEventListener('pointercancel', up);
              aside.current?.style.removeProperty('--cv-pages-h');
              setCanvasPrefs({ pagesHeight: current });
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
          }}
        />
        <div className="cv-left-tabs">
          <Tabs
            label="Left sidebar"
            tabs={[
              { id: 'layers', label: 'Layers' },
              { id: 'assets', label: 'Assets', dot: assetsWaiting },
              { id: 'tokens', label: 'Tokens' },
            ]}
            chosen={leftTab}
            choose={(id) => setSessionView(session, { leftTab: id })}
          />
          <div
            className="cv-pane"
            role="tabpanel"
            aria-label={
              leftTab === 'layers' ? 'Layers' : leftTab === 'assets' ? 'Assets' : 'Tokens'
            }
          >
            {leftTab === 'layers' ? (
              <LayersList session={session} onContextMenu={onFrameMenu} />
            ) : (
              <Slot name={leftTab === 'assets' ? 'left.assets' : 'left.tokens'} session={session} />
            )}
          </div>
        </div>
      </div>
      <div
        className="cv-edge cv-edge-right"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Pages and Layers"
        onPointerDown={(e) =>
          resizeBy(
            e,
            prefs.leftWidth,
            1,
            LEFT_MIN,
            LEFT_MAX,
            (w) => aside.current?.style.setProperty('--cv-left-w', `${w}px`),
            (leftWidth) => {
              aside.current?.style.removeProperty('--cv-left-w');
              setCanvasPrefs({ leftWidth });
            },
          )
        }
      />
    </aside>
  );
});

/** Backgrounds hidden with the eye, per session and page, to show again. */
const hiddenBackgrounds = new WeakMap<CanvasSession, Map<string, string>>();

/**
 * With nothing selected, the Design pane shows the page's Background (CANVAS-STAGE-027) as
 * Figma's Page row: a swatch, the hex and an eye. A page background is opaque `#rrggbb`
 * (CANVAS-MODEL-005), so there is no opacity. More Colors… shows its colour on the stage while
 * it is picked; Cancel puts the page's back.
 * spec: the eye sets no colour, and shows the hidden colour again while the session lasts.
 */
function PageDesign({ session }: { session: CanvasSession }) {
  const pageId = useCanvasView(session, (v) => v.page);
  const viewing = useCanvasView(session, (v) => v.mode === 'viewing');
  const page = useCanvasPage(session, pageId);
  const hidden = hiddenBackgrounds.get(session)?.get(pageId);
  const background = page?.background;
  const pick = (color: string | null) => {
    hiddenBackgrounds.get(session)?.delete(pageId);
    session.apply({ type: 'setPageBackground', page: pageId, color: color ?? undefined });
  };
  return (
    <Section title="Page">
      <ColorField
        title="Background"
        color={background ?? hidden}
        visible={background !== undefined || hidden === undefined}
        disabled={viewing}
        onPick={pick}
        onPreview={(color) => stageOf(session).setOverlay({ background: color })}
        onVisible={
          background || hidden
            ? (show) => {
                if (show && hidden) pick(hidden);
                else if (!show && background) {
                  const map = hiddenBackgrounds.get(session) ?? new Map<string, string>();
                  map.set(pageId, background);
                  hiddenBackgrounds.set(session, map);
                  session.apply({ type: 'setPageBackground', page: pageId, color: undefined });
                }
              }
            : undefined
        }
      />
    </Section>
  );
}

export const RightSidebar = memo(function RightSidebar({
  session,
  overlay,
}: {
  session: CanvasSession;
  overlay?: ReactNode;
}) {
  const prefs = useCanvasPrefs();
  const aside = useRef<HTMLElement>(null);
  const mode = useCanvasView(session, (v) => v.mode);
  const hasPicked = useCanvasView(session, (v) => v.picked !== null);
  const hasSelection = useCanvasView(session, (v) => v.selection.length > 0);
  const { rightTab } = useSessionView();
  const commenting = mode === 'comment';
  const tab = commenting
    ? 'comments'
    : mode === 'prototype' && !session.page
      ? 'prototype'
      : rightTab === 'prototype'
        ? 'design'
        : rightTab;
  return (
    <aside
      ref={aside}
      className="cv-right"
      aria-label="Right sidebar"
      style={{ width: `var(--cv-right-w, ${prefs.rightWidth}px)` }}
    >
      <div
        className="cv-edge cv-edge-left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Right Sidebar"
        onPointerDown={(e) =>
          resizeBy(
            e,
            prefs.rightWidth,
            -1,
            RIGHT_MIN,
            RIGHT_MAX,
            (w) => aside.current?.style.setProperty('--cv-right-w', `${w}px`),
            (rightWidth) => {
              aside.current?.style.removeProperty('--cv-right-w');
              setCanvasPrefs({ rightWidth });
            },
          )
        }
      />
      {commenting ? (
        <Tabs
          label="Right sidebar"
          tabs={[{ id: 'comments', label: 'Comments' }]}
          chosen="comments"
          choose={() => undefined}
        />
      ) : (
        <Tabs
          label="Right sidebar"
          tabs={
            session.page
              ? [
                  { id: 'design', label: 'Design' },
                  { id: 'html', label: 'HTML' },
                ]
              : [
                  { id: 'design', label: 'Design' },
                  { id: 'prototype', label: 'Prototype' },
                  { id: 'html', label: 'HTML' },
                ]
          }
          chosen={tab as 'design' | 'prototype' | 'html'}
          choose={(id) => {
            setSessionView(session, { rightTab: id });
            // Prototype is a mode (CANVAS-PROTO-020); Design and HTML return to Editing.
            if (mode !== 'viewing') session.setMode(id === 'prototype' ? 'prototype' : 'editing');
          }}
        />
      )}
      <div
        className="cv-pane"
        role="tabpanel"
        aria-label={
          tab === 'design'
            ? 'Design'
            : tab === 'prototype'
              ? 'Prototype'
              : tab === 'html'
                ? 'HTML'
                : 'Comments'
        }
      >
        {tab === 'comments' ? (
          <Slot name="right.comments" session={session} />
        ) : tab === 'prototype' ? (
          <Slot name="right.prototype" session={session} />
        ) : tab === 'html' ? (
          <Slot name="right.html" session={session} />
        ) : hasPicked ? (
          <Slot name="right.design" session={session} />
        ) : session.page ? (
          <PageFrameDesign session={session} />
        ) : hasSelection ? (
          <FrameDesign session={session} />
        ) : (
          <PageDesign session={session} />
        )}
      </div>
      {overlay}
    </aside>
  );
});
