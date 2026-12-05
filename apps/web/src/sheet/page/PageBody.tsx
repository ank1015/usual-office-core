// A page's tab: the page, as wide as the device it is viewed as, and its code beside it when
// open; at full screen, the page alone over the whole window, with ✕ to come back. A page with
// nothing in it says so, with its code a click away.

import type { Page, Workbook } from '@usual-office/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { TaskPaneHost } from '../ribbon/hosts.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { AllowedSitesDialog } from './allowedSites.tsx';
import { CodePane } from './CodePane.tsx';
import { DataPane } from './DataPane.tsx';
import { useDataPane } from './pageData.ts';
import { PageFrame } from './PageFrame.tsx';
import { DEVICE_WIDTHS, setPageView, usePageView } from './pageView.ts';
import './page.css';

/** `version` is only for memoizing: the same workbook reads differently after a change. */
function readPage(workbook: Workbook, sheet: string, _version: number): Page | undefined {
  try {
    return workbook.page(sheet);
  } catch {
    // Not a page (any more): its tab is about to be shown as its kind is.
    return undefined;
  }
}

export function PageBody({ id: sheet }: { id: string }) {
  const editor = useEditor();
  const { workbook, sheets, version } = editor;
  const active = sheet === editor.sheet;
  const [reloads, reload] = useState(0);
  const { device, code, full, sites } = usePageView();
  const data = useDataPane().open;
  const tab = sheets.find((s) => s.id === sheet);
  const page = useMemo(() => readPage(workbook, sheet, version), [workbook, sheet, version]);

  // A structural HTML edit can restart a background frame. Its scripts need the same viewport
  // they would have measured in the foreground, including the space taken by any open panes.
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!active || !el) return;
    const rememberSize = () => {
      const { width, height } = el.getBoundingClientRect();
      el.style.setProperty('--kept-width', width + 'px');
      el.style.setProperty('--kept-height', height + 'px');
    };
    rememberSize();
    const observer = new ResizeObserver(rememberSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  // Undo and redo, from anywhere on the page's tab but its code (which has its own).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.defaultPrevented) return;
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) editor.undo();
      else if (key === 'y' || (key === 'z' && e.shiftKey)) editor.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, editor]);

  // Full screen: Escape leaves it (the page's frame says so for an Escape in it), and so does
  // leaving the page's tab.
  useEffect(() => {
    if (!active || !full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setPageView({ full: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, full]);
  useLayoutEffect(() => {
    if (!active) return;
    setPageView({ reload: () => reload((n) => n + 1) });
    return () =>
      setPageView({ reload: undefined, selected: undefined, choose: undefined, full: false });
  }, [active]);

  if (page === undefined || tab === undefined) return null;
  const width = DEVICE_WIDTHS[device];
  // The same elements either way, so that the page is not started again.
  return (
    <div
      className="page-tab"
      inert={!active}
      aria-hidden={!active || undefined}
      data-full={(active && full) || undefined}
      role="region"
      aria-label={`Page ${tab.name}`}
    >
      <div ref={stage} className="page-stage" data-device={device}>
        {page.html.trim() === '' ? (
          <div className="page-empty">
            <p>This page is empty.</p>
            <button
              type="button"
              className="x-pane-primary"
              onClick={() => setPageView({ code: true })}
            >
              Edit HTML
            </button>
          </div>
        ) : (
          <div className="page-viewport" style={width === undefined ? undefined : { width }}>
            <PageFrame
              key={`${sheet}:${reloads}`}
              active={active}
              id={sheet}
              title={tab.name}
              page={page}
            />
          </div>
        )}
      </div>
      {active && code && !full && <CodePane key={sheet} id={sheet} page={page} />}
      {active && data && !full && <DataPane key={sheet} id={sheet} />}
      {active && !full && <TaskPaneHost />}
      {active && sites && <AllowedSitesDialog />}
      {active && full && (
        <button
          type="button"
          className="page-exit"
          aria-label="Exit full screen"
          data-tip="Exit full screen (Esc)"
          onClick={() => setPageView({ full: false })}
        >
          <Icon icon="dismiss" size={20} />
        </button>
      )}
    </div>
  );
}
