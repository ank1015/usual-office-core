import type { ChartSpec, LabelPosition } from '@usual-office/core/sheets';
import { useEditor } from '../editor.tsx';
import { editChart, useSelectedChart } from '../chart/chartStore.ts';
import { cutOf, recut, specRange } from '../chart/data.ts';
import { Button, Group, MenuButton, RibbonTab, Tiles } from './controls.tsx';
import { CHART_SECTIONS, presetNamed } from './insert/galleries.tsx';
import { Icon } from './Icon.tsx';
import type { MenuEntry } from './menu.tsx';

const ACCENTS = ['#4472c4', '#ed7d31', '#70ad47', '#5b9bd5', '#a5a5a5', '#ffc000'];

function useChart() {
  const editor = useEditor();
  const id = useSelectedChart();
  const chart = editor.workbook.charts(editor.sheet).find((c) => c.id === id);
  return {
    chart,
    update: (spec: ChartSpec) =>
      chart && editor.apply({ type: 'updateChart', chart: chart.id, spec }),
  };
}

function ChartTools({ format }: { format: boolean }) {
  const { chart, update } = useChart();
  if (!chart) return null;
  const { spec, id } = chart;
  const pane = () => editChart(id, 'customize', true);
  const range = specRange(spec);
  const cut = cutOf(spec);
  const axis = (field: 'horizontalAxis' | 'verticalAxis', grid: boolean) => {
    const old = spec[field];
    update({
      ...spec,
      [field]: grid
        ? {
            ...old,
            gridlines: {
              ...old?.gridlines,
              major: !(old?.gridlines?.major ?? field === 'verticalAxis'),
            },
          }
        : { ...old, hideLabels: !old?.hideLabels },
    });
  };
  const axisMenu = (grid: boolean) =>
    (['horizontalAxis', 'verticalAxis'] as const).map((field, i) => ({
      label: i ? 'Primary Vertical' : 'Primary Horizontal',
      checked: grid ? (spec[field]?.gridlines?.major ?? i === 1) : !spec[field]?.hideLabels,
      run: () => axis(field, grid),
    }));
  const noTitle = () => {
    const next = { ...spec };
    delete next.title;
    update(next);
  };
  const labels: [string, LabelPosition | undefined][] = [
    ['None', undefined],
    ['Center', 'center'],
    ['Inside End', 'insideEnd'],
    ['Inside Base', 'insideBase'],
    ['Outside End', 'outsideEnd'],
  ];
  const elements: { label: string; icon: string; menu: () => MenuEntry[] }[] = [
    {
      label: 'Chart Title',
      icon: 'insert:text-box',
      menu: () => [
        { label: 'None', run: noTitle },
        {
          label: 'Above Chart',
          run: () => update({ ...spec, title: spec.title || 'Chart Title' }),
        },
        { label: 'Edit Chart Title…', run: pane },
      ],
    },
    {
      label: 'Axis Titles',
      icon: 'insert:text-box',
      menu: () =>
        (['xAxisTitle', 'yAxisTitle'] as const).map((key, i) => ({
          label: i ? 'Primary Vertical' : 'Primary Horizontal',
          checked: !!spec[key],
          run: () => {
            const next = { ...spec };
            if (next[key]) delete next[key];
            else next[key] = 'Axis Title';
            update(next);
          },
        })),
    },
    {
      label: 'Legend',
      icon: 'insert:chart-combo',
      menu: () =>
        (['none', 'right', 'top', 'left', 'bottom'] as const).map((pos) => ({
          label: pos[0]?.toUpperCase() + pos.slice(1),
          checked: spec.legend === pos,
          run: () => update({ ...spec, legend: pos }),
        })),
    },
    {
      label: 'Data Labels',
      icon: 'insert:text-box',
      menu: () =>
        labels.map(([label, position]) => ({
          label,
          run: () =>
            update({
              ...spec,
              series: spec.series.map((s) => {
                const next = { ...s };
                if (position) next.dataLabels = { ...s.dataLabels, position };
                else delete next.dataLabels;
                return next;
              }),
            }),
        })),
    },
    {
      label: 'Data Table',
      icon: 'insert:table',
      menu: () =>
        [false, true].map((on) => ({
          label: on ? 'Show Data Table' : 'None',
          checked: !!spec.insertOptions?.dataTable === on,
          run: () => update({ ...spec, insertOptions: { ...spec.insertOptions, dataTable: on } }),
        })),
    },
    { label: 'Axes', icon: 'insert:chart-line', menu: () => axisMenu(false) },
    { label: 'Gridlines', icon: 'insert:table', menu: () => axisMenu(true) },
  ];
  const gallery = (sections: typeof CHART_SECTIONS): MenuEntry[] =>
    sections.flatMap((section) => [
      { type: 'heading' as const, label: section.name },
      {
        type: 'custom' as const,
        label: section.name,
        render: () => (
          <Tiles
            label={section.name}
            items={section.types}
            columns={3}
            className="insert-chart-tiles"
            name={(t) => t.name}
            render={(t) => <Icon icon={'insert:' + t.icon} size={44} />}
            onPick={(t) => {
              const preset = presetNamed(t.preset);
              if (!preset) return;
              update({
                ...spec,
                kind: preset.kind,
                stacking: preset.stacking,
                insertOptions: {
                  ...preset.options,
                  ...(spec.insertOptions?.dataTable ? { dataTable: true } : {}),
                },
                series: spec.series.map((series, i) => {
                  const next = { ...series };
                  delete next.kind;
                  delete next.rightAxis;
                  const kind = preset.seriesKinds[i];
                  if (kind) next.kind = kind;
                  if (preset.secondaryAxis && i > 0) next.rightAxis = true;
                  return next;
                }),
              });
            }}
          />
        ),
      },
    ]);
  return (
    <RibbonTab label={format ? 'Chart Format tools' : 'Chart Design tools'}>
      {!format && (
        <>
          <Group name="Data">
            <Button
              label="Switch Row/Column"
              icon="data:sort"
              text
              disabled={!range}
              onClick={() =>
                range && update(recut(spec, range, { ...cut, byColumns: !cut.byColumns }))
              }
            />
            <Button
              label="Select Data"
              icon="data:pick-range"
              text
              onClick={() => editChart(id, 'setup', true)}
            />
          </Group>
          <Group name="Change Chart Type">
            {CHART_SECTIONS.slice(0, 7).map((section) => (
              <MenuButton
                key={section.name}
                label={section.name}
                icon={'insert:' + section.types[0]?.icon}
                menu={() => gallery([section])}
              />
            ))}
            <MenuButton
              label="Other Charts"
              icon="insert:chart-area"
              menu={() => gallery(CHART_SECTIONS.slice(7))}
            />
          </Group>
        </>
      )}
      {format && (
        <Group name="Chart Styles">
          <MenuButton
            label="Chart Styles"
            icon="fill-color"
            text
            menu={() =>
              ACCENTS.map((color, i) => ({
                label: 'Style ' + (i + 1),
                style: { borderInlineStart: '12px solid ' + color },
                run: () =>
                  update({
                    ...spec,
                    series: spec.series.map((series, j) => ({
                      ...series,
                      color: ACCENTS[(i + j) % 6] ?? color,
                    })),
                  }),
              }))
            }
          />
        </Group>
      )}
      <Group name="Chart Elements">
        {elements.map((e) => (
          <MenuButton key={e.label} label={e.label} icon={e.icon} menu={e.menu} />
        ))}
      </Group>
      <Group name="Format">
        <Button label="Format" icon="fill-color" text onClick={pane} />
      </Group>
    </RibbonTab>
  );
}
export function ChartDesignRibbon() {
  return <ChartTools format={false} />;
}
export function ChartFormatRibbon() {
  return <ChartTools format />;
}
