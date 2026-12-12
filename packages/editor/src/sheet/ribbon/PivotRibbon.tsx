import { useEffect } from 'react';
import type { PivotTable, TableStylePreset, PivotDesign } from '@usual-office/core/sheets';
import { Field } from '../chart/controls.tsx';
import { useEditor } from '../editor.tsx';
import { presetName } from '../table/tableStyles.ts';
import {
  Button,
  Group,
  MenuButton,
  RibbonCheckbox,
  RibbonTab,
  SplitButton,
  Tiles,
} from '../../editor/ribbon/controls.tsx';
import { openInsertSlicers } from './insert/InsertSlicers.tsx';
import { useObjects } from './insert/objectStore.ts';
import { openPivotFields, PIVOT_PANE } from './insert/pivot/pivotFields.ts';
import { pivotOps } from './insert/pivot/fit.ts';
import { pivotName, sourceOf } from './insert/pivot/model.ts';
import { PivotLocation } from './insert/pivot/PivotLocation.tsx';
import { showDetails } from './insert/pivot/ShowDetails.ts';
import { families, pivotStyle } from './insert/pivot/styles.ts';
import { showToast } from '../toast.tsx';
import { closePane, openDialog, openPane, usePaneId } from './hosts.tsx';

function usePivot() {
  const editor = useEditor();
  const { pivot: id, detail } = useObjects();
  const pivots = editor.workbook.pivotTables(editor.sheet);
  const pivot = pivots.find((p) => p.id === id);
  const set = (patch: Partial<PivotTable>) =>
    pivot && editor.apply(pivotOps(editor.workbook, editor.sheet, { ...pivot, ...patch }));
  const design = (options: PivotDesign) => set({ design: { ...pivot?.design, ...options } });
  return { editor, pivot, detail, design, set, name: id ? pivotName(pivots, id) : '' };
}
const SUBTOTALS = [
  ['none', 'Do Not Show Subtotals'],
  ['bottom', 'Show All Subtotals at Bottom of Group'],
  ['top', 'Show All Subtotals at Top of Group'],
] as const;
const LAYOUT = [
  ['compact', 'Show in Compact Form'],
  ['outline', 'Show in Outline Form'],
  ['tabular', 'Show in Tabular Form'],
] as const;
const STYLE_OPTIONS = [
  ['rowHeaders', 'Row Headers', true],
  ['columnHeaders', 'Column Headers', true],
  ['bandedRows', 'Banded Rows', false],
  ['bandedColumns', 'Banded Columns', false],
] as const;
function PivotName({ name, save }: { name: string; save: (n: string) => void }) {
  return (
    <label className="table-design-name">
      PivotTable Name
      <Field
        label="PivotTable Name"
        value={name}
        onCommit={(text) => {
          if (text.trim() !== name) save(text.trim());
        }}
      />
    </label>
  );
}
function PivotSettings({ close }: { close: () => void }) {
  const { pivot, name, set, design } = usePivot();
  useEffect(() => {
    if (!pivot) close();
  }, [pivot, close]);
  if (!pivot) return null;
  const d = pivot.design ?? {};
  const single = (d.layout ?? 'compact') === 'compact';
  return (
    <div className="object-format-pane">
      <PivotName name={name} save={(next) => set({ name: next })} />
      <h3>Totals</h3>
      {(
        [
          ['grandRows', 'Show grand totals for rows'],
          ['grandColumns', 'Show grand totals for columns'],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={d[key] ?? true}
            onChange={(e) => design({ [key]: e.target.checked })}
          />
          {label}
        </label>
      ))}
      <label>
        Show subtotals
        <select
          value={d.subtotals ?? 'top'}
          onChange={(e) =>
            design({ subtotals: e.target.value as NonNullable<PivotDesign['subtotals']> })
          }
        >
          {SUBTOTALS.map(([v]) => (
            <option key={v} value={v}>
              {{ none: "Don't show", top: 'On top', bottom: 'On bottom' }[v]}
            </option>
          ))}
        </select>
      </label>
      <h3>Layout</h3>
      <label>
        Display row fields in
        <select
          value={single ? 'single' : 'separate'}
          onChange={(e) => design({ layout: e.target.value === 'single' ? 'compact' : 'tabular' })}
        >
          <option value="single">Single column</option>
          <option value="separate">Separate columns</option>
        </select>
      </label>
      <label>
        Indent row labels
        <input
          type="number"
          min={0}
          max={255}
          disabled={!single}
          value={d.indent ?? 1}
          onChange={(e) => {
            const value = e.currentTarget.valueAsNumber;
            if (Number.isInteger(value) && value >= 0 && value <= 255) design({ indent: value });
          }}
        />
      </label>
      {(
        [
          ['repeatLabels', 'Repeat item labels'],
          ['blankRows', 'Insert a blank line after each item'],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={!!d[key]}
            onChange={(e) => design({ [key]: e.target.checked })}
          />
          {label}
        </label>
      ))}
    </div>
  );
}
export function PivotAnalyzeRibbon() {
  const { editor, pivot, detail, name, set, design } = usePivot();
  const pane = usePaneId();
  if (!pivot) return null;
  const refresh = (all: boolean) => {
    const source = sourceOf(editor, pivot);
    if (
      !editor.apply(
        all
          ? { type: 'calculateWorkbook' }
          : { type: 'calculateSheet', sheet: source?.sheet ?? editor.sheet },
      )
    )
      return;
    showToast(editor, all ? 'All PivotTables refreshed' : 'PivotTable refreshed');
  };
  const locate = (move: boolean) =>
    openDialog(editor, (close) => <PivotLocation pivot={pivot} move={move} close={close} />);
  return (
    <RibbonTab label="PivotTable Analyze tools">
      <Group name="PivotTable">
        <PivotName name={name} save={(next) => set({ name: next })} />
      </Group>
      <Group name="Data">
        <SplitButton
          label="Refresh All"
          text
          icon="data:refresh-all"
          onClick={() => refresh(true)}
          menu={() => [
            { label: 'Refresh', run: () => refresh(false) },
            { label: 'Refresh All', run: () => refresh(true) },
          ]}
        />
        <Button
          label="Change Data Source"
          icon="data:pick-range"
          text
          onClick={() => locate(false)}
        />
      </Group>
      <Group name="Filter">
        <Button
          label="Insert Slicer"
          icon="insert:slicer"
          onClick={() => openInsertSlicers(editor)}
        />
        <Button
          label="Insert Timeline"
          icon="insert:slicer"
          text
          onClick={() => openInsertSlicers(editor, true)}
        />
      </Group>
      <Group name="Actions">
        <Button
          label="Move PivotTable"
          icon="insert:pivot-table"
          text
          onClick={() => locate(true)}
        />
        <Button
          label="Show Details"
          icon="layout:info"
          text
          disabled={!detail || !pivot.measures.length}
          onClick={() =>
            detail &&
            showDetails(editor, pivot, editor.workbook.pivotData(editor.sheet, pivot.id), detail)
          }
        />
      </Group>
      <Group name="Show">
        <Button
          label="Field List"
          icon="insert:area-rows"
          pressed={pane === PIVOT_PANE}
          text
          onClick={() =>
            pane === PIVOT_PANE ? closePane(editor) : openPivotFields(editor, pivot.id)
          }
        />
        <Button
          label="Settings"
          icon="layout:info"
          text
          onClick={() =>
            openPane(editor, {
              id: 'pivot-settings',
              title: 'PivotTable Settings',
              render: (close) => <PivotSettings close={close} />,
            })
          }
        />
        {(
          [
            ['expandButtons', '+/- Buttons'],
            ['fieldHeaders', 'Field Headers'],
          ] as const
        ).map(([key, label]) => (
          <RibbonCheckbox
            key={key}
            label={label}
            checked={pivot.design?.[key] ?? true}
            toggle={() => design({ [key]: pivot.design?.[key] === false })}
          />
        ))}
      </Group>
    </RibbonTab>
  );
}

function PivotTile({ preset }: { preset: TableStylePreset }) {
  return (
    <span aria-hidden="true" className="pivot-style-tile" style={pivotStyle(preset)}>
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
export function PivotDesignRibbon() {
  const { pivot, design } = usePivot();
  if (!pivot) return null;
  const d = pivot.design ?? {};
  const choose = (style: TableStylePreset) => design({ style });
  return (
    <RibbonTab label="PivotTable Design tools">
      <Group name="Layout">
        <MenuButton
          label="Subtotals"
          icon="insert:pivot-table"
          text
          menu={() =>
            SUBTOTALS.map(([v, label]) => ({
              label,
              checked: (d.subtotals ?? 'top') === v,
              run: () => design({ subtotals: v }),
            }))
          }
        />
        <MenuButton
          label="Grand Totals"
          icon="autosum"
          text
          menu={() =>
            [
              [false, false, 'Off for Rows and Columns'],
              [true, true, 'On for Rows and Columns'],
              [true, false, 'On for Rows Only'],
              [false, true, 'On for Columns Only'],
            ].map(([r, c, t]) => ({
              label: String(t),
              checked: (d.grandRows ?? true) === r && (d.grandColumns ?? true) === c,
              run: () => design({ grandRows: !!r, grandColumns: !!c }),
            }))
          }
        />
        <MenuButton
          label="Report Layout"
          icon="insert:area-rows"
          text
          menu={() => [
            ...LAYOUT.map(([v, label]) => ({
              label,
              checked: (d.layout ?? 'compact') === v,
              run: () => design({ layout: v }),
            })),
            { type: 'divider' },
            { label: 'Repeat All Item Labels', run: () => design({ repeatLabels: true }) },
            { label: 'Do Not Repeat Item Labels', run: () => design({ repeatLabels: false }) },
          ]}
        />
        <MenuButton
          label="Blank Rows"
          icon="insert:table"
          text
          menu={() =>
            [true, false].map((on) => ({
              label: on ? 'Insert Blank Line after Each Item' : 'Remove Blank Line after Each Item',
              checked: !!d.blankRows === on,
              run: () => design({ blankRows: on }),
            }))
          }
        />
      </Group>
      <Group name="PivotTable Style Options">
        {STYLE_OPTIONS.map(([key, label, initial]) => (
          <RibbonCheckbox
            key={key}
            label={label}
            checked={d[key] ?? initial}
            toggle={() => design({ [key]: !(d[key] ?? initial) })}
          />
        ))}
      </Group>
      <Group name="PivotTable Styles">
        <div className="table-design-strip">
          {Array.from({ length: 7 }, (_, i) => ({ family: 'light' as const, index: 15 + i })).map(
            (p) => (
              <button
                type="button"
                key={p.index}
                aria-label={'Pivot Style ' + presetName(p)}
                onClick={() => choose(p)}
              >
                <PivotTile preset={p} />
              </button>
            ),
          )}
        </div>
        <MenuButton
          label="PivotTable Styles"
          icon="insert:table"
          menuClassName="table-design-gallery"
          menu={() =>
            families.flatMap((family) => [
              { type: 'heading' as const, label: family[0]?.toUpperCase() + family.slice(1) },
              {
                type: 'custom' as const,
                label: family,
                render: () => (
                  <Tiles
                    label={family}
                    items={Array.from({ length: 28 }, (_, i) => ({ family, index: i + 1 }))}
                    columns={7}
                    name={(p) => 'Pivot Style ' + presetName(p)}
                    render={(p) => <PivotTile preset={p} />}
                    onPick={choose}
                  />
                ),
              },
            ])
          }
        />
      </Group>
    </RibbonTab>
  );
}
