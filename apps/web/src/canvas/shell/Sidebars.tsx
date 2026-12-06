// The docked sidebars (CANVAS-STAGE-001): at the left the Pages list over the Layers, Assets
// and Tokens tabs, split by a splitter; at the right Design, Prototype and HTML (Comments in
// Comment mode). Both resize by their inner edge; widths and the split are kept per browser.
import { useRef, type ReactNode } from 'react';

import { colorEntries } from '../../editor/ribbon/home/colors.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { useCanvasSession, type CanvasSession } from '../session.ts';
import { Slot } from '../slots.tsx';
import { FrameDesign } from './FrameDesign.tsx';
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

/** A drag on a sidebar's edge: the width follows the pointer within its limits. */
function resizeBy(
  e: React.PointerEvent,
  start: number,
  sign: 1 | -1,
  min: number,
  max: number,
  set: (value: number) => void,
) {
  e.preventDefault();
  const x = e.clientX;
  const move = (m: PointerEvent) =>
    set(Math.round(Math.min(max, Math.max(min, start + sign * (m.clientX - x)))));
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function Tabs<T extends string>({
  label,
  tabs,
  chosen,
  choose,
}: {
  label: string;
  tabs: readonly { id: T; label: string }[];
  chosen: T;
  choose: (id: T) => void;
}) {
  return (
    <div className="cv-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          className="cv-tab"
          aria-selected={t.id === chosen}
          tabIndex={t.id === chosen ? 0 : -1}
          onClick={() => choose(t.id)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = tabs[(i + step + tabs.length) % tabs.length];
            if (next) {
              choose(next.id);
              (
                e.currentTarget.parentElement?.children[tabs.indexOf(next)] as
                  HTMLElement | undefined
              )?.focus();
            }
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function LeftSidebar({
  session,
  onFrameMenu,
}: {
  session: CanvasSession;
  onFrameMenu: (e: React.MouseEvent, frame: string) => void;
}) {
  const prefs = useCanvasPrefs();
  const { leftTab } = useSessionView();
  const body = useRef<HTMLDivElement>(null);
  const split = (value: number) => {
    const total = body.current?.clientHeight ?? 600;
    setCanvasPrefs({
      pagesHeight: Math.round(Math.max(PAGES_MIN, Math.min(total - TABS_MIN, value))),
    });
  };
  return (
    <aside className="cv-left" aria-label="Pages and Layers" style={{ width: prefs.leftWidth }}>
      <div ref={body} className="cv-left-body">
        <div className="cv-left-pages" style={{ height: prefs.pagesHeight }}>
          <PagesList session={session} />
        </div>
        <div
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
            const y = e.clientY,
              start = prefs.pagesHeight;
            const move = (m: PointerEvent) => split(start + m.clientY - y);
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
          }}
        />
        <div className="cv-left-tabs">
          <Tabs
            label="Left sidebar"
            tabs={[
              { id: 'layers', label: 'Layers' },
              { id: 'assets', label: 'Assets' },
              { id: 'tokens', label: 'Tokens' },
            ]}
            chosen={leftTab}
            choose={(id) => setSessionView({ leftTab: id })}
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
          resizeBy(e, prefs.leftWidth, 1, LEFT_MIN, LEFT_MAX, (leftWidth) =>
            setCanvasPrefs({ leftWidth }),
          )
        }
      />
    </aside>
  );
}

/** With nothing selected, the Design pane shows the page's Background (CANVAS-STAGE-027). */
function PageDesign({ session }: { session: CanvasSession }) {
  const view = useCanvasSession(session);
  const page = session.canvas.pages().find((p) => p.id === view.page);
  const dropdown = useDropdown();
  const pick = (color: string | null) =>
    session.apply({ type: 'setPageBackground', page: view.page, color: color ?? undefined });
  return (
    <div className="cv-design-page">
      <div className="cv-pane-heading">
        <span>Page</span>
      </div>
      <div className="cv-field-row">
        <span id="cv-background-label">Background</span>
        <button
          type="button"
          className="cv-swatch-button"
          aria-labelledby="cv-background-label"
          aria-haspopup="menu"
          aria-expanded={dropdown.open}
          disabled={session.viewing}
          onClick={(e) => dropdown.toggle(e.currentTarget)}
        >
          <span
            className="cv-swatch"
            data-none={page?.background ? undefined : ''}
            style={{ background: page?.background ?? undefined }}
          />
          <span>{page?.background ?? 'No Color'}</span>
        </button>
        <Dropdown state={dropdown} label="Background">
          {() => (
            <MenuEntries
              entries={colorEntries({ value: page?.background, none: 'No Color', onPick: pick })}
            />
          )}
        </Dropdown>
      </div>
    </div>
  );
}

export function RightSidebar({
  session,
  overlay,
}: {
  session: CanvasSession;
  overlay?: ReactNode;
}) {
  const prefs = useCanvasPrefs();
  const view = useCanvasSession(session);
  const { rightTab } = useSessionView();
  const commenting = view.mode === 'comment';
  const tab = commenting
    ? 'comments'
    : view.mode === 'prototype'
      ? 'prototype'
      : rightTab === 'prototype'
        ? 'design'
        : rightTab;
  return (
    <aside className="cv-right" aria-label="Right sidebar" style={{ width: prefs.rightWidth }}>
      <div
        className="cv-edge cv-edge-left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Right Sidebar"
        onPointerDown={(e) =>
          resizeBy(e, prefs.rightWidth, -1, RIGHT_MIN, RIGHT_MAX, (rightWidth) =>
            setCanvasPrefs({ rightWidth }),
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
          tabs={[
            { id: 'design', label: 'Design' },
            { id: 'prototype', label: 'Prototype' },
            { id: 'html', label: 'HTML' },
          ]}
          chosen={tab as 'design' | 'prototype' | 'html'}
          choose={(id) => {
            setSessionView({ rightTab: id });
            // Prototype is a mode (CANVAS-PROTO-020); Design and HTML return to Editing.
            if (view.mode !== 'viewing')
              session.setMode(id === 'prototype' ? 'prototype' : 'editing');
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
        ) : view.picked !== null ? (
          <Slot name="right.design" session={session} />
        ) : view.selection.length > 0 ? (
          <FrameDesign session={session} />
        ) : (
          <PageDesign session={session} />
        )}
      </div>
      {overlay}
    </aside>
  );
}
