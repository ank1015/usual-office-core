// Excel's Value Field Settings dialog: the source field's name, a custom name, and two tabs:
// Summarize Values By (Sum, Count, Average, Max, Min, Product, Count Numbers, StdDev, StdDevp,
// Var, Varp) and Show Values As (No Calculation, % of Grand Total, % of Column Total, % of Row
// Total).

import type { PivotAggregate, PivotMeasure, PivotShowAs } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../../editor.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../../controls.tsx';
import { pivotOps } from './fit.ts';
import { AGGREGATES, measureName } from './model.ts';
import { Select } from '../../Select.tsx';

export const SHOW_AS: { value: PivotShowAs; label: string }[] = [
  { value: 'normal', label: 'No Calculation' },
  { value: 'percentOfGrandTotal', label: '% of Grand Total' },
  { value: 'percentOfColumnTotal', label: '% of Column Total' },
  { value: 'percentOfRowTotal', label: '% of Row Total' },
];

export function openValueFieldSettings(editor: Editor, sheet: string, id: string, index: number) {
  const pivot = editor.workbook.pivotTables(sheet).find((p) => p.id === id);
  const measure = pivot?.measures[index];
  if (pivot === undefined || measure === undefined) return;
  const fields = editor.workbook.pivotData(sheet, id).fields;
  openDialog((close) => (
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
  const [tab, setTab] = useState<'summarize' | 'show'>('summarize');
  const [aggregate, setAggregate] = useState<PivotAggregate>(measure.aggregate);
  const [showAs, setShowAs] = useState<PivotShowAs>(measure.showAs ?? 'normal');
  const [name, setName] = useState(measureName(measure, fields));
  const source = fields[measure.field] ?? '';

  function choose(next: PivotAggregate) {
    // A caption still the default follows the summary, as Excel's does.
    if (name === measureName({ ...measure, aggregate, name: undefined }, fields))
      setName(measureName({ ...measure, aggregate: next, name: undefined }, fields));
    setAggregate(next);
  }

  function submit() {
    const pivot = editor.workbook.pivotTables(sheet).find((p) => p.id === id);
    if (pivot === undefined) return close();
    const caption = name.trim();
    const automatic = measureName({ ...measure, aggregate, name: undefined }, fields);
    const next: PivotMeasure = {
      field: measure.field,
      aggregate,
      ...(showAs === 'normal' ? {} : { showAs }),
      ...(caption === '' || caption === automatic ? {} : { name: caption }),
    };
    const measures = pivot.measures.map((m, i) => (i === index ? next : m));
    if (editor.apply(pivotOps(editor.workbook, sheet, { ...pivot, measures }))) close();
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
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'summarize'}
          onClick={() => setTab('summarize')}
        >
          Summarize Values By
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'show'}
          onClick={() => setTab('show')}
        >
          Show Values As
        </button>
      </div>
      {tab === 'summarize' ? (
        <div role="tabpanel" aria-label="Summarize Values By">
          <p className="insert-dialog-line">Summarize value field by</p>
          <div className="insert-listbox" role="listbox" aria-label="Summarize value field by">
            {AGGREGATES.map(({ value, label }) => (
              <div
                key={value}
                role="option"
                tabIndex={-1}
                aria-selected={aggregate === value}
                onClick={() => choose(value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    choose(value);
                  }
                }}
              >
                {label}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div role="tabpanel" aria-label="Show Values As">
          <RibbonField label="Show values as">
            <Select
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
            </Select>
          </RibbonField>
        </div>
      )}
    </RibbonDialog>
  );
}
