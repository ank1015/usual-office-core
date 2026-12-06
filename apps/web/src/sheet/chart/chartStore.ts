// Which chart is selected (at most one), kept outside React like the open panel (`panels.ts`):
// the chart's frame, the toolbar's Insert chart and the chart editor all read and set it.

import { useSyncExternalStore } from 'react';

import { closePanel, openPanel, type Panel } from '../panels.ts';

let selected: string | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function selectChart(id: string | undefined) {
  if (selected === id) return;
  selected = id;
  for (const listener of listeners) listener();
}

export function selectedChart() {
  return selected;
}

export function useSelectedChart(): string | undefined {
  return useSyncExternalStore(subscribe, () => selected);
}

let rangePicking = false;
export const chartRangePicking = () => rangePicking;
export const useChartRangePicking = () => useSyncExternalStore(subscribe, chartRangePicking);
export function setChartRangePicking(picking: boolean) {
  if (rangePicking === picking) return;
  rangePicking = picking;
  for (const listener of listeners) listener();
}

// The chart to scroll into view once it is drawn: the one just inserted.
let toReveal: string | undefined;

export function revealChart(id: string) {
  toReveal = id;
}

/** Whether the chart is to be scrolled into view; it is then no longer. */
export function revealed(id: string) {
  if (toReveal !== id) return false;
  toReveal = undefined;
  return true;
}

/** Opens the chart editor on a chart. */
export type ChartPage = 'setup' | 'customize';
let page: ChartPage = 'setup';
let ribbon = false;
let editingTitle = false;
export function useEditingChartTitle() {
  return useSyncExternalStore(subscribe, () => editingTitle);
}
export function useChartRibbonPane() {
  return useSyncExternalStore(subscribe, () => ribbon);
}
export function useChartPage() {
  return useSyncExternalStore(subscribe, () => page);
}
export function setChartPage(next: ChartPage) {
  page = next;
  for (const listener of listeners) listener();
}
export function editChart(id: string, tab: ChartPage = 'setup', fromRibbon = false, title = false) {
  editingTitle = title;
  ribbon = fromRibbon;
  setChartPage(tab);
  selectChart(id);
  openPanel('chart');
}

/** Deselects the chart, closing its editor, as clicking anywhere else does in Sheets. */
export function leaveChart(panel: Panel | undefined) {
  selectChart(undefined);
  if (panel === 'chart') closePanel();
}

/** What belongs to charts (frames, their menus, the editor): pressing there keeps the chart. */
export const CHART_UI = 'data-chart-ui';
