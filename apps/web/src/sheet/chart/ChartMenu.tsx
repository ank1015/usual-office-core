import type { Chart, Op } from '@usual-office/core/sheets';
import { type RefObject, useState } from 'react';

import { useEditor, type Editor } from '../editor.tsx';
import { closePanel } from '../panels.ts';
import { openDialog, RibbonDialog, RibbonField, type MenuEntry } from '../ribbon/controls.tsx';
import { ObjectMenu, useObjectMenu } from '../ribbon/insert/ObjectMenu.tsx';
import { Select } from '../ribbon/Select.tsx';
import { addSheet } from '../../storage.ts';
import { navigate } from '../../route.ts';
import { canPasteChart, copyChart, pasteChart } from './chartClipboard.ts';
import { editChart, revealChart, selectChart } from './chartStore.ts';
import { downloadPng, downloadSvg } from './download.ts';
import { ColorButton } from './controls.tsx';

function place(chart: Chart, sheet: string): Op {
  return { type: 'addChart', sheet, ...chart };
}

function reorder(editor: Editor, chart: Chart, to: number) {
  const charts = editor.workbook.charts(editor.sheet);
  const from = charts.findIndex(({ id }) => id === chart.id);
  const index = Math.max(0, Math.min(to, charts.length - 1));
  if (from < 0 || from === index) return;
  const next = charts.filter(({ id }) => id !== chart.id);
  next.splice(index, 0, chart);
  editor.apply([
    ...charts.map(({ id }): Op => ({ type: 'removeChart', chart: id })),
    ...next.map((entry) => place(entry, editor.sheet)),
  ]);
}

function MoveChart({ chart, close }: { chart: Chart; close: () => void }) {
  const editor = useEditor();
  const { workbookId, sheet } = editor;
  const [target, setTarget] = useState(sheet);
  const [name, setName] = useState(() => {
    let n = 1;
    while (editor.sheets.some((entry) => entry.name.toLowerCase() === `chart${n}`)) n++;
    return `Chart${n}`;
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const newSheet = target === '';
  const moved = { ...chart, anchor: { row: 0, col: 0, dx: 16, dy: 16 } };

  function finish() {
    close();
    closePanel();
    revealChart(chart.id);
    selectChart(chart.id);
  }

  return (
    <RibbonDialog
      title="Move Chart"
      close={close}
      action="OK"
      disabled={pending || (newSheet ? !name.trim() || !workbookId : sheet === target)}
      submit={() => {
        if (newSheet && workbookId) {
          setPending(true);
          void addSheet(workbookId, undefined, undefined, { chart: moved, name: name.trim() })
            .then((file) => {
              finish();
              navigate({ page: 'doc', book: workbookId, id: file.id });
            })
            .catch((failure: unknown) => {
              setError(failure instanceof Error ? failure.message : String(failure));
              setPending(false);
            });
        } else if (editor.apply([{ type: 'removeChart', chart: chart.id }, place(moved, target)])) {
          finish();
          editor.openSheet(target);
        }
      }}
    >
      <RibbonField label="To sheet">
        <Select value={target} onChange={(event) => setTarget(event.currentTarget.value)}>
          {editor.sheets
            .filter((entry) => !entry.hidden)
            .map((entry) => (
              <option value={entry.id} key={entry.id}>
                {entry.name}
              </option>
            ))}
          <option value="">New sheet</option>
        </Select>
      </RibbonField>
      {newSheet && (
        <RibbonField label="Sheet name">
          <input
            value={name}
            maxLength={31}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </RibbonField>
      )}
      {error && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}

function AltText({ chart, close }: { chart: Chart; close: () => void }) {
  const editor = useEditor();
  const [text, setText] = useState(chart.spec.appearance?.altText ?? '');
  return (
    <RibbonDialog
      title="Alt Text"
      action="OK"
      close={close}
      submit={() => {
        const appearance = { ...chart.spec.appearance };
        if (text.trim()) appearance.altText = text.trim();
        else delete appearance.altText;
        if (
          editor.apply({
            type: 'updateChart',
            chart: chart.id,
            spec: { ...chart.spec, appearance },
          })
        )
          close();
      }}
    >
      <RibbonField label="Description">
        <textarea
          value={text}
          maxLength={1000}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function ChartMenu({
  chart,
  frame,
  menu,
  onDelete,
}: {
  chart: Chart;
  frame: RefObject<HTMLDivElement | null>;
  menu: ReturnType<typeof useObjectMenu>;
  onDelete: () => void;
}) {
  const editor = useEditor();
  const svg = () => frame.current?.querySelector('svg[role="group"]');
  const entries = (): MenuEntry[] => {
    const charts = editor.workbook.charts(editor.sheet);
    const at = charts.findIndex(({ id }) => id === chart.id);
    const last = charts.length - 1;
    return [
      {
        label: 'Cut',
        icon: 'cut',
        shortcut: 'mod+x',
        run: () => {
          copyChart(editor, chart);
          onDelete();
        },
      },
      { label: 'Copy', icon: 'copy', shortcut: 'mod+c', run: () => copyChart(editor, chart) },
      {
        label: 'Paste',
        icon: 'paste',
        shortcut: 'mod+v',
        disabled: !canPasteChart(editor),
        run: () => {
          pasteChart(editor);
        },
      },
      { label: 'Delete', run: onDelete },
      {
        label: 'Move Chart…',
        run: () => openDialog((close) => <MoveChart chart={chart} close={close} />),
      },
      { type: 'divider' },
      { label: 'Select Data', run: () => editChart(chart.id, 'setup', true) },
      { label: 'Format', run: () => editChart(chart.id, 'customize', true) },
      {
        label: 'Alt Text…',
        run: () => openDialog((close) => <AltText chart={chart} close={close} />),
      },
      { type: 'divider' },
      {
        label: 'Bring to Front',
        disabled: at === last,
        submenu: [
          { label: 'Bring to Front', run: () => reorder(editor, chart, last) },
          { label: 'Bring Forward', run: () => reorder(editor, chart, at + 1) },
        ],
      },
      {
        label: 'Send to Back',
        disabled: at === 0,
        submenu: [
          { label: 'Send to Back', run: () => reorder(editor, chart, 0) },
          { label: 'Send Backward', run: () => reorder(editor, chart, at - 1) },
        ],
      },
      { type: 'divider' },
      {
        label: 'Download as PNG',
        run: () => {
          const element = svg();
          if (element instanceof SVGSVGElement)
            void downloadPng(element, chart.spec.title).catch((error: unknown) =>
              editor.setError({
                operation: 'addChart',
                message: error instanceof Error ? error.message : String(error),
              }),
            );
        },
      },
      {
        label: 'Download as SVG',
        run: () => {
          const element = svg();
          if (element instanceof SVGSVGElement) downloadSvg(element, chart.spec.title);
        },
      },
    ];
  };
  const changeColor = (key: 'background' | 'border', color: string | null) => {
    const spec = { ...chart.spec };
    if (color === null) delete spec[key];
    else spec[key] = color;
    if (editor.apply({ type: 'updateChart', chart: chart.id, spec })) menu.state.close();
  };
  return (
    <ObjectMenu
      menu={menu}
      label="Chart actions"
      entries={entries}
      toolbar={
        <div className="chart-menu-toolbar" role="toolbar" aria-label="Chart formatting">
          <ColorButton
            icon="fill"
            label="Fill"
            value={chart.spec.background}
            onPick={(color) => changeColor('background', color)}
          />
          <ColorButton
            icon="border-color"
            label="Outline"
            value={chart.spec.border}
            resetLabel="No Outline"
            onPick={(color) => changeColor('border', color)}
          />
        </div>
      }
    />
  );
}
