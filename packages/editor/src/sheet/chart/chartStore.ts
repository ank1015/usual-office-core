// Which chart is selected (at most one), kept outside React like the open panel (`panels.ts`):
// the chart's frame, the toolbar's Insert chart and the chart editor all read and set it. Each
// editor has its own (`scope.ts`).

import { closePanel, openPanel, type Panel } from '../panels.ts';
import { type InScope, perEditor, Store, useSheetScope, useStore } from '../scope.ts';

/** Opens the chart editor on a chart. */
export type ChartPage = 'setup' | 'customize';

type State = {
  selected: string | undefined;
  rangePicking: boolean;
  page: ChartPage;
  ribbon: boolean;
  editingTitle: boolean;
};

const chartsOf = perEditor(() => ({
  store: new Store<State>({
    selected: undefined,
    rangePicking: false,
    page: 'setup',
    ribbon: false,
    editingTitle: false,
  }),
  // The chart to scroll into view once it is drawn: the one just inserted.
  toReveal: undefined as string | undefined,
}));

function update(at: InScope, patch: Partial<State>) {
  const { store } = chartsOf(at);
  store.set({ ...store.get(), ...patch });
}

function useCharts(): State {
  return useStore(chartsOf(useSheetScope()).store);
}

export function selectChart(at: InScope, id: string | undefined) {
  if (selectedChart(at) !== id) update(at, { selected: id });
}

export function selectedChart(at: InScope) {
  return chartsOf(at).store.get().selected;
}

export function useSelectedChart(): string | undefined {
  return useCharts().selected;
}

export const chartRangePicking = (at: InScope) => chartsOf(at).store.get().rangePicking;
export const useChartRangePicking = () => useCharts().rangePicking;
export function setChartRangePicking(at: InScope, picking: boolean) {
  if (chartRangePicking(at) !== picking) update(at, { rangePicking: picking });
}

export function revealChart(at: InScope, id: string) {
  chartsOf(at).toReveal = id;
}

/** Whether the chart is to be scrolled into view; it is then no longer. */
export function revealed(at: InScope, id: string) {
  const charts = chartsOf(at);
  if (charts.toReveal !== id) return false;
  charts.toReveal = undefined;
  return true;
}

export function useEditingChartTitle() {
  return useCharts().editingTitle;
}
export function useChartRibbonPane() {
  return useCharts().ribbon;
}
export function useChartPage() {
  return useCharts().page;
}
export function setChartPage(at: InScope, next: ChartPage) {
  update(at, { page: next });
}
export function editChart(
  at: InScope,
  id: string,
  tab: ChartPage = 'setup',
  fromRibbon = false,
  title = false,
) {
  update(at, { editingTitle: title, ribbon: fromRibbon, page: tab, selected: id });
  openPanel(at, 'chart');
}

/** Deselects the chart, closing its editor, as clicking anywhere else does in Sheets. */
export function leaveChart(at: InScope, panel: Panel | undefined) {
  selectChart(at, undefined);
  if (panel === 'chart') closePanel(at);
}

/** What belongs to charts (frames, their menus, the editor): pressing there keeps the chart. */
export const CHART_UI = 'data-chart-ui';
