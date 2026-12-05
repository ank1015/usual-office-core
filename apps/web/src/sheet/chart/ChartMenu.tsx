// A chart's "⋮" menu (also its right-click menu): Edit chart, Delete chart, and downloads. It is
// put in the page's body, out of the grid's scaled stage, and kept from the grid's pointer
// handling.

import type { Chart } from '@usual-office/core/sheets';
import { type RefObject, type SyntheticEvent, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../editor.tsx';
import { CHART_UI, editChart } from './chartStore.ts';
import { downloadPng, downloadSvg } from './download.ts';

const stop = (e: SyntheticEvent) => e.stopPropagation();

export function ChartMenu({
  chart,
  at,
  frame,
  onClose,
  onDelete,
}: {
  chart: Chart;
  /** Where the pointer was, or under the frame's "⋮" button. */
  at: { x: number; y: number } | 'button';
  frame: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onDelete: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const { setError } = useEditor();

  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null) return;
    const source = frame.current?.querySelector<HTMLElement>('.chart-more') ?? undefined;
    if (at === 'button' && source !== undefined) el.showPopover({ source });
    else el.showPopover();
    if (at !== 'button') {
      const { width, height } = el.getBoundingClientRect();
      el.style.left = `${Math.max(4, Math.min(at.x, innerWidth - width - 4))}px`;
      el.style.top = `${Math.max(4, Math.min(at.y, innerHeight - height - 4))}px`;
    }
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [at, frame]);

  const svg = () => frame.current?.querySelector('svg[role="group"]');

  function choose(run: () => void) {
    menu.current?.hidePopover();
    run();
  }

  const items: [string, () => void][] = [
    ['Edit chart', () => editChart(chart.id)],
    ['Delete chart', onDelete],
    [
      'Download as PNG image',
      () => {
        const el = svg();
        if (el instanceof SVGSVGElement)
          downloadPng(el, chart.spec.title).catch((e: unknown) =>
            setError({
              operation: 'addChart',
              message: e instanceof Error ? e.message : String(e),
            }),
          );
      },
    ],
    [
      'Download as SVG',
      () => {
        const el = svg();
        if (el instanceof SVGSVGElement) downloadSvg(el, chart.spec.title);
      },
    ],
  ];

  return createPortal(
    <div
      ref={menu}
      className={at === 'button' ? 'sheet-popup chart-menu' : 'sheet-popup chart-menu at-pointer'}
      role="menu"
      aria-label="Chart actions"
      popover="auto"
      {...{ [CHART_UI]: '' }}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onDoubleClick={stop}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
        const i = all.findIndex((item) => item === document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          menu.current?.hidePopover();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        }
      }}
    >
      {items.map(([label, run]) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => choose(run)}
        >
          <span className="menu-text">{label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
