// Excel's Value Field Settings dialog: the source field's name, a custom name, and two tabs:
// Summarize Value By (Sum, Count, Average, Max, Min, Product, Count Numbers, StdDev, StdDevp,
// Var, Varp) and Show Value As (No Calculation, % of Grand Total, % of Column Total, % of Row
// Total).

import type { PivotAggregate, PivotMeasure, PivotShowAs } from '@usual-office/core/sheets';
import { useId, useRef, useState } from 'react';

import { type Editor, useEditor } from '../../../editor.tsx';
import { RibbonField } from '../../../../editor/ribbon/controls.tsx';
import { pivotOps } from './fit.ts';
import { AGGREGATES, fieldValues, fieldText, readKinds, measureName, sourceOf } from './model.ts';
import { openDialog } from '../../hosts.tsx';
import { RibbonDialog } from '../../RibbonDialog.tsx';

export const SHOW_AS: { value: PivotShowAs; label: string }[] = [
  { value: 'normal', label: 'No Calculation' },
  { value: 'percentOfGrandTotal', label: '% of Grand Total' },
  { value: 'percentOfColumnTotal', label: '% of Column Total' },
  { value: 'percentOfRowTotal', label: '% of Row Total' },
  { value: 'percentOf', label: '% Of' },
  { value: 'percentOfParentRowTotal', label: '% of Parent Row Total' },
  { value: 'percentOfParentColumnTotal', label: '% of Parent Column Total' },
  { value: 'percentOfParentTotal', label: '% of Parent Total' },
  { value: 'differenceFrom', label: 'Difference From' },
  { value: 'percentDifferenceFrom', label: '% Difference From' },
  { value: 'runningTotalIn', label: 'Running Total In' },
  { value: 'percentRunningTotalIn', label: '% Running Total In' },
  { value: 'rankSmallestToLargest', label: 'Rank Smallest to Largest' },
  { value: 'rankLargestToSmallest', label: 'Rank Largest to Smallest' },
  { value: 'index', label: 'Index' },
];

export function openValueFieldSettings(editor: Editor, sheet: string, id: string, index: number) {
  const pivot = editor.workbook.pivotTables(sheet).find((p) => p.id === id);
  const measure = pivot?.measures[index];
  if (pivot === undefined || measure === undefined) return;
  const fields = editor.workbook.pivotData(sheet, id).fields;
  openDialog(editor, (close) => (
    <ValueFieldSettings
      close={close}
      sheet={sheet}
      id={id}
      index={index}
      measure={measure}
      fields={fields}
    />
  ));
}

function ValueFieldSettings({
  close,
  sheet,
  id,
  index,
  measure,
  fields,
}: {
  close: () => void;
  sheet: string;
  id: string;
  index: number;
  measure: PivotMeasure;
  fields: string[];
}) {
  const editor = useEditor();
  const tabsId = useId();
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const [tab, setTab] = useState<'summarize' | 'show'>('summarize');
  const [aggregate, setAggregate] = useState<PivotAggregate>(measure.aggregate);
  const [showAs, setShowAs] = useState<PivotShowAs>(measure.showAs ?? 'normal');
  const [name, setName] = useState(measureName(measure, fields));
  const pivot = editor.workbook.pivotTables(sheet).find((p) => p.id === id);
  const [baseField, setBaseField] = useState(
    measure.baseField ?? pivot?.rows[0] ?? pivot?.columns[0] ?? 0,
  );
  const [baseItem, setBaseItem] = useState(measure.baseItem ?? 'previous');
  const itemEnabled = ['percentOf', 'differenceFrom', 'percentDifferenceFrom'].includes(showAs);
  const baseEnabled =
    itemEnabled ||
    [
      'percentOfParentTotal',
      'runningTotalIn',
      'percentRunningTotalIn',
      'rankSmallestToLargest',
      'rankLargestToSmallest',
    ].includes(showAs);
  const items = pivot && itemEnabled ? fieldValues(editor, pivot, baseField) : [];
  const kinds = readKinds(
    editor.workbook,
    pivot ? sourceOf(editor, pivot) : undefined,
    editor.version,
  );
  const source = fields[measure.field] ?? '';

  function choose(next: PivotAggregate) {
    // A caption still the default follows the summary, as Excel's does.
    if (name === measureName({ ...measure, aggregate, name: undefined }, fields))
      setName(measureName({ ...measure, aggregate: next, name: undefined }, fields));
    setAggregate(next);
  }

  function submit() {
    const current = editor.workbook.pivotTables(sheet).find((p) => p.id === id);
    if (current === undefined) return close();
    const caption = name.trim();
    const automatic = measureName({ ...measure, aggregate, name: undefined }, fields);
    const next: PivotMeasure = {
      field: measure.field,
      aggregate,
      ...(showAs === 'normal' ? {} : { showAs }),
      ...(baseEnabled ? { baseField } : {}),
      ...(itemEnabled ? { baseItem } : {}),
      ...(caption === '' || caption === automatic ? {} : { name: caption }),
    };
    const measures = current.measures.map((m, i) => (i === index ? next : m));
    if (editor.apply(pivotOps(editor.workbook, sheet, { ...current, measures }))) close();
  }

  return (
    <RibbonDialog
      title="Value Field Settings"
      close={close}
      action="OK"
      submit={submit}
      className="insert-value-field-dialog"
    >
      <p className="insert-dialog-line">
        Source Name: <span>{source}</span>
      </p>
      <RibbonField label="Custom Name:">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
      <div className="insert-tabs" role="tablist" aria-label="Value field settings">
        {(['summarize', 'show'] as const).map((item, i) => (
          <button
            type="button"
            key={item}
            className="sheet-tool"
            role="tab"
            id={`${tabsId}-${item}`}
            aria-controls={`${tabsId}-panel`}
            aria-selected={tab === item}
            tabIndex={tab === item ? 0 : -1}
            ref={(el) => {
              tabButtons.current[i] = el;
            }}
            onClick={() => setTab(item)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const target = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - i;
              setTab(target === 0 ? 'summarize' : 'show');
              tabButtons.current[target]?.focus();
            }}
          >
            {item === 'summarize' ? 'Summarize Value By' : 'Show Value As'}
          </button>
        ))}
      </div>
      {tab === 'summarize' ? (
        <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-summarize`}>
          <p className="pivot-value-instructions">Summarize value field by</p>
          <p className="pivot-value-instructions">
            Choose the type of calculation that you want to use to summarize data from the selected
            field
          </p>
          <select
            className="pivot-value-list"
            size={6}
            aria-label="Summarize value field by"
            value={aggregate}
            onChange={(event) => {
              const entry = AGGREGATES.find(({ value }) => value === event.currentTarget.value);
              if (entry) choose(entry.value);
            }}
          >
            {AGGREGATES.map(({ value, label }) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-show`}>
          <RibbonField label="Show value as">
            <select
              value={showAs}
              onChange={(e) => {
                const chosen = SHOW_AS.find((o) => o.value === e.target.value);
                if (chosen !== undefined) setShowAs(chosen.value);
              }}
            >
              {SHOW_AS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </RibbonField>
          <div className="pivot-value-bases">
            <RibbonField label="Base field">
              <select
                value={baseField}
                className="pivot-value-list"
                size={6}
                disabled={!baseEnabled}
                onChange={(event) => {
                  setBaseField(Number(event.currentTarget.value));
                  setBaseItem('previous');
                }}
              >
                {fields.map((field, i) => (
                  <option key={i} value={i}>
                    {field}
                  </option>
                ))}
              </select>
            </RibbonField>
            <RibbonField label="Base item">
              <select
                value={baseItem}
                className="pivot-value-list"
                size={6}
                disabled={!itemEnabled}
                onChange={(event) => setBaseItem(event.currentTarget.value)}
              >
                {itemEnabled ? (
                  <>
                    <option value="previous">(previous)</option>
                    <option value="next">(next)</option>
                  </>
                ) : null}
                {items.map((item) => (
                  <option key={JSON.stringify(item)} value={JSON.stringify(item)}>
                    {fieldText(item, kinds(baseField) === 'date')}
                  </option>
                ))}
              </select>
            </RibbonField>
          </div>
        </div>
      )}
    </RibbonDialog>
  );
}
