// Component Editor task pane and Insert › Component starter action.
//
// Lets people (and agents inspecting the UI) configure a component's title, range placement,
// HTML/CSS/JS source (which reads cells by their address, decision 0026), and print/export
// fallback text.

import { type Component, type Range, toA1 } from '@usual-office/core';
import { useState } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { parseSelection } from '../gridSelection.ts';
import { closePane, openPane } from '../ribbon/hosts.tsx';
import { selectComponent } from '../ribbon/insert/objectStore.ts';
import { setComponentError, useComponentError } from './componentStore.ts';

export const COMPONENT_PANE = 'component';

const STARTER_HTML = `<div style="display:flex;flex-direction:column;justify-content:center;gap:8px;height:100%;padding:12px;background:#f8fafc;">
  <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:.04em;">Live Component</div>
  <div id="value" style="font-size:24px;font-weight:700;color:#0f172a;">—</div>
  <button id="inc" type="button" style="align-self:flex-start;padding:4px 10px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;">+1 to A1</button>
</div>
<script>
  async function render() {
    const cell = await usual.getCell('A1');
    document.getElementById('value').textContent = cell.display || '0';
  }
  document.getElementById('inc').addEventListener('click', async () => {
    const cell = await usual.getCell('A1');
    const n = Number(cell.value && cell.value.type === 'number' ? cell.value.value : 0);
    await usual.setCell('A1', String(n + 1));
  });
  usual.onChange(render);
  render();
</script>`;

function formatRange(range: Range): string {
  const start = toA1(range.startRow, range.startCol);
  if (range.startRow === range.endRow && range.startCol === range.endCol) return start;
  return `${start}:${toA1(range.endRow, range.endCol)}`;
}

function starterRange(editor: Editor): Range {
  const active = editor.ranges.at(-1) ?? { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
  const single = active.startRow === active.endRow && active.startCol === active.endCol;
  if (!single) return active;
  const { rowCount, columnCount } = editor.view.layout;
  return {
    startRow: active.startRow,
    startCol: active.startCol,
    endRow: Math.min(rowCount - 1, active.startRow + 5),
    endCol: Math.min(columnCount - 1, active.startCol + 3),
  };
}

/** Inserts a new range-bound HTML/JS component on the current selection and opens its editor. */
export function insertComponent(editor: Editor) {
  const existing = editor.workbook.components(editor.sheet);
  const id = `component-${crypto.randomUUID().slice(0, 8)}`;
  const title = `Component ${existing.length + 1}`;
  const range = starterRange(editor);
  const component: Component = {
    id,
    title,
    placement: { type: 'inRange', range },
    html: STARTER_HTML,
    fallback: { altText: title },
  };
  if (editor.apply({ type: 'setComponent', sheet: editor.sheet, component })) {
    selectComponent(id);
    openComponentPane(id);
  }
}

export function openComponentPane(id: string) {
  openPane({
    id: COMPONENT_PANE,
    title: 'Component',
    render: () => <ComponentEditorBody id={id} />,
  });
}

function ComponentEditorBody({ id }: { id: string }) {
  const editor = useEditor();
  const component = editor.workbook.components(editor.sheet).find((c) => c.id === id);

  if (component === undefined) {
    return <p className="x-pane-caption">This component is no longer on the sheet.</p>;
  }

  return (
    <ComponentEditorForm
      key={`${editor.sheet}:${JSON.stringify(component)}`}
      editor={editor}
      component={component}
    />
  );
}

function ComponentEditorForm({ editor, component }: { editor: Editor; component: Component }) {
  const { sheet } = editor;
  const runtimeError = useComponentError(component.id);

  const [title, setTitle] = useState(component.title);
  const [rangeText, setRangeText] = useState(() => formatRange(component.placement.range));
  const [html, setHtml] = useState(component.html);
  const [altText, setAltText] = useState(component.fallback?.altText ?? '');
  const [formError, setFormError] = useState<string | undefined>(undefined);

  const handleSave = () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle === '') {
      setFormError('Title is required.');
      return;
    }
    const { rowCount, columnCount } = editor.view.layout;
    const parsedRange = parseSelection(rangeText.trim().replaceAll('$', ''), rowCount, columnCount);
    if (parsedRange === undefined) {
      setFormError(`Invalid range "${rangeText}". Use an A1 range like B2:F8.`);
      return;
    }
    const existingImage = component.fallback?.image;
    const nextFallback =
      altText.trim() === '' && existingImage === undefined
        ? undefined
        : {
            altText: altText.trim(),
            ...(existingImage === undefined ? {} : { image: existingImage }),
          };

    const next: Component = {
      id: component.id,
      title: trimmedTitle,
      placement: { type: 'inRange', range: parsedRange },
      html,
      ...(component.libs !== undefined && component.libs.length > 0
        ? { libs: component.libs }
        : {}),
      ...(nextFallback === undefined ? {} : { fallback: nextFallback }),
    };

    setFormError(undefined);
    setComponentError(component.id, undefined);
    editor.apply({ type: 'setComponent', sheet, component: next });
  };

  const handleDelete = () => {
    setComponentError(component.id, undefined);
    if (editor.apply({ type: 'removeComponent', sheet, id: component.id })) {
      closePane();
    }
  };

  return (
    <div className="component-pane">
      {runtimeError !== undefined ? (
        <div className="component-pane-alert" role="alert">
          Runtime error: {runtimeError}
        </div>
      ) : null}
      {formError !== undefined ? (
        <div className="component-pane-alert" role="alert">
          {formError}
        </div>
      ) : null}

      <label className="component-field">
        <span>Title</span>
        <input
          type="text"
          aria-label="Component title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>

      <label className="component-field">
        <span>Range</span>
        <input
          type="text"
          aria-label="Component range"
          value={rangeText}
          placeholder="B2:F8"
          onChange={(e) => setRangeText(e.target.value)}
        />
      </label>

      <label className="component-field">
        <span>HTML / CSS / JS</span>
        <textarea
          aria-label="Component HTML"
          className="component-code"
          rows={12}
          spellCheck={false}
          value={html}
          onChange={(e) => setHtml(e.target.value)}
        />
      </label>

      <label className="component-field">
        <span>Fallback text (print &amp; export)</span>
        <input
          type="text"
          aria-label="Fallback text"
          value={altText}
          placeholder="Summary shown when printed or offline"
          onChange={(e) => setAltText(e.target.value)}
        />
      </label>

      <div className="component-pane-actions">
        <button type="button" className="component-btn-primary" onClick={handleSave}>
          Apply changes
        </button>
        <button type="button" className="component-btn-danger" onClick={handleDelete}>
          Delete component
        </button>
      </div>
    </div>
  );
}
