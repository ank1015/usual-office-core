import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { type Direction, fillCopy } from '../../fill/fill.ts';
import { type DateUnit, type Sequence, sequenceOps } from '../../fill/sequence.ts';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';

const DIRECTIONS: { label: string; direction: Direction; shortcut?: string }[] = [
  { label: 'Down', direction: 'down', shortcut: 'mod+d' },
  { label: 'Right', direction: 'right', shortcut: 'mod+r' },
  { label: 'Up', direction: 'up' },
  { label: 'Left', direction: 'left' },
];

function SeriesDialog({ close }: { close: () => void }) {
  const editor = useEditor();
  const { last } = editor.selection;
  const [across, setAcross] = useState(last.endCol - last.startCol >= last.endRow - last.startRow);
  const [kind, setKind] = useState<Sequence['kind']>('linear');
  const [unit, setUnit] = useState<DateUnit>('day');
  const [step, setStep] = useState('1');
  const [stop, setStop] = useState('');
  const n = Number(step);
  const end = stop === '' ? undefined : Number(stop);
  const valid =
    step !== '' &&
    Number.isFinite(n) &&
    (end === undefined || Number.isFinite(end)) &&
    (kind !== 'date' || Number.isSafeInteger(n));

  return (
    <RibbonDialog
      title="Series"
      close={close}
      action="OK"
      className="x-series-dialog"
      disabled={!valid}
      submit={() => {
        const ops = sequenceOps(editor, { across, kind, unit, step: n, stop: end });
        if (editor.apply(ops)) {
          close();
          editor.focusGrid();
        }
      }}
    >
      <div className="x-series-options">
        <fieldset>
          <legend>Series in</legend>
          <label>
            <input
              type="radio"
              name="series-axis"
              checked={across}
              onChange={() => setAcross(true)}
            />
            Rows
          </label>
          <label>
            <input
              type="radio"
              name="series-axis"
              checked={!across}
              onChange={() => setAcross(false)}
            />
            Columns
          </label>
        </fieldset>
        <fieldset>
          <legend>Type</legend>
          {(
            [
              ['linear', 'Linear'],
              ['growth', 'Growth'],
              ['date', 'Date'],
            ] as const
          ).map(([value, name]) => (
            <label key={value}>
              <input
                type="radio"
                name="series-type"
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              {name}
            </label>
          ))}
        </fieldset>
        <fieldset disabled={kind !== 'date'}>
          <legend>Date unit</legend>
          {(
            [
              ['day', 'Day'],
              ['weekday', 'Weekday'],
              ['month', 'Month'],
              ['year', 'Year'],
            ] as const
          ).map(([value, name]) => (
            <label key={value}>
              <input
                type="radio"
                name="series-date"
                checked={unit === value}
                onChange={() => setUnit(value)}
              />
              {name}
            </label>
          ))}
        </fieldset>
      </div>
      <RibbonField label="Step value">
        <input
          type="number"
          step="any"
          value={step}
          onChange={(e) => setStep(e.currentTarget.value)}
        />
      </RibbonField>
      <RibbonField label="Stop value">
        <input
          type="number"
          step="any"
          value={stop}
          onChange={(e) => setStop(e.currentTarget.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function fillEntries(editor: Editor): MenuEntry[] {
  return [
    ...DIRECTIONS.map(({ label, direction, shortcut }): MenuEntry => ({
      label,
      shortcut,
      run: () => fillCopy(editor, direction, direction === 'down' || direction === 'right'),
    })),
    { type: 'divider' },
    {
      label: 'Series...',
      keywords: ['Fill Series'],
      disabled: editor.selection.prior.length !== 0,
      run: () => openDialog(editor, (close) => <SeriesDialog close={close} />),
    },
  ];
}
