// Insert's galleries: Shapes (spec/reference/excel/61), its sections in Excel's order, each
// shape drawn as its outline; and the charts (62), by section, each tile Excel's picture of
// the chart type. Choosing a shape waits for a drag on the grid to draw it; choosing a chart
// inserts it on the selected data.

import { type ChartPreset, insertChartCatalog, shapeCatalog } from '@usual-office/core/sheets';

import { insertChart } from '../../chart/insertChart.ts';
import type { Editor } from '../../editor.tsx';
import { Icon, Tiles } from '../../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { insertDrawing, startDrawing } from './objectStore.ts';
import { COMMON_SHAPES } from './shapes.ts';
import { ShapeSvg } from './ShapeSvg.tsx';
import type { InScope } from '../../scope.ts';

function ShapeTile({ shape }: { shape: string }) {
  if (shape === 'Text Box') return <Icon icon="insert:text-box" />;
  return <ShapeSvg shape={shape} width={16} height={16} outline />;
}

export function drawShape(scope: InScope, shape: string, draw: boolean) {
  const request =
    shape === 'Text Box' ? { kind: 'textBox' as const } : { kind: 'shape' as const, shape };
  if (draw) startDrawing(scope, request);
  else insertDrawing(scope, request);
}

export function shapesEntries(onPick: (shape: string, draw: boolean) => void): MenuEntry[] {
  const catalog = shapeCatalog();
  const sections: [string, string[]][] = [['Shapes', COMMON_SHAPES]];
  for (const preset of catalog) {
    const last = sections.at(-1);
    if (last?.[0] === preset.group) last[1].push(preset.name);
    else sections.push([preset.group, [preset.name]]);
  }
  return sections.flatMap(([title, shapes]): MenuEntry[] => [
    { type: 'heading', label: title },
    {
      type: 'custom',
      label: title,
      render: () => (
        <Tiles
          label={title}
          items={shapes}
          columns={12}
          className="insert-shape-tiles"
          name={(shape) => shape}
          render={(shape) => <ShapeTile shape={shape} />}
          onPick={onPick}
        />
      ),
    },
  ]);
}

/** A chart type in the gallery: the engine's preset, Excel's name for it, and its tile. */
type ChartType = { preset: string; name: string; icon: string };

/** The chart gallery's sections, in Excel's order; the ribbon has a button for the first seven. */
export const CHART_SECTIONS: { name: string; types: ChartType[] }[] = [
  {
    name: 'Column',
    types: [
      { preset: 'Clustered Column', name: 'Clustered Column', icon: 'chart-clustered-column' },
      { preset: 'Stacked Column', name: 'Stacked Column', icon: 'chart-stacked-column' },
      { preset: '100% Stacked Column', name: '100% Stacked Column', icon: 'chart-percent-column' },
    ],
  },
  {
    name: 'Line',
    types: [
      { preset: 'Line', name: 'Line', icon: 'chart-line' },
      { preset: 'Stacked Line', name: 'Stacked Line', icon: 'chart-stacked-line' },
      { preset: '100% Stacked Line', name: '100% Stacked Line', icon: 'chart-percent-line' },
      { preset: 'Line with Markers', name: 'Line with Markers', icon: 'chart-line-markers' },
      {
        preset: 'Stacked Line with Markers',
        name: 'Stacked Line with Markers',
        icon: 'chart-stacked-line-markers',
      },
      {
        preset: '100% Stacked Line with Markers',
        name: '100% Stacked Line with Markers',
        icon: 'chart-percent-line-markers',
      },
    ],
  },
  {
    name: 'Scatter',
    types: [
      { preset: 'Scatter with only Markers', name: 'Scatter', icon: 'chart-scatter' },
      {
        preset: 'Scatter with Smooth Lines and Markers',
        name: 'Scatter with Smooth Lines and Markers',
        icon: 'chart-scatter-smooth-markers',
      },
      {
        preset: 'Scatter with Smooth Lines',
        name: 'Scatter with Smooth Lines',
        icon: 'chart-scatter-smooth',
      },
      {
        preset: 'Scatter with Straight Lines and Markers',
        name: 'Scatter with Straight Lines and Markers',
        icon: 'chart-scatter-straight-markers',
      },
      {
        preset: 'Scatter with Straight Lines',
        name: 'Scatter with Straight Lines',
        icon: 'chart-scatter-straight',
      },
      { preset: 'Bubble', name: 'Bubble', icon: 'chart-bubble' },
    ],
  },
  {
    name: 'Pie',
    types: [
      { preset: 'Pie', name: 'Pie', icon: 'chart-pie' },
      { preset: 'Doughnut', name: 'Doughnut', icon: 'chart-doughnut' },
    ],
  },
  {
    name: 'Bar',
    types: [
      { preset: 'Clustered Bar', name: 'Clustered Bar', icon: 'chart-clustered-bar' },
      { preset: 'Stacked Bar', name: 'Stacked Bar', icon: 'chart-stacked-bar' },
      { preset: '100% Stacked Bar', name: '100% Stacked Bar', icon: 'chart-percent-bar' },
    ],
  },
  {
    name: 'Statistical',
    types: [
      { preset: 'Histogram', name: 'Histogram', icon: 'chart-histogram' },
      { preset: 'Pareto', name: 'Pareto', icon: 'chart-pareto' },
      { preset: 'Box and Whisker', name: 'Box and Whisker', icon: 'chart-box-whisker' },
    ],
  },
  {
    name: 'Combo',
    types: [
      {
        preset: 'Column Clustered - Line',
        name: 'Clustered Column - Line',
        icon: 'chart-combo',
      },
      {
        preset: 'Column Clustered - Line on Secondary Axis',
        name: 'Clustered Column - Line on Secondary Axis',
        icon: 'chart-combo-secondary',
      },
      {
        preset: 'Stacked Area - Column Clustered',
        name: 'Stacked Area - Clustered Column',
        icon: 'chart-combo-area',
      },
    ],
  },
  {
    name: 'Area',
    types: [
      { preset: 'Area', name: 'Area', icon: 'chart-area' },
      { preset: 'Stacked Area', name: 'Stacked Area', icon: 'chart-stacked-area' },
      { preset: '100% Stacked Area', name: '100% Stacked Area', icon: 'chart-percent-area' },
    ],
  },
  {
    name: 'Hierarchical',
    types: [
      { preset: 'Treemap', name: 'Treemap', icon: 'chart-treemap' },
      { preset: 'Sunburst', name: 'Sunburst', icon: 'chart-sunburst' },
    ],
  },
  {
    name: 'Waterfall',
    types: [{ preset: 'Waterfall', name: 'Waterfall', icon: 'chart-waterfall' }],
  },
  {
    name: 'Radar',
    types: [
      { preset: 'Radar', name: 'Radar', icon: 'chart-radar' },
      { preset: 'Radar with Markers', name: 'Radar with Markers', icon: 'chart-radar-markers' },
      { preset: 'Filled Radar', name: 'Filled Radar', icon: 'chart-filled-radar' },
    ],
  },
  {
    name: 'Funnel',
    types: [{ preset: 'Funnel', name: 'Funnel', icon: 'chart-funnel' }],
  },
];

// Shared by every editor on the page: the engine's chart presets, the same for every one.
let catalog: ChartPreset[] | undefined;
export const presetNamed = (name: string) => {
  catalog ??= insertChartCatalog();
  return catalog.find((p) => p.label === name);
};

export function insertChartType(editor: Editor, type: ChartType) {
  const preset = presetNamed(type.preset);
  insertChart(editor, preset, { excel: true });
}

/** The same chart tiles insert from Insert or apply a preset to the selected chart. */
function chartTiles(
  section: (typeof CHART_SECTIONS)[number],
  onPick: (type: ChartType) => void,
): MenuEntry[] {
  return [
    { type: 'heading', label: section.name },
    {
      type: 'custom',
      label: section.name,
      render: () => (
        <Tiles
          label={section.name}
          items={section.types}
          columns={3}
          className="insert-chart-tiles"
          name={(type) => type.name}
          render={(type) => <Icon icon={'insert:' + type.icon} size={44} />}
          onPick={onPick}
        />
      ),
    },
  ];
}

export function chartChoices(
  section: (typeof CHART_SECTIONS)[number],
  onPick: (type: ChartType) => void,
): MenuEntry[] {
  if (section.name === 'Scatter') {
    return ['Scatter', 'Bubble'].flatMap((name) =>
      chartTiles(
        {
          name,
          types: section.types.filter((t) => (t.preset === 'Bubble') === (name === 'Bubble')),
        },
        onPick,
      ),
    );
  }
  if (section.name === 'Pie') {
    return section.types.flatMap((type) =>
      chartTiles({ name: type.name === 'Pie' ? '2-D Pie' : type.name, types: [type] }, onPick),
    );
  }
  if (['Column', 'Line', 'Bar'].includes(section.name))
    return chartTiles({ ...section, name: `2-D ${section.name}` }, onPick);
  return chartTiles(section, onPick);
}

export function chartSectionEntries(editor: Editor, section: (typeof CHART_SECTIONS)[number]) {
  return chartChoices(section, (type) => insertChartType(editor, type));
}
export function chartGalleryEntries(editor: Editor) {
  return CHART_SECTIONS.slice(7).flatMap((section) =>
    chartChoices(section, (type) => insertChartType(editor, type)),
  );
}
