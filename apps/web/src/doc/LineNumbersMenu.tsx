import type { DocLineNumbers, DocPage, LineNumberRestart } from '@usual-office/core';
import { useState } from 'react';

import { MenuButton, RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { docView, useDocView } from './docState.ts';
import { MAX_MEASURE, measurePoints } from './measurements.ts';
import type { LayoutPageChanges } from './pageSetup.ts';

const MODES: { label: string; value: LineNumberRestart }[] = [
  { label: 'Continuous', value: 'continuous' },
  { label: 'Restart Each Page', value: 'newPage' },
  { label: 'Restart Each Section', value: 'newSection' },
];
const DEFAULT_NUMBERS: DocLineNumbers = { start: 1, countBy: 1, restart: 'newPage' };

function toggleSuppression() {
  const { body, finder } = docView();
  const selection = finder?.selection();
  const id = selection?.focus.paragraph;
  const current = id && body?.paragraph(id);
  if (!finder || !selection || !current || body?.cells.has(current.id)) return;
  finder.perform({
    ops: [
      {
        type: 'setParagraph',
        paragraph: current.id,
        settings: { suppressLineNumbers: current.suppressLineNumbers ? null : true },
      },
    ],
    selection,
  });
}

export function LineNumbersMenu({
  page,
  setPage,
  disabled,
}: {
  page: DocPage;
  setPage: (settings: LayoutPageChanges) => boolean;
  disabled: boolean;
}) {
  const view = useDocView();
  const paragraphId = view.selection?.focus.paragraph;
  const paragraph = paragraphId && view.body?.paragraph(paragraphId);
  const canSuppress = !!paragraph && !view.body?.cells.has(paragraph.id);
  const suppressed = canSuppress && paragraph.suppressLineNumbers === true;

  return (
    <MenuButton
      label="Line Numbers"
      icon="layout:line-numbers"
      text
      disabled={disabled}
      menu={() => [
        { label: 'None', checked: !page.lineNumbers, run: () => setPage({ lineNumbers: null }) },
        ...MODES.map(({ label, value }) => ({
          label,
          checked: page.lineNumbers?.restart === value,
          run: () =>
            setPage({ lineNumbers: { ...(page.lineNumbers ?? DEFAULT_NUMBERS), restart: value } }),
        })),
        { type: 'divider' },
        {
          label: 'Suppress for Current Paragraph',
          disabled: !canSuppress,
          checked: suppressed,
          run: toggleSuppression,
        },
        {
          label: 'Line Numbering Options…',
          run: () =>
            openDialog((close) => (
              <LineNumberingOptions numbers={page.lineNumbers} setPage={setPage} close={close} />
            )),
        },
      ]}
    />
  );
}

function LineNumberingOptions({
  numbers,
  setPage,
  close,
}: {
  numbers: DocLineNumbers | undefined;
  setPage: (settings: LayoutPageChanges) => boolean;
  close: () => void;
}) {
  const [enabled, setEnabled] = useState(numbers !== undefined);
  const [start, setStart] = useState(String(numbers?.start ?? 1));
  const [countBy, setCountBy] = useState(String(numbers?.countBy ?? 1));
  const [distance, setDistance] = useState(numbers?.distance?.toString() ?? '');
  const [restart, setRestart] = useState(numbers?.restart ?? DEFAULT_NUMBERS.restart);
  const points = distance.trim() ? measurePoints(distance, 'pt') : undefined;
  const valid =
    [start, countBy].every(
      (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 32767,
    ) &&
    (distance.trim() === '' || (points !== undefined && points >= 0 && points <= MAX_MEASURE));

  return (
    <RibbonDialog
      title="Line Numbering Options"
      className="doc-layout-dialog doc-columns-dialog"
      close={close}
      action="OK"
      disabled={enabled && !valid}
      submit={() => {
        const settings = enabled
          ? {
              start: Number(start),
              countBy: Number(countBy),
              restart,
              ...(points !== undefined && { distance: points }),
            }
          : null;
        if (setPage({ lineNumbers: settings })) close();
      }}
    >
      <label className="x-check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.currentTarget.checked)}
        />
        Add line numbering
      </label>
      <RibbonField label="Start at">
        <input
          type="number"
          min={1}
          max={32767}
          value={start}
          disabled={!enabled}
          onChange={(event) => setStart(event.currentTarget.value)}
        />
      </RibbonField>
      <RibbonField label="From text">
        <input
          placeholder="Auto"
          value={distance}
          disabled={!enabled}
          onChange={(event) => setDistance(event.currentTarget.value)}
        />
        <span aria-hidden="true">pt</span>
      </RibbonField>
      <RibbonField label="Count by">
        <input
          type="number"
          min={1}
          max={32767}
          value={countBy}
          disabled={!enabled}
          onChange={(event) => setCountBy(event.currentTarget.value)}
        />
      </RibbonField>
      <RibbonField label="Numbering">
        <select
          className="x-select"
          value={restart}
          disabled={!enabled}
          onChange={(event) => setRestart(event.currentTarget.value as LineNumberRestart)}
        >
          {MODES.map(({ label, value }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </RibbonField>
      {enabled && !valid && <p role="alert">Enter valid starting, distance and count values.</p>}
    </RibbonDialog>
  );
}
